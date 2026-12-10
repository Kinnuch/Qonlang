/**
 * 规则语言解析器。语法见 docs/rules.md。
 *
 * 一段文本里可以混写：
 *   V=aeiou            单字母音类
 *   {Vlong}=ā ē ī ō ū  长名音类（成员用空格/逗号分隔；不分隔则按字符拆）
 *   th|θ               多合字母：匹配前把 th 换成 θ，输出时换回
 *   [+送气]=ph th kh    特征：从这一行起有效，后面可以重新定义；规则里写 [+送气]、[-送气]
 *   ˈ = -2 / _CC , -3  重音规则：到这一行时给词标上重音，管到下一条重音规则
 *   -* 阶段名           快照标记
 *   目标 > 替换 / 环境   规则
 *   ; 注释   或   # 行首注释
 */

import { gLiteralPattern, gEquivalent } from '$lib/ipa/equivalence'
import { NUCLEUS_CLASS, CONSONANT_CLASS } from '../phon/nuclei'
import { compileClassSyllableTemplate, type ClassSyllableTemplate } from '../phon/classTemplate'
import type { StressSymbols } from '$lib/core/model'

interface ClassAlias {
  alias: string
  member: string
}

export interface ClassRef {
  name: string
  members: string[]
  /** 可选正字法预处理后的成员仍保留输出一侧原写法。 */
  outputMembers?: readonly string[]
  /** 可供匹配的另一写法，对应原成员的同一个替换位置。 */
  alias?: ClassAlias
  /** 特征交集前的命名音类；替换中原音类仍可保留实际捕获。 */
  sourceMembers?: readonly string[]
}

export interface Context {
  left: string
  right: string
}

export interface CompiledContext {
  main: RegExp
  /** 各个排除环境（`- 排除 , 排除`）：落在任何一个里的匹配都不改 */
  excludes: RegExp[]
  /** 左环境里编号音类占掉的捕获组个数（目标的捕获组要往后数这么多） */
  offset: number
}

export interface ParsedRule {
  kind: 'rule'
  line: number
  raw: string
  /** 显式同时组；同组规则共同读取组开始时的输入，不能连锁喂给下一条。 */
  simultaneous?: SimultaneousGroup
  /** 行尾 ; 之后的注释 */
  comment: string
  target: string
  replacement: string
  contexts: Context[]
  /** 排除环境，可以几个（`- 排除 , 排除`） */
  exceptions: Context[]
  /** 目标里第一个音类（用于替换侧一一对应） */
  targetClass: ClassRef | null
  /** 该音类在目标正则里的捕获组序号 */
  targetGroup: number
  compiled: CompiledContext[]
  /** 替换文本中的音类引用已按 pos 展开时用到 */
  replacementParts: ReplacementPart[]
  /** 成对的「音类_特征」分段分别捕获、分别按成员位置替换。 */
  segments?: RuleSegment[]
  /**
   * 满足 / 不满足环境两路（`x1?x2 > a?b / 环境`）：满足环境的 x1 改成 a，其余位置的 x2 改成 b。
   * 目标、替换两边只写一边带 `?` 时，另一边两路共用。没有 `?` 的普通规则没有这一项。
   */
  branches?: { then: RuleBranch; otherwise: RuleBranch & { anywhere: RegExp } }
  /** 音与音之间允许隔着重音记号、音节边界（在重音规则之后，或规则里用了 σ） */
  marks: boolean
  /** 规则里用了 σ：匹配前要先划音节 */
  sigma: boolean
  /** 目标里自己写了 ˈ ˌ：被这条规则吃掉的重音记号不再放回去 */
  explicitStress: boolean
  /** 规则里引用到的特征成员（给示例用）：方括号里的原文 → 成员 */
  featureMembers?: Record<string, string[]>
  /** 只定义了特征另一面时，本行补集匹配排除的成员（供示例使用）。 */
  featureExclusions?: Record<string, string[]>
  /** 紧接命名音类的特征交集已经求得完整成员，供示例构造同一个音。 */
  classIntersections?: Record<string, string[]>
  /** 目标编出来是一串固定的字（没有音类、没有可选、不隔记号）：词里没有这串字，这条规则就不用跑正则 */
  literal?: string
}

export interface SimultaneousGroup {
  line: number
  endLine: number
  name: string
  valid: boolean
}
export interface SimultaneousLine {
  kind: 'simultaneous-start' | 'simultaneous-end'
  line: number
  raw: string
  comment: string
  group: SimultaneousGroup
}
export function formatSimultaneousStart(name: string): string {
  return (
    '-( ' +
    name
      .trim()
      .replace(/[\r\n]+/g, ' ')
      .replace(/[\\;>]/g, '\\$&')
  )
}

/** if-else 规则的一路：要改的目标、改成什么，以及编好的匹配 */
export interface RuleBranch {
  target: string
  replacement: string
  targetClass: ClassRef | null
  targetGroup: number
  replacementParts: ReplacementPart[]
  segments?: RuleSegment[]
  /** then：目标在环境里的匹配；otherwise：目标满足环境的位置（这些位置不改） */
  compiled: CompiledContext[]
}

export interface RuleSegment {
  capture: string
  replacement: string
  targetClass: ClassRef
  replacementParts: ReplacementPart[]
}

export type ReplacementPart =
  | { kind: 'text'; text: string }
  | { kind: 'class'; ref: ClassRef }
  /** 编号音类 C1：输出目标或环境里同编号匹配到的那个音 */
  | { kind: 'ref'; name: string }

export interface MarkerLine {
  kind: 'marker'
  line: number
  raw: string
  comment: string
  name: string
}

/**
 * 引用另一套音变的一段：`-@ 规则集名 : 起始阶段 .. 终止阶段`（冒号后面可以不写 = 整套）。
 * 跑到这一行时，就在这里把那一段原样跑一遍；那边改了，这边跟着变。
 */
export interface IncludeLine {
  kind: 'include'
  line: number
  raw: string
  comment: string
  /** 写在这一行里的那套音变的名字 */
  ref: string
  /** 从那套的哪个阶段起、到哪个阶段止；没写就是整套 */
  from: string | null
  to: string | null
  /** 引用到的那一套（解析好的）；找不到时为 null */
  program: RuleProgram | null
  /** 这一段里会经过的阶段名（引用过来的阶段在这边也算数） */
  markers: string[]
  /** 这一行写得不对时的说明（找不到那套、没有那个阶段、转圈引用…） */
  error?: string
}

export type MappingDirective = '@glyphs' | '@phonemes'

export function isMappingDirective(line: string, directive: MappingDirective): boolean {
  const value = line.trim()
  return value === directive || (directive === '@glyphs' && value === '@glyph')
}

/** 未放置标记的旧工程沿用原先的顺序。仅编辑时才把默认位置写入工程。 */
export function mappingRuleSource(text: string, directive: MappingDirective): string {
  if (text.split('\n').some((line) => isMappingDirective(line, directive))) return text
  if (!text) return directive
  return directive === '@glyphs' ? text + '\n' + directive : directive + '\n' + text
}

export interface MappingLine {
  kind: 'mapping'
  line: number
  raw: string
  comment: string
  block: NonNullable<ParseOptions['mappingBlock']>
}

export interface OtherLine {
  kind: 'blank' | 'comment' | 'class' | 'replacement' | 'error'
  line: number
  raw: string
  comment: string
  message?: string
}

/** 特征定义 `[+送气] = ph th kh`：从这一行起有效 */
export interface FeatureLine {
  kind: 'feature'
  line: number
  raw: string
  comment: string
  name: string
  sign: '+' | '-'
  members: string[]
}

/** 一门语言、一段规则里切音节用的设置（ParseOptions.syllables）；都能按 JSON 存 */
export interface SyllableScheme {
  /** 切音段用的单位（多字母的音位、多合字母的内部符号） */
  units: string[]
  /** 可作音节核的音 */
  nuclei: string[]
  /** 确定是辅音的音（不再按 IPA 表推断） */
  consonants: string[]
  /** 允许的起首；空表示不限 */
  onsets: string[]
  codas?: string[]
  clusterSplits?: import('$lib/core/model').SyllableClusterSplit[]
  classTemplate?: ClassSyllableTemplate
  maxOnset: number | null
  maxCoda: number | null
  respectOnsetLimits?: boolean
}

/** 重音规则里一条的匹配：音节核里有 target，左环境在核前、右环境在核后 */
export interface ClauseMatcher {
  target: RegExp | null
  left: RegExp | null
  right: RegExp | null
}

/** 重音规则里的一条：`<名词> (2) -1 {双元音} / _C - ...` */
export interface StressClause {
  raw: string
  /** 只对这些词类（小写）生效；negate 是「不是这些」；null 不限 */
  pos: { names: string[]; negate: boolean } | null
  /** 词（这一段）的音节数要恰好是 count，orMore 时至少是 count；null 不限 */
  count: number | null
  orMore: boolean
  /** 第几个音节：正数从前数、负数从后数，0 不重读；first / last 是从前、从后找第一个符合条件的 */
  position: number | 'first' | 'last'
  /** 条件原文（显示用） */
  target: string
  context: Context
  exception: Context | null
  match: ClauseMatcher
  except: ClauseMatcher | null
}

/** 重音规则 `ˈ = 条件 , 条件 … | 分段符号 主重音在第几段`：到这一行时重新标重音 */
export interface StressLine {
  kind: 'stress'
  line: number
  raw: string
  comment: string
  /** ˈ 主重音（先去掉原有的主次重音）；ˌ 次重音（只加次重音） */
  level: 'primary' | 'secondary'
  /** = 后面的原文 */
  text: string
  /** 写了 @：词条标了特殊重音时整个词按它 */
  special: boolean
  clauses: StressClause[]
  /** 按这些符号把词分成几段各算各的；空表示整个词算一段 */
  split: string
  /** 分段时主重音落在第几段：正数从前数，负数从后数 */
  head: number
}

/** 规则的可编辑表示（列表视图用） */
export interface RuleDraft {
  target: string
  replacement: string
  contexts: Context[]
  exceptions: Context[]
  comment: string
}

export function formatRule(d: RuleDraft): string {
  let s = `${d.target.trim()} > ${d.replacement.trim()}`.trimEnd()
  const ctxs = d.contexts.filter((c) => c.left.trim() || c.right.trim())
  if (ctxs.length) s += ' / ' + ctxs.map((c) => `${c.left.trim()}_${c.right.trim()}`).join(' , ')
  const excs = d.exceptions.filter((c) => c.left.trim() || c.right.trim())
  if (excs.length) {
    if (!ctxs.length) s += ' / _'
    s += ' - ' + excs.map((c) => `${c.left.trim()}_${c.right.trim()}`).join(' , ')
  }
  if (d.comment.trim()) s += `  ; ${d.comment.trim()}`
  return s
}

export function formatMarker(name: string, comment = ''): string {
  return `-* ${name.trim()}` + (comment.trim() ? `  ; ${comment.trim()}` : '')
}

export function formatClassLine(name: string, members: string[]): string {
  const key = name.length === 1 ? name : `{${name.replace(/^\{|\}$/g, '')}}`
  return `${key}=${formatClassMembers(members)}`
}

export function formatClassMembers(members: string[]): string {
  const multi = members.some((m) => Array.from(m).length > 1)
  if (multi && members.length === 1) return members[0] + ','
  return multi ? members.join(' ') : members.join('')
}

export function formatReplacementLine(from: string, to: string): string {
  return `${from.trim()}|${to.trim()}`
}

/** 解析音类声明行；不是则返回 null */
export function parseClassLine(raw: string): { name: string; members: string[] } | null {
  const content = stripComment(raw)
  const m = CLASS_LINE.exec(content)
  if (!m) return null
  const key = m[1]
  return { name: key.replace(/^\{|\}$/g, ''), members: classMembers(key, m[2]) }
}

/** 解析多合字母声明行；不是则返回 null */
export function parseReplacementLine(raw: string): { from: string; to: string } | null {
  const content = stripComment(raw)
  if (content.includes('>')) return null
  const m = REPL_LINE.exec(content)
  return m ? { from: literalEscapes(m[1]), to: literalEscapes(m[2]) } : null
}

/** 去掉注释后的内容（转义已换成占位字符，`\;` 不算注释开头） */
function stripComment(raw: string): string {
  const enc = encodeEscapes(raw)
  const semi = enc.indexOf(';')
  return (semi >= 0 ? enc.slice(0, semi) : enc).trim()
}

function commentOf(raw: string): string {
  const enc = encodeEscapes(raw)
  const semi = enc.indexOf(';')
  return semi >= 0 ? decodeEscapes(enc.slice(semi + 1).trim()) : ''
}

/**
 * 音类声明有空白 / 逗号分隔时按完整成员读；未分隔的旧紧凑语法仍按字符拆。
 * **重复的成员不去掉**：音类放在替换一侧时按位置一一对应，并音（t、d 都变 r）就得写两个 r，
 * 去重会让后面的成员整体往前串一位（音变姬、SCA² 里这种写法都合法）；拿来匹配时重复的不碍事
 */
function classMembers(_key: string, value: string): string[] {
  return splitMembers(value).map(literalEscapes)
}

export type ParsedLine =
  | ParsedRule
  | MarkerLine
  | OtherLine
  | FeatureLine
  | StressLine
  | IncludeLine
  | SimultaneousLine
  | MappingLine

export interface Diagnostic {
  line: number
  severity: 'error' | 'warning'
  message: string
}

export interface RuleProgram {
  stressSymbols?: Pick<StressSymbols, 'primary' | 'secondary'>
  classes: Map<string, string[]>
  /** 通用与当前文本定义过的特征名称，仅供插入控件；匹配仍按各规则行的快照。 */
  featureNames?: string[]
  /** 只在有透明单位时存在。发生私用区碰撞时按原声明重新编译。 */
  atoms?: {
    pairs: [string, string][]
    source: string
    options: Omit<ParseOptions, 'resolveInclude'>
  }
  replacements: [string, string][]
  lines: ParsedLine[]
  /** 只含规则、重音规则、标记和引用，按出现顺序 */
  steps: (ParsedRule | MarkerLine | StressLine | IncludeLine | MappingLine)[]
  markers: string[]
  diagnostics: Diagnostic[]
  /** 切音节用的设置：语言给的加上规则文本里的音类 */
  syllables: SyllableScheme
  /** 有重音规则：输出里会带 ˈ ˌ */
  hasStress: boolean
}

export interface ParseOptions {
  mappingBlock?: {
    directive: MappingDirective
    rows: { from: string; to: string }[]
    ignoreCase?: boolean
  }
  stressSymbols?: Pick<StressSymbols, 'primary' | 'secondary'>
  /** 正字法可选的来源预处理：多合字母也忽略大小写；运行匹配须同时传 RunOptions.caseInsensitive。 */
  caseInsensitive?: boolean
  /** 外部提供的音类（如来自语言的音系页） */
  classes?: Record<string, string[]>
  /** 语言的通用特征；当前规则文本的特征定义按行覆盖同名的相应一面。 */
  features?: Record<string, Partial<FeatureDef>>
  /** 语言提供的按特征生成的音类的匹配别名。规则文字里的定义优先。 */
  classAliases?: readonly (readonly [name: string, alias: ClassAlias])[]
  /** 外部提供的多合字母 */
  replacements?: [string, string][]
  /** 可用 @名 引用的语素：名（gloss 或去掉连字符的形式）→ 各异体形 */
  morphemes?: Record<string, string[]>
  /** 切音节用的设置（σ、重音规则）；不给时只靠规则里的音类和 IPA 表推断 */
  syllables?: SyllableScheme
  /** `-@ 规则集名` 怎么找到那套音变：给出它的文本与自己的解析设置 */
  resolveInclude?: (name: string) => { text: string; options?: ParseOptions } | null
  /** 引用链上已经用过的名字（防止 A 引用 B、B 又引用 A 转不出来）；内部用 */
  includeStack?: readonly string[]
}

/**
 * 反斜杠转义：`\?`、`\.`、`\#`、`\C` 这样写表示字面上的那个字符——不当通配、不当音类，
 * 也不当分隔符。解析一开始就把「反斜杠 + 字符」换成私用区里一一对应的占位字符，
 * 切行、找注释、多合字母替换都碰不到它；编正则、拼替换文本时再换回字面字符。
 * 反斜杠后面是空白、斜杠或行尾时不算转义：单独一个 `\` 仍是换位（`ab > \ / _#`）。
 */
const ESCAPE_BASE = 0x10ff00
const ESCAPABLE = /^[\\?#()[\]{}@|.*+^$_>,\-;=~!%&'"A-Z0-9σ]$/
const HAS_PLACEHOLDER = /[\u{10FF00}-\u{10FF7F}]/u
/** 不在 ASCII 里的可转义字符占用控制字符那几个位置（它们本身不会被转义） */
const WIDE_ESCAPES = ['σ']

export function encodeEscapes(s: string): string {
  if (!s.includes('\\')) return s
  let out = ''
  const chars = Array.from(s)
  for (let i = 0; i < chars.length; i++) {
    const next = chars[i + 1]
    if (chars[i] === '\\' && next !== undefined && ESCAPABLE.test(next)) {
      const wide = WIDE_ESCAPES.indexOf(next)
      out += String.fromCodePoint(ESCAPE_BASE + (wide >= 0 ? wide + 1 : next.charCodeAt(0)))
      i++
    } else out += chars[i]
  }
  return out
}

/** 占位字符对应的字面字符；不是占位字符返回 null */
function escapedChar(c: string): string | null {
  const cp = c.codePointAt(0) ?? 0
  if (cp < ESCAPE_BASE || cp >= ESCAPE_BASE + 0x80) return null
  const code = cp - ESCAPE_BASE
  return code >= 1 && code <= WIDE_ESCAPES.length
    ? WIDE_ESCAPES[code - 1]
    : String.fromCharCode(code)
}

function mapPlaceholders(s: string, to: (lit: string) => string): string {
  if (!HAS_PLACEHOLDER.test(s)) return s
  return Array.from(s)
    .map((c) => {
      const lit = escapedChar(c)
      return lit === null ? c : to(lit)
    })
    .join('')
}

/** 占位字符换回「反斜杠 + 字符」（给界面显示、再写回文本用） */
export function decodeEscapes(s: string): string {
  return mapPlaceholders(s, (lit) => '\\' + lit)
}

/** 占位字符换成字面字符（音类成员、多合字母声明用） */
function literalEscapes(s: string): string {
  return mapPlaceholders(s, (lit) => lit)
}

/**
 * 让一段文字在规则里按字面匹配：`?` `.` `#` 这类符号前面加反斜杠；
 * 大写字母只有跟 classNames 里的音类同名时才加（其余大写字母本来就是字面字符）。
 */
export function escapeRuleText(s: string, classNames?: ReadonlySet<string>): string {
  return Array.from(s)
    .map((c) => {
      if (c >= 'A' && c <= 'Z') return classNames?.has(c) ? '\\' + c : c
      if (c >= '0' && c <= '9') return c
      return ESCAPABLE.test(c) ? '\\' + c : c
    })
    .join('')
}

// 冒号后需有空白，且不能是替换/音变规则，例如 P: > R。
const CLASS_LINE = /^(\{[^}]+\}|[A-Z])\s*(?:=|[:：](?=\s)(?![^\n]*[>|→]))(.*)$/
const REPL_LINE = /^(\S*)\s*\|\s*(\S+)$/
/** 重音规则行：ˈ = …（打不出 ˈ 可以写 '），次重音 ˌ = … */
const STRESS_LINE = /^([ˈˌ'])\s*=(.*)$/su
/** 特征定义行：[+送气] = ph th kh */
const FEATURE_LINE = /^\[\s*([+-])\s*(\p{L}[^\]\s]*)\s*\]\s*=(.*)$/su
/** 方括号里是特征引用（[+送气]、[-浊 +塞]），而不是临时音类 */
const FEATURE_REF = /^\s*[+-]\s*\p{L}[^\s\]]*(?:\s+[+-]\s*\p{L}[^\s\]]*)*\s*$/u

/** 音节边界：规则里写 σ，匹配时临时插在词里各音节之间（Unicode 非字符，任何文字里都不会有） */
export const BOUNDARY = '\uFDD0'
/** 按音节、重音匹配时，两个音之间可以隔着的记号 */
const SKIP = `[${BOUNDARY}ˈˌ]*`
/** 组合附标（一个音后面可以跟着几个） */
const COMBINING = '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]*'

export interface FeatureDef {
  plus: string[] | null
  minus: string[] | null
}
export type FeatureTable = Map<string, FeatureDef>

/** 第一个不在 [] {} () 里的某个字符的位置；没有返回 -1 */
function topLevelIndex(s: string, ch: string, from = 0): number {
  let depth = 0
  for (let i = from; i < s.length; i++) {
    const c = s[i]
    if (c === '[' || c === '{' || c === '(') depth++
    else if ((c === ']' || c === '}' || c === ')') && depth > 0) depth--
    else if (c === ch && depth === 0) return i
  }
  return -1
}

/** 按顶层的某个字符切开（[] {} () 里的不算） */
function splitTopLevel(s: string, ch: string): string[] {
  const out: string[] = []
  let from = 0
  for (let at = topLevelIndex(s, ch); at >= 0; at = topLevelIndex(s, ch, from)) {
    out.push(s.slice(from, at))
    from = at + 1
  }
  out.push(s.slice(from))
  return out
}

/**
 * 特征引用 `+送气 -浊` 解出来的范围：有 + 的取交集成一张成员表；
 * 只写了没有列成员的那一面（[-送气] 而只定义了 [+送气]）时是「除了这些以外的任何一个音」。
 */
function resolveFeatures(
  text: string,
  table: FeatureTable | undefined
): { members: string[] | null; except: string[] | null; missing: string[] } {
  let members: string[] | null = null
  const except = new Set<string>()
  const missing: string[] = []
  for (const term of text
    .replace(/([+-])\s+/g, '$1')
    .trim()
    .split(/\s+/)) {
    const sign = term[0]
    const name = term.slice(1)
    const def = table?.get(name)
    const own = sign === '+' ? def?.plus : def?.minus
    const other = sign === '+' ? def?.minus : def?.plus
    if (own)
      members = members ? members.filter((m) => own.some((x) => gEquivalent(m, x))) : [...own]
    else if (other) for (const m of other) except.add(m)
    else missing.push(`[${sign}${name}]`)
  }
  if (members)
    return {
      members: members.filter((m) => ![...except].some((x) => gEquivalent(m, x))),
      except: null,
      missing
    }
  return { members: null, except: except.size ? [...except] : null, missing }
}

/** 特征紧接音类时收窄同一个完整成员，不额外消耗一个音；成员顺序仍由音类决定。 */
function intersectClass(
  ref: ClassRef,
  chars: readonly string[],
  start: number,
  features?: FeatureTable,
  warn?: (message: string) => void
): { ref: ClassRef; end: number } {
  let end = start,
    members = ref.members
  while (chars[end] === '[') {
    let close = end + 1
    while (close < chars.length && chars[close] !== ']') close++
    if (close === chars.length) break
    const shown = decodeEscapes(chars.slice(end + 1, close).join(''))
    if (!FEATURE_REF.test(shown)) break
    const feature = resolveFeatures(shown, features)
    for (const missing of feature.missing) warn?.(`未定义的特征 ${missing}`)
    members = feature.missing.length
      ? []
      : members.filter(
          (member) =>
            (!feature.members || feature.members.some((value) => gEquivalent(member, value))) &&
            (!feature.except || !feature.except.some((value) => gEquivalent(member, value)))
        )
    end = close + 1
  }
  if (end === start) return { ref, end }
  const alias =
    ref.alias && members.some((value) => gEquivalent(value, ref.alias!.member))
      ? ref.alias
      : undefined
  return {
    ref: {
      name: ref.name + decodeEscapes(chars.slice(start, end).join('')),
      members,
      sourceMembers: ref.members,
      ...(alias ? { alias } : {}),
      ...(ref.outputMembers
        ? {
            outputMembers: members.map((member) => ref.outputMembers![ref.members.indexOf(member)])
          }
        : {})
    },
    end
  }
}

/** 特征的成员总是用空格或逗号隔开（ph 是一个成员，不拆成 p、h） */
function featureMembers(value: string): string[] {
  return value
    .trim()
    .split(/[\s,，、]+/)
    .filter(Boolean)
}

function splitMembers(value: string): string[] {
  const v = value.trim()
  if (!v) return []
  if (/[\s,]/.test(v)) return v.split(/[\s,]+/).filter(Boolean)
  return Array.from(v)
}

/** 明确分隔的临时音类按成员读；传统字符组、范围和否定组仍交给正则。 */
export function temporaryClassMembers(value: string): string[] | null {
  const text = value.trim()
  if (!/[\s.]/u.test(text) || /^[\^]/u.test(text) || /[\\[\]-]/u.test(text)) return null
  const members = text.split(/[\s.]+/u).filter(Boolean)
  return members.length > 1 ? members.map(literalEscapes) : null
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)]
}

/** 音类名 {Vlong} 与语素引用 @定指 里的字母不算多合字母，也不去点号 */
const PROTECTED = /\{[^}]*\}|@[^\s>/,_#()[\]{}]+/g

/**
 * 应用多合字母替换，并去掉用于隔开字母的点号（音类名、@引用原样留着）。
 * keepDots：点号按字面留着（转写成文字时句号是标点，不是隔开字母的记号）。
 */
export interface RuleEdit {
  start: number
  end: number
  out: string
  operation?: string
  pieces?: RuleEdit[]
  /** 命中的具体环境；同时音变的成员和二路规则不能从整词前后形式反推。 */
  contextIndex?: number
  branch?: 'then' | 'otherwise'
  rule?: ParsedRule
}
export type ObserveRuleEdits = (before: string, edits: readonly RuleEdit[]) => void

export function applyReplacements(
  text: string,
  replacements: [string, string][],
  keepDots = false,
  classLists = false,
  caseInsensitive = false,
  classNames?: ReadonlySet<string>,
  observe?: ObserveRuleEdits
): string {
  const one = (s: string, prefix: string, suffixAt: number): string => {
    const convert = (value: string): string => {
      let result = value
      for (const [from, to] of replacements) {
        const re = caseInsensitive
          ? insensitiveLiteral(from, true, classLists)
          : new RegExp(gLiteralPattern(from), 'gu')
        if (observe && !classLists) {
          const edits = Array.from(result.matchAll(re), (m) => ({
            start: prefix.length + m.index!,
            end: prefix.length + m.index! + m[0].length,
            out: to
          }))
          if (edits.length) observe(prefix + result + text.slice(suffixAt), edits)
        }
        result = result.replace(re, () => to)
      }
      return result
    }
    let t = ''
    if (classLists) {
      // C、C1 和 [+特征名] 是语法引用，不能因 c|k 把引用本身误改成 k。
      let cursor = 0
      for (const match of s.matchAll(/\[[^\]]*\]|[A-Z]\d*/gu)) {
        const token = match[0]
        const protectedToken = token.startsWith('[')
          ? FEATURE_REF.test(decodeEscapes(token.slice(1, -1)))
          : classNames?.has(token[0])
        if (!protectedToken) continue
        t += convert(s.slice(cursor, match.index)) + token
        cursor = match.index + token.length
      }
      t += convert(s.slice(cursor))
    } else t = convert(s)
    if (!classLists) {
      if (!keepDots && observe && t.includes('.')) {
        observe(
          prefix + t + text.slice(suffixAt),
          Array.from(t.matchAll(/\./g), (m) => ({
            start: prefix.length + m.index!,
            end: prefix.length + m.index! + 1,
            out: ''
          }))
        )
      }
      return keepDots ? t : t.split('.').join('')
    }
    return keepDots
      ? t
      : t.replace(/\[[^\]]*\]|\./gu, (part, offset: number) => {
          if (part === '.')
            // V.[+特征] 明确写成两个相邻单位；其余点号仍只用于隔开多合字母。
            return /(?:[A-Z]\d*|\{[^}]*\})$/u.test(prefix + t.slice(0, offset)) &&
              /^\[\s*[+-]/u.test(t.slice(offset + 1))
              ? '.'
              : ''
          return temporaryClassMembers(part.slice(1, -1)) ? part : part.split('.').join('')
        })
  }
  let out = ''
  let last = 0
  for (const m of text.matchAll(PROTECTED)) {
    const at = m.index ?? 0
    out += one(text.slice(last, at), out, at) + m[0]
    last = at + m[0].length
  }
  return out + one(text.slice(last), out, text.length)
}

export function revertReplacements(
  text: string,
  replacements: [string, string][],
  observe?: ObserveRuleEdits
): string {
  let t = text
  for (let i = replacements.length - 1; i >= 0; i--) {
    const [from, to] = replacements[i]
    if (observe && to && t.includes(to)) {
      const edits: RuleEdit[] = []
      for (let at = t.indexOf(to); at >= 0; at = t.indexOf(to, at + to.length))
        edits.push({ start: at, end: at + to.length, out: from })
      observe(t, edits)
    }
    t = t.split(to).join(from)
  }
  return t
}

const CLASS_ESCAPE = /[\\\]^-]/g
const RE_ESCAPE = /[\\^$.*+?()[\]{}|/]/g
const insensitiveRegexes = new WeakMap<RegExp, RegExp>()
const insensitiveLiterals = new Map<string, RegExp>()

/** 匹配选项只作用于本次运行，不改共享的规则、音类或捕获内容。 */
export function matchingRegex(regex: RegExp, caseInsensitive = false): RegExp {
  if (!caseInsensitive || regex.ignoreCase) return regex
  let compiled = insensitiveRegexes.get(regex)
  if (!compiled) {
    compiled = new RegExp(regex.source, regex.flags + 'i')
    insensitiveRegexes.set(regex, compiled)
  }
  compiled.lastIndex = 0
  return compiled
}

function insensitiveLiteral(text: string, replacement = false, encodedSource = false): RegExp {
  const key = `${replacement ? 'replace' : 'match'}:${encodedSource}:${text}`
  let regex = insensitiveLiterals.get(key)
  if (!regex) {
    if (insensitiveLiterals.size >= 2048) insensitiveLiterals.clear()
    const literal = Array.from(text)
      .map((character) => {
        const normal = gLiteralPattern(character)
        if (!encodedSource) return normal
        const capital = [character.toUpperCase(), character.toLowerCase().toUpperCase()].find(
          (value) => /^[A-Z]$/u.test(value)
        )
        // \C 是字面 C，不是音类 C；它仍应参与正字法的多合字母来源匹配。
        return capital
          ? `(?:${normal}|${String.fromCodePoint(ESCAPE_BASE + capital.charCodeAt(0))})`
          : normal
      })
      .join('')
    regex = new RegExp(replacement ? literal : `^(?:${literal})$`, replacement ? 'giu' : 'iu')
    insensitiveLiterals.set(key, regex)
  }
  regex.lastIndex = 0
  return regex
}

/** 与 Unicode 正则的 i 选项一致；不把匹配到的原字串改成小写。 */
export function sameCaseInsensitive(left: string, right: string): boolean {
  return left === right || insensitiveLiteral(left).test(right)
}

function classRegex(members: string[], marks = false, alias?: ClassAlias): string {
  if (alias) members = [...members, alias.alias]
  if (members.length === 0) return '(?:)'
  if (members.every((m) => Array.from(m).length === 1)) {
    const all = members.some((m) => m === 'g' || m === 'ɡ') ? [...members, 'g', 'ɡ'] : members
    return '[' + all.map((m) => m.replace(CLASS_ESCAPE, '\\$&')).join('') + ']'
  }
  const sorted = [...members].sort((a, b) => b.length - a.length)
  const one = (m: string): string =>
    marks ? Array.from(m).map(gLiteralPattern).join(SKIP) : gLiteralPattern(m)
  return '(?:' + sorted.map(one).join('|') + ')'
}

interface ExpandResult {
  re: string
  firstClass: ClassRef | null
  groupIndex: number
}

interface ExpandOptions {
  boundary: '^' | '$' | null
  captureFirst: boolean
  warn: (m: string) => void
  /** 编号音类第 k 次出现时是定义捕获组还是回指（见 planNumbered） */
  numbered?: (name: string, k: number) => 'def' | 'ref'
  numberedMembers?: ReadonlyMap<string, ClassRef>
  /** 编号音类已经出现过几次（嵌套的括号里接着数） */
  seen?: Map<string, number>
  /** 音与音之间允许隔着重音记号、音节边界（重音规则之后，或规则里用了 σ） */
  marks?: boolean
  /** 第一个音前面不加跳过：目标的开头，跳过的记号算在左环境那边 */
  noLeadSkip?: boolean
  /** 这一行起有效的特征 */
  features?: FeatureTable
  /** 解析出来的特征成员（示例用）：方括号里的原文 → 成员 */
  featureHits?: Record<string, string[]>
  featureExclusions?: Record<string, string[]>
  classAliases?: ReadonlyMap<string[], ClassAlias>
  classIntersections?: Record<string, string[]>
}

/**
 * 把目标 / 环境文本翻译为正则片段。
 * - `{Name}` 与单大写字母引用音类；`[abc]` 临时音类原样保留；`[+特征]` 引用特征
 * - `#` 词界，`?` 跨位置，`(x)` 可选，`σ` 音节边界（词首词尾、分隔符两边也算）
 * - 其余字符原样进入正则（与音变姬一致，`|` 等因此可用）
 */
function expand(s: string, classes: Map<string, string[]>, opts: ExpandOptions): ExpandResult {
  let out = ''
  let firstClass: ClassRef | null = null
  let groupIndex = 0
  let capturing = 0
  let i = 0
  const chars = Array.from(s)
  const seen = opts.seen ?? new Map<string, number>()
  let lead = !!opts.noLeadSkip
  /** 一个音：按音节、重音匹配时前面可以隔着记号（整个包起来，后面跟 * + 这类量词时一起重复） */
  const unit = (re: string): void => {
    if (!opts.marks) out += re
    else out += lead ? `(?:${re})` : `(?:${SKIP}${re})`
    lead = false
  }
  const pushClass = (ref: ClassRef, raw: string | null): void => {
    const alias = ref.alias ?? opts.classAliases?.get(ref.members)
    let body = raw ?? classRegex(ref.members, opts.marks, alias)
    if (raw) {
      // 保留用户字符组/范围本身，只补另一种g字形；不改范围端点或正则语法。
      try {
        const negated = raw.startsWith('[^')
        const positive = new RegExp(negated ? '[' + raw.slice(2) : raw, 'u')
        if (positive.test('g') || positive.test('ɡ'))
          body = negated ? `(?:(?![gɡ])${raw})` : `(?:${raw}|[gɡ])`
      } catch {
        /* 原编译路径仍会给出该字符组的诊断。 */
      }
    }
    if (opts.captureFirst && !firstClass) {
      firstClass = alias ? { ...ref, alias } : ref
      capturing++
      groupIndex = capturing
      // 命名组：替换时按名字取，目标里音类前面有别的字（kV、s[ptk]）或编号音类时也对得上
      unit('(?<tc>' + body + ')')
    } else unit(body)
  }
  const constrained = (ref: ClassRef, start: number): { ref: ClassRef; end: number } => {
    const result = intersectClass(
      { ...ref, alias: opts.classAliases?.get(ref.members) },
      chars,
      start,
      opts.features,
      opts.warn
    )
    if (result.end > start && opts.classIntersections)
      opts.classIntersections[result.ref.name] = result.ref.members
    return result
  }
  while (i < chars.length) {
    const c = chars[i]
    const lit = escapedChar(c)
    if (c === '.') {
      // 预处理仅为明确的“音类 . 特征”保留此点；它是零宽分隔，不是通配符。
    } else if (lit !== null) {
      unit(gLiteralPattern(lit))
    } else if (c === '#' && opts.boundary) {
      out += opts.boundary
      lead = false
    } else if (c === 'σ') {
      out += `(?:${BOUNDARY}|^|$)`
      lead = false
    } else if (c === '?') {
      out += '.*'
      lead = false
    } else if (c === '(') {
      let j = i + 1
      while (j < chars.length && chars[j] !== ')') j++
      const inner = expand(chars.slice(i + 1, j).join(''), classes, {
        ...opts,
        seen,
        captureFirst: false,
        noLeadSkip: lead
      })
      out += '(?:' + inner.re + ')?'
      lead = false
      i = j
    } else if (c === '{') {
      let j = i + 1
      while (j < chars.length && chars[j] !== '}') j++
      const name = chars.slice(i + 1, j).join('')
      // 长名音类存成 {名字}；@语素 也常被写成 {@名字}，两种键都试
      const members = classes.get('{' + name + '}') ?? classes.get(name)
      if (members) {
        const match = constrained({ name, members }, j + 1)
        pushClass(match.ref, match.ref.members.length ? null : '(?!)')
        j = match.end - 1
      } else {
        opts.warn(`未定义的音类 {${name}}`)
        unit('\\{' + name.replace(RE_ESCAPE, '\\$&') + '\\}')
      }
      i = j
    } else if (c === '@') {
      let j = i + 1
      while (j < chars.length && /[\p{L}\p{N}_\-.]/u.test(chars[j])) j++
      const name = chars.slice(i + 1, j).join('')
      const members = classes.get('@' + name)
      if (members) pushClass({ name: '@' + name, members }, null)
      else {
        opts.warn(`未定义的语素 @${name}`)
        unit('@' + name.replace(RE_ESCAPE, '\\$&'))
      }
      i = j - 1
    } else if (c === '[') {
      let j = i + 1
      while (j < chars.length && chars[j] !== ']') j++
      const inner = chars.slice(i + 1, j).join('')
      const shown = decodeEscapes(inner)
      if (FEATURE_REF.test(shown)) {
        const f = resolveFeatures(shown, opts.features)
        for (const m of f.missing) opts.warn(`未定义的特征 ${m}`)
        if (f.members) {
          if (opts.featureHits) opts.featureHits[shown] = f.members
          pushClass(
            { name: '[' + shown + ']', members: f.members },
            f.members.length ? null : '(?!)'
          )
        } else if (f.except) {
          if (opts.featureExclusions) opts.featureExclusions[shown] = f.except
          // 「其余的音」：不是这些成员开头，也不是多字母成员（ph）中间的那个字母（h）
          const join = (xs: string[]): string => xs.join(opts.marks ? SKIP : '')
          const inside = f.except
            .map((m) => Array.from(m).map(gLiteralPattern))
            .flatMap((cs) =>
              cs
                .slice(1)
                .map((_, k) => `(?!(?<=${join(cs.slice(0, k + 1))})(?=${join(cs.slice(k + 1))}))`)
            )
            .join('')
          const not = classRegex(f.except, opts.marks)
          unit(`(?!${not})${inside}[^\\s${BOUNDARY}ˈˌ]${COMBINING}`)
        } else unit('(?!)')
      } else {
        const members = temporaryClassMembers(inner)
        if (members) {
          pushClass({ name: '[' + shown + ']', members }, null)
          i = j + 1
          continue
        }
        // 方括号里照旧是正则字符组（[^aeiou]、[a-z] 都能写）；转义过的字符按字面放进去
        let raw = mapPlaceholders(inner, (x) => x.replace(CLASS_ESCAPE, '\\$&'))
        // 按音节、重音匹配时「不是这些」也不能匹配到记号上
        if (opts.marks && raw.startsWith('^')) raw += BOUNDARY + 'ˈˌ'
        pushClass(
          { name: '[' + shown + ']', members: Array.from(literalEscapes(inner)) },
          '[' + raw + ']'
        )
      }
      i = j
    } else if (c >= 'A' && c <= 'Z' && classes.has(c)) {
      let j = i + 1
      while (j < chars.length && chars[j] >= '0' && chars[j] <= '9') j++
      const number = chars.slice(i + 1, j).join('')
      const match = constrained({ name: c + number, members: classes.get(c)! }, j)
      if (number && opts.numbered) {
        // C1、V2：编号相同的是同一个音——第一次定义捕获组，之后回指
        const name = c + number
        const k = seen.get(name) ?? 0
        seen.set(name, k + 1)
        const ref = opts.numberedMembers?.get(name) ?? match.ref
        const body = ref.members.length
          ? classRegex(ref.members, opts.marks, ref.alias ?? opts.classAliases?.get(ref.members))
          : '(?!)'
        unit(opts.numbered(name, k) === 'def' ? `(?<n${name}>${body})` : `\\k<n${name}>`)
      } else pushClass(match.ref, match.ref.members.length ? null : '(?!)')
      i = match.end - 1
    } else if (opts.marks && '|*+^$})]'.includes(c)) {
      // 正则里的记号原样放；| 后面是另一支，开头同样不加跳过
      out += c
      if (c === '|') lead = !!opts.noLeadSkip
    } else {
      if (c >= 'A' && c <= 'Z') opts.warn(`未定义的音类 ${c}，按字面字符处理`)
      unit(c === 'g' || c === 'ɡ' ? '[gɡ]' : c)
    }
    i++
  }
  return { re: out, firstClass, groupIndex }
}

function expandSegmentTarget(segments: RuleSegment[], marks = false): string {
  return segments
    .map((segment, i) => {
      const body = classRegex(segment.targetClass.members, marks, segment.targetClass.alias)
      return (marks && i ? SKIP : '') + `(?<${segment.capture}>${body})`
    })
    .join('')
}

function parseReplacement(
  s: string,
  classes: Map<string, string[]>,
  features?: FeatureTable,
  warn?: (m: string) => void,
  surfaceMembers?: ReadonlyMap<string[], string[]>
): ReplacementPart[] {
  const parts: ReplacementPart[] = []
  let text = ''
  const chars = Array.from(s)
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    const lit = escapedChar(c)
    if (c === '.') {
      // 与目标/环境的显式单位分隔一致，替换中也不输出这个点。
    } else if (lit !== null) {
      text += lit
    } else if (c === '{') {
      let j = i + 1
      while (j < chars.length && chars[j] !== '}') j++
      const name = chars.slice(i + 1, j).join('')
      const members = classes.get('{' + name + '}')
      if (members) {
        if (text) parts.push({ kind: 'text', text })
        text = ''
        const match = intersectClass(
          { name, members, outputMembers: surfaceMembers?.get(members) },
          chars,
          j + 1,
          features,
          warn
        )
        parts.push({ kind: 'class', ref: match.ref })
        j = match.end - 1
      } else text += '{' + name + '}'
      i = j
    } else if (c === '[') {
      // 临时音类：与目标里的音类按位置对应（[ptk] > [bdg]）；[-送气] 这样的特征同样按位置对应
      let j = i + 1
      while (j < chars.length && chars[j] !== ']') j++
      if (j >= chars.length) {
        text += c
        continue
      }
      if (text) parts.push({ kind: 'text', text })
      text = ''
      const inner = chars.slice(i + 1, j).join('')
      const shown = decodeEscapes(inner)
      if (FEATURE_REF.test(shown)) {
        const f = resolveFeatures(shown, features)
        for (const m of f.missing) warn?.(`未定义的特征 ${m}`)
        if (!f.members && !f.missing.length)
          warn?.(`替换里的 [${shown.trim()}] 要在特征定义里列出成员，才能按位置对应`)
        parts.push({ kind: 'class', ref: { name: '[' + shown + ']', members: f.members ?? [] } })
      } else
        parts.push({
          kind: 'class',
          ref: {
            name: '[' + shown + ']',
            members: temporaryClassMembers(inner) ?? Array.from(literalEscapes(inner))
          }
        })
      i = j
    } else if (c >= 'A' && c <= 'Z' && classes.has(c)) {
      if (text) parts.push({ kind: 'text', text })
      text = ''
      let j = i + 1
      while (j < chars.length && chars[j] >= '0' && chars[j] <= '9') j++
      if (j > i + 1) {
        parts.push({ kind: 'ref', name: c + chars.slice(i + 1, j).join('') })
        i = j - 1
      } else {
        const members = classes.get(c)!,
          match = intersectClass(
            { name: c, members, outputMembers: surfaceMembers?.get(members) },
            chars,
            j,
            features,
            warn
          )
        parts.push({ kind: 'class', ref: match.ref })
        i = match.end - 1
      }
    } else if (c === '@') {
      let j = i + 1
      while (j < chars.length && /[\p{L}\p{N}_\-.]/u.test(chars[j])) j++
      const name = chars.slice(i + 1, j).join('')
      const members = classes.get('@' + name)
      if (members) {
        if (text) parts.push({ kind: 'text', text })
        text = ''
        parts.push({ kind: 'class', ref: { name: '@' + name, members } })
      } else text += '@' + name
      i = j - 1
    } else text += c
  }
  if (text) parts.push({ kind: 'text', text })
  if (surfaceMembers)
    for (const part of parts) {
      if (part.kind !== 'class') continue
      const original = surfaceMembers.get(part.ref.members)
      if (original) part.ref.outputMembers = original
    }
  return parts
}

/** 一段文本里编号音类（C1、V2…）按出现顺序的名字；{长名}、[临时音类]、@语素 里的不算 */
function numberedNames(s: string, classes: Map<string, string[]>): string[] {
  const clean = s
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/@[\p{L}\p{N}_\-.]+/gu, ' ')
  const out: string[] = []
  for (const m of clean.matchAll(/([A-Z])(\d+)/g)) if (classes.has(m[1])) out.push(m[1] + m[2])
  return out
}

type NumberedPlan = Record<
  'left' | 'target' | 'right',
  (name: string, k: number) => 'def' | 'ref'
> & {
  members: Map<string, ClassRef>
}

/**
 * 编号音类在哪一次出现时定义捕获组：正则按「左环境 → 目标 → 右环境」的顺序匹配，
 * 先匹配到的那次定义，后面的回指；左环境是往回匹配的，所以左边取最右的那一次。
 */
function planNumbered(
  left: string,
  target: string,
  right: string,
  classes: Map<string, string[]>,
  features?: FeatureTable,
  aliases?: ReadonlyMap<string[], ClassAlias>
): NumberedPlan {
  // 同一编号的任一次出现都约束同一个成员，包括约束写在后续回指上的情形。
  const members = new Map<string, ClassRef>()
  for (const source of [left, target, right]) {
    const chars = Array.from(source)
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === '{' || chars[i] === '[') {
        const close = chars[i] === '{' ? '}' : ']'
        while (i < chars.length && chars[i] !== close) i++
        continue
      }
      const base = classes.get(chars[i])
      if (!base || !/[A-Z]/u.test(chars[i])) continue
      let end = i + 1
      while (end < chars.length && /[0-9]/u.test(chars[end])) end++
      if (end === i + 1) continue
      const name = chars.slice(i, end).join(''),
        match = intersectClass(
          { name, members: base, alias: aliases?.get(base) },
          chars,
          end,
          features
        )
      if (match.end > end) {
        const prior = members.get(name)
        const narrowed = prior
          ? prior.members.filter((member) =>
              match.ref.members.some((value) => gEquivalent(member, value))
            )
          : match.ref.members
        members.set(name, {
          ...match.ref,
          members: narrowed,
          alias:
            match.ref.alias && narrowed.includes(match.ref.alias.member)
              ? match.ref.alias
              : undefined
        })
      }
      i = match.end - 1
    }
  }
  const defined = new Set<string>()
  const decide = (names: string[], fromEnd: boolean): Map<string, number> => {
    const counts = new Map<string, number>()
    for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1)
    const defAt = new Map<string, number>()
    for (const [n, total] of counts) {
      if (defined.has(n)) continue
      defAt.set(n, fromEnd ? total - 1 : 0)
      defined.add(n)
    }
    return defAt
  }
  const l = decide(numberedNames(left, classes), true)
  const t = decide(numberedNames(target, classes), false)
  const r = decide(numberedNames(right, classes), false)
  const by =
    (m: Map<string, number>) =>
    (name: string, k: number): 'def' | 'ref' =>
      m.get(name) === k ? 'def' : 'ref'
  return { left: by(l), target: by(t), right: by(r), members }
}

/** 目标的正则里只有普通字符和转义的标点时，还原成它要找的那串字；否则 undefined */
function literalOf(re: string): string | undefined {
  if (!re || !/^(?:[^\\^$.*+?()[\]{}|]|\\[^A-Za-z0-9])*$/u.test(re)) return undefined
  return re.replace(/\\(.)/gsu, '$1')
}

function compile(left: string, target: string, right: string): RegExp {
  const src = (left ? `(?<=${left})` : '') + `(${target})` + (right ? `(?=${right})` : '')
  try {
    return new RegExp(src, 'gu')
  } catch {
    return new RegExp(src, 'g')
  }
}

/**
 * 目标或替换里顶层的 `?`（不在 [] {} () 里、没被反斜杠转义）：if-else 规则的「满足 ? 不满足」。
 * 没有返回 null，不止一个返回 'many'。
 */
export function splitBranches(s: string): [string, string] | 'many' | null {
  const chars = Array.from(s)
  let depth = 0
  let at = -1
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c === '[' || c === '{' || c === '(') depth++
    else if ((c === ']' || c === '}' || c === ')') && depth > 0) depth--
    else if (c === '?' && depth === 0) {
      if (at >= 0) return 'many'
      at = i
    }
  }
  if (at < 0) return null
  return [
    chars.slice(0, at).join('').trim(),
    chars
      .slice(at + 1)
      .join('')
      .trim()
  ]
}

function splitContext(s: string): Context | null {
  const idx = s.indexOf('_')
  if (idx < 0) return null
  return { left: s.slice(0, idx).trim(), right: s.slice(idx + 1).trim() }
}

// ───────────────────────── 重音规则、特征的写法（列表视图用） ─────────────────────────

/** 重音规则里一条的可编辑表示 */
export interface StressClauseDraft {
  /** 只对这些词类生效（语素的类型也算）：`名词|形容词`，开头写 `!` 是「不是这些」；空着不限 */
  pos: string
  /** 音节数：null 不限 */
  count: number | null
  orMore: boolean
  /** '1'、'-2'、'0'（不重读）、'*'（从前找第一个符合的）、'-*'（从后找） */
  position: string
  /** 音节核要是什么（空：不限） */
  target: string
  left: string
  right: string
  exceptLeft: string
  exceptRight: string
}

export interface StressRuleDraft {
  /** 词条标了特殊重音（并勾了「传递特殊重音」）时整个词按它标，写成开头的 `@` */
  special: boolean
  clauses: StressClauseDraft[]
  /** 分段符号；空表示不分段 */
  split: string
  /** 主重音在第几段 */
  head: number
}

const CLAUSE_HEAD = /^\s*(?:<([^>]*)>\s*)?(?:\(\s*(\d+)\s*(\+?)\s*\)\s*)?(-?\*|-?\d+)(.*)$/su
const SPLIT_TAIL = /^\s*(\S+)\s+(-?\d+)\s*$/u

/** 把 = 后面那一截拆成几条（不编译；原文里的转义保持原样） */
export function parseStressText(text: string): StressRuleDraft & { errors: string[] } {
  const enc = encodeEscapes(text)
  const errors: string[] = []
  let body = enc
  let split = ''
  let head = -1
  // 分段写在最后一个 | 后面；<名词|形容词> 尖括号里的 | 不算
  let bar = body.lastIndexOf('|')
  while (bar >= 0 && body.lastIndexOf('<', bar) > body.lastIndexOf('>', bar))
    bar = body.lastIndexOf('|', bar - 1)
  if (bar >= 0 && topLevelIndex(body, '|', bar) === bar) {
    const tail = SPLIT_TAIL.exec(body.slice(bar + 1))
    if (tail) {
      split = decodeEscapes(tail[1])
      head = Number(tail[2]) || -1
      body = body.slice(0, bar)
    }
  }
  const clauses: StressClauseDraft[] = []
  let special = false
  for (const piece of splitTopLevel(body, ',')) {
    if (!piece.trim()) continue
    if (piece.trim() === '@') {
      special = true
      continue
    }
    const m = CLAUSE_HEAD.exec(piece)
    if (!m) {
      errors.push(
        `「${decodeEscapes(piece.trim())}」要以音节位置开头：1、2、-1、-2、0、* 或 -*（或者单独一个 @）`
      )
      continue
    }
    let rest = m[5]
    let target = rest
    let env = ''
    const slash = topLevelIndex(rest, '/')
    if (slash >= 0) {
      target = rest.slice(0, slash)
      env = rest.slice(slash + 1)
    }
    rest = env
    let exc = ''
    const dash = topLevelIndex(rest, '-')
    if (dash >= 0) {
      exc = rest.slice(dash + 1)
      rest = rest.slice(0, dash)
    }
    const ctx = rest.trim() ? splitContext(rest) : { left: '', right: '' }
    const ex = exc.trim() ? splitContext(exc) : { left: '', right: '' }
    if (!ctx || !ex) {
      errors.push(`「${decodeEscapes(piece.trim())}」的环境缺少 _`)
      continue
    }
    clauses.push({
      pos: decodeEscapes((m[1] ?? '').trim()),
      count: m[2] ? Number(m[2]) : null,
      orMore: !!m[3],
      position: m[4] === '-0' ? '0' : m[4],
      target: decodeEscapes(target.trim()),
      left: decodeEscapes(ctx.left),
      right: decodeEscapes(ctx.right),
      exceptLeft: decodeEscapes(ex.left),
      exceptRight: decodeEscapes(ex.right)
    })
  }
  return { special, clauses, split, head, errors }
}

/** 一条写回文本：`(2) -1 {双元音} / _C - #_` */
export function formatStressClause(c: StressClauseDraft): string {
  let out = c.pos.trim() ? `<${c.pos.trim()}> ` : ''
  if (c.count !== null) out += `(${c.count}${c.orMore ? '+' : ''}) `
  out += c.position.trim() || '1'
  if (c.target.trim()) out += ' ' + c.target.trim()
  const ctx = c.left.trim() || c.right.trim()
  const exc = c.exceptLeft.trim() || c.exceptRight.trim()
  if (ctx || exc) out += ` / ${c.left.trim()}_${c.right.trim()}`
  if (exc) out += ` - ${c.exceptLeft.trim()}_${c.exceptRight.trim()}`
  return out
}

/** = 后面那一截：几条用 , 连起来，分段写在 | 后面 */
export function formatStressText(d: StressRuleDraft): string {
  const body = [...(d.special ? ['@'] : []), ...d.clauses.map(formatStressClause)].join(' , ')
  return d.split.trim() ? `${body} | ${d.split.trim()} ${d.head || -1}` : body
}

export function formatStressLine(
  level: 'primary' | 'secondary',
  d: StressRuleDraft,
  comment = ''
): string {
  return (
    `${level === 'secondary' ? 'ˌ' : 'ˈ'} = ${formatStressText(d)}`.trimEnd() +
    (comment.trim() ? `  ; ${comment.trim()}` : '')
  )
}

/** 解析特征定义行；不是则返回 null */
export function parseFeatureLine(
  raw: string
): { name: string; sign: '+' | '-'; members: string[] } | null {
  const m = FEATURE_LINE.exec(stripComment(raw))
  if (!m) return null
  return {
    name: decodeEscapes(m[2]),
    sign: m[1] as '+' | '-',
    members: dedupe(featureMembers(m[3]).map(literalEscapes))
  }
}

export function formatFeatureLine(
  sign: '+' | '-',
  name: string,
  members: string[],
  comment = ''
): string {
  const list = members.map((m) => m.trim()).filter(Boolean)
  return (
    `[${sign}${name.trim()}] = ${list.join(' ')}`.trimEnd() +
    (comment.trim() ? `  ; ${comment.trim()}` : '')
  )
}

// ───────────────────────── 解析 ─────────────────────────

/** `-@ 规则集名 : 起始阶段 .. 终止阶段`（冒号与阶段都可以不写） */
const INCLUDE_LINE = /^-@\s*([^:：]+?)\s*(?:[:：]\s*(.*))?$/u

/** 引用行：找到那套音变、解析它，并算出这一段会经过哪些阶段 */
function parseInclude(
  content: string,
  line: number,
  raw: string,
  comment: string,
  options: ParseOptions,
  fail: (message: string) => void
): IncludeLine {
  const empty: IncludeLine = {
    kind: 'include',
    line,
    raw,
    comment,
    ref: '',
    from: null,
    to: null,
    program: null,
    markers: []
  }
  const say = (msg: string): void => {
    fail(msg)
  }
  const m = INCLUDE_LINE.exec(content)
  if (!m || !m[1].trim()) {
    say('引用要写成 `-@ 规则集名 : 起始阶段 .. 终止阶段`')
    return { ...empty, error: '引用要写成 `-@ 规则集名 : 起始阶段 .. 终止阶段`' }
  }
  const ref = decodeEscapes(m[1].trim())
  const range = (m[2] ?? '').trim()
  const parts = range ? range.split(/\s*(?:\.\.|…|→|->)\s*/u).filter(Boolean) : []
  const from = parts.length ? decodeEscapes(parts[0]) : null
  const to = parts.length > 1 ? decodeEscapes(parts[1]) : null
  const out: IncludeLine = { ...empty, ref, from, to }
  const stack = options.includeStack ?? []
  const bail = (msg: string): IncludeLine => {
    say(msg)
    out.error = msg
    return out
  }
  if (stack.includes(ref)) return bail(`「${ref}」转着圈引用了自己`)
  if (stack.length >= 4) return bail('引用套得太深了（最多四层）')
  const found = options.resolveInclude?.(ref)
  if (!found) return bail(`找不到叫「${ref}」的音变`)
  out.program = parseRuleText(found.text, {
    ...(found.options ?? {}),
    ...(options.caseInsensitive ? { caseInsensitive: true } : {}),
    resolveInclude: options.resolveInclude,
    includeStack: [...stack, ref]
  })
  // 引用的那套自己有错（包括它再往下引用出的错）：在这一行上提一句，省得看不见
  const inner = out.program.diagnostics.find((d) => d.severity === 'error')
  if (inner) bail(`「${ref}」里第 ${inner.line} 行：${inner.message}`)
  const names = out.program.markers
  if (from && !names.includes(from)) bail(`「${ref}」里没有叫「${from}」的阶段`)
  if (to && !names.includes(to)) bail(`「${ref}」里没有叫「${to}」的阶段`)
  // 这一段经过的阶段：从 from（含）到 to（含）
  const a = from ? names.indexOf(from) : 0
  const b = to ? names.indexOf(to) : names.length - 1
  out.markers = a >= 0 && b >= a ? names.slice(a, b + 1) : []
  return out
}

const atomicResolvers = new WeakMap<RuleProgram, NonNullable<ParseOptions['resolveInclude']>>()

/** 避开用户定义和输入中的真实字符。只在输入碰巧用到同一私用字符时重新编译。 */
export function programForInput(program: RuleProgram, input: string): RuleProgram {
  if (!program.atoms?.pairs.some(([, symbol]) => input.includes(symbol))) return program
  return compileRuleText(
    program.atoms.source,
    {
      ...program.atoms.options,
      resolveInclude: atomicResolvers.get(program)
    },
    input
  )
}

export function parseRuleText(text: string, options: ParseOptions = {}): RuleProgram {
  return compileRuleText(text, options, '')
}

function compileRuleText(text: string, options: ParseOptions, reserved: string): RuleProgram {
  const classes = new Map<string, string[]>()
  const importedAliases = new Map<string, ClassAlias>()
  const sourceAliases = new Map(options.classAliases)
  for (const [k, v] of Object.entries(options.classes ?? {})) {
    const key = k.length === 1 ? k : `{${k.replace(/^\{|\}$/g, '')}}`
    classes.set(key, v)
    const alias = sourceAliases.get(k)
    if (alias) importedAliases.set(key, alias)
    else importedAliases.delete(key)
  }
  const replacements: [string, string][] = [...(options.replacements ?? [])]
  // @语素 作为一种音类：成员是它的各异体形
  for (const [name, forms] of Object.entries(options.morphemes ?? {}))
    if (forms.length) classes.set('@' + name, forms)
  const rawLines = text.split(/\r?\n/)
  const diagnostics: Diagnostic[] = []

  // 第一遍：收集音类与多合字母（允许写在任何位置）
  const kinds: (
    | 'blank'
    | 'comment'
    | 'class'
    | 'replacement'
    | 'marker'
    | 'rule'
    | 'stress'
    | 'feature'
    | 'include'
    | 'simultaneous-start'
    | 'simultaneous-end'
    | 'mapping'
  )[] = []
  let foundMapping = false
  const contents: string[] = []
  rawLines.forEach((raw) => {
    const content = stripComment(raw)
    contents.push(content)
    if (
      options.mappingBlock &&
      !foundMapping &&
      isMappingDirective(raw, options.mappingBlock.directive)
    ) {
      foundMapping = true
      kinds.push('mapping')
      return
    }
    if (!content) {
      kinds.push(raw.trim() ? 'comment' : 'blank')
      return
    }
    if (content.startsWith('#')) {
      kinds.push('comment')
      return
    }
    if (content.startsWith('-(') && !content.includes('>')) {
      kinds.push('simultaneous-start')
      return
    }
    if (content === '-)') {
      kinds.push('simultaneous-end')
      return
    }
    if (content.startsWith('-*')) {
      kinds.push('marker')
      return
    }
    if (content.startsWith('-@')) {
      kinds.push('include')
      return
    }
    if (STRESS_LINE.test(content)) {
      kinds.push('stress')
      return
    }
    if (FEATURE_LINE.test(content)) {
      kinds.push('feature')
      return
    }
    const cm = CLASS_LINE.exec(content)
    if (cm) {
      classes.set(cm[1], classMembers(cm[1], cm[2]))
      importedAliases.delete(cm[1])
      kinds.push('class')
      return
    }
    if (!content.includes('>')) {
      const rm = REPL_LINE.exec(content)
      if (rm) {
        replacements.push([literalEscapes(rm[1]), literalEscapes(rm[2])])
        kinds.push('replacement')
        return
      }
    }
    kinds.push('rule')
  })
  let atoms: RuleProgram['atoms']
  if (replacements.some(([written, internal]) => !written && internal)) {
    const serializable = { ...options }
    delete serializable.resolveInclude
    // 词库取样 Worker 也会带走声明；只存可克隆的数据，不携带项目引用或解析回调。
    const saved = JSON.stringify(serializable)
    const occupied = new Set(text + saved + reserved)
    const pairs: [string, string][] = []
    let code = 0xe000
    for (let i = 0; i < replacements.length; i++) {
      const [written, internal] = replacements[i]
      if (written || !internal) continue
      let symbol: string
      do {
        if (code === 0xf900) code = 0xf0000
        if (code === 0xffffe) code = 0x100000
        if (code >= ESCAPE_BASE) throw new RangeError('Too many atomic multigraphs')
        symbol = String.fromCodePoint(code++)
      } while (occupied.has(symbol))
      const pair: [string, string] = [internal, symbol]
      pairs.push(pair)
      replacements[i] = pair
    }
    atoms = { pairs, source: text, options: JSON.parse(saved) as ParseOptions }
  }
  replacements.sort((a, b) => b[0].length - a[0].length)
  // 引用的规则可能生成真实私用字符，编译引用的同时收集它们，避免回到外层时误解码。
  const nestedChars = new Set<string>()
  const resolve = options.resolveInclude
  const includeOptions =
    atoms && resolve
      ? {
          ...options,
          resolveInclude: (name: string) => {
            const found = resolve(name)
            if (found)
              for (const c of (found.text + JSON.stringify(found.options ?? {})).match(
                /\p{Co}/gu
              ) ?? [])
                nestedChars.add(c)
            return found
          }
        }
      : options
  // 音类成员也要过一遍多合字母替换（用户在音类里写 th，等价于写 θ）
  const classAliases = new Map<string[], ClassAlias>()
  const surfaceMembers = new Map<string[], string[]>()
  const declaredClassNames = new Set(classes.keys())
  for (const [k, v] of classes) {
    const members = v.map((m) =>
      applyReplacements(m, replacements, false, false, options.caseInsensitive)
    )
    classes.set(k, members)
    if (options.caseInsensitive) surfaceMembers.set(members, v)
    const alias = importedAliases.get(k)
    // 明确配置的多合字母或替换可以让两种字符各有不同的用途。
    if (
      alias &&
      !replacements.some(([from, to]) =>
        [alias.alias, alias.member].some(
          (letter) =>
            letter === from ||
            letter === to ||
            (options.caseInsensitive &&
              (sameCaseInsensitive(letter, from) || sameCaseInsensitive(letter, to)))
        )
      ) &&
      members.includes(alias.member) &&
      !members.includes(alias.alias)
    )
      classAliases.set(members, alias)
  }

  // 切音节的设置：语言给的，加上规则文本里名为 V / C 的音类、多字母的音类成员、多合字母的内部符号
  const base = options.syllables
  const units = new Set(base?.units ?? [])
  const atomize = (s: string): string =>
    atoms ? applyReplacements(s, atoms.pairs, true, false, options.caseInsensitive) : s
  const nuclei = new Set((base?.nuclei ?? []).map(atomize))
  const consonants = new Set((base?.consonants ?? []).map(atomize))
  for (const [, to] of replacements) units.add(to)
  for (const [k, v] of classes) {
    if (k.startsWith('@')) continue
    const name = k.replace(/^\{|\}$/g, '')
    for (const m of v) {
      if (Array.from(m).length > 1) units.add(m)
      if (NUCLEUS_CLASS.test(name)) nuclei.add(m)
      else if (CONSONANT_CLASS.test(name)) consonants.add(m)
    }
  }
  const classTemplate = base?.classTemplate
    ? compileClassSyllableTemplate(
        base.classTemplate.source,
        Object.fromEntries(
          [...classes]
            .filter(([name]) => !name.startsWith('@'))
            .map(([name, members]) => [name.replace(/^\{|\}$/g, ''), members])
        ),
        { nuclei: [...nuclei], consonants: [...consonants] }
      )
    : undefined
  const syllables: SyllableScheme = {
    classTemplate,
    units: [...units],
    nuclei: [...nuclei],
    consonants: [...consonants].filter((c) => !nuclei.has(c)),
    onsets: (base?.onsets ?? []).map((onset) =>
      applyReplacements(onset, replacements, true, false, options.caseInsensitive)
    ),
    codas: (base?.codas ?? []).map((coda) =>
      applyReplacements(coda, replacements, true, false, options.caseInsensitive)
    ),
    clusterSplits: base?.clusterSplits?.map((rule) => ({
      ...rule,
      cluster: applyReplacements(rule.cluster, replacements, true, false, options.caseInsensitive)
    })),
    maxOnset:
      classTemplate && !classTemplate.issues.length
        ? classTemplate.maxOnset
        : (base?.maxOnset ?? null),
    maxCoda:
      classTemplate && !classTemplate.issues.length
        ? classTemplate.maxCoda
        : (base?.maxCoda ?? null),
    ...(base?.respectOnsetLimits ? { respectOnsetLimits: true } : {})
  }

  const groupAt = new Map<number, SimultaneousGroup>()
  const groupBoundaries = new Map<number, SimultaneousGroup>()
  let openGroup: SimultaneousGroup | null = null
  kinds.forEach((kind, index) => {
    const line = index + 1
    if (kind === 'simultaneous-start') {
      if (openGroup) {
        openGroup.valid = false
        diagnostics.push({ line, severity: 'error', message: '同时组不能嵌套' })
        groupBoundaries.set(line, openGroup)
      } else {
        openGroup = {
          line,
          endLine: rawLines.length,
          name: literalEscapes(contents[index].slice(2).trim()),
          valid: true
        }
        groupBoundaries.set(line, openGroup)
      }
    } else if (kind === 'simultaneous-end') {
      if (!openGroup)
        diagnostics.push({ line, severity: 'error', message: '同时组结束行缺少对应的开始行' })
      else {
        openGroup.endLine = line
        groupBoundaries.set(line, openGroup)
        openGroup = null
      }
    } else if (openGroup) groupAt.set(line, openGroup)
  })
  if (openGroup) {
    const missing = openGroup as SimultaneousGroup
    missing.valid = false
    diagnostics.push({ line: missing.line, severity: 'error', message: '同时组缺少结束行 -)' })
  }
  const lines: ParsedLine[] = []
  const steps: (ParsedRule | MarkerLine | StressLine | IncludeLine | MappingLine)[] = []
  const markers: string[] = []
  /** 特征按行生效：每遇到一行定义换一张新表，前面的规则仍用旧表 */
  let features: FeatureTable = new Map()
  const prepareFeatureMembers = (written: readonly string[]): string[] => {
    const members = dedupe(
      written.map((member) =>
        applyReplacements(member, replacements, false, false, options.caseInsensitive)
      )
    )
    if (options.caseInsensitive)
      surfaceMembers.set(
        members,
        members.map((member) =>
          written.find(
            (value) => applyReplacements(value, replacements, false, false, true) === member
          )!
        )
      )
    return members
  }
  for (const [name, definition] of Object.entries(options.features ?? {})) {
    features.set(name, {
      plus: Array.isArray(definition?.plus) ? prepareFeatureMembers(definition.plus) : null,
      minus: Array.isArray(definition?.minus) ? prepareFeatureMembers(definition.minus) : null
    })
  }
  /** 前面出现过重音规则：之后的规则都要跳过词里的重音记号 */
  let stressScope = false

  rawLines.forEach((raw, idx) => {
    const line = idx + 1
    const kind = kinds[idx]
    const content = contents[idx]
    const comment = commentOf(raw)
    if (kind === 'simultaneous-start' || kind === 'simultaneous-end') {
      const group = groupBoundaries.get(line)
      if (group) lines.push({ kind, line, raw, comment, group })
      else
        lines.push({ kind: 'error', line, raw, comment, message: '同时组结束行缺少对应的开始行' })
      return
    }
    if (
      groupAt.has(line) &&
      (kind === 'stress' || kind === 'marker' || kind === 'include' || kind === 'mapping')
    ) {
      const message = '同时组内不能包含阶段、重音或引用，请移到组外'
      diagnostics.push({ line, severity: 'error', message })
      lines.push({ kind: 'error', line, raw, comment, message })
      return
    }
    if (kind === 'mapping' && options.mappingBlock) {
      const block: MappingLine = { kind, line, raw, comment, block: options.mappingBlock }
      lines.push(block)
      steps.push(block)
      return
    }
    if (kind === 'blank' || kind === 'comment' || kind === 'class' || kind === 'replacement') {
      lines.push({ kind, line, raw, comment })
      return
    }
    if (kind === 'marker') {
      const name = decodeEscapes(content.slice(2).trim())
      const m: MarkerLine = { kind: 'marker', line, raw, comment, name }
      lines.push(m)
      steps.push(m)
      if (!markers.includes(name)) markers.push(name)
      return
    }
    if (kind === 'include') {
      const inc = parseInclude(content, line, raw, comment, includeOptions, (msg) =>
        diagnostics.push({ line, severity: 'error', message: msg })
      )
      lines.push(inc)
      steps.push(inc)
      for (const name of inc.markers) if (!markers.includes(name)) markers.push(name)
      return
    }
    const warn = (message: string): void => {
      if (diagnostics.some((d) => d.line === line && d.message === message)) return
      diagnostics.push({ line, severity: 'warning', message })
    }
    const fail = (message: string): void => {
      diagnostics.push({ line, severity: 'error', message })
      lines.push({ kind: 'error', line, raw, comment, message })
    }

    if (kind === 'feature') {
      const fm = FEATURE_LINE.exec(content)!
      const name = decodeEscapes(fm[2])
      const sign = fm[1] as '+' | '-'
      // 显示、再写回用原来的写法（ng）；匹配用换过多合字母的（ŋ）
      const written = dedupe(featureMembers(fm[3]).map(literalEscapes))
      const members = prepareFeatureMembers(written)
      if (!members.length) warn(`特征 [${sign}${name}] 没有成员`)
      const prev = features.get(name) ?? { plus: null, minus: null }
      features = new Map(features)
      features.set(name, sign === '+' ? { ...prev, plus: members } : { ...prev, minus: members })
      lines.push({ kind: 'feature', line, raw, comment, name, sign, members: written })
      return
    }

    if (kind === 'stress') {
      const sm = STRESS_LINE.exec(content)!
      const draft = parseStressText(decodeEscapes(sm[2]))
      if (draft.errors.length) return fail(draft.errors[0])
      const clauses: StressClause[] = []
      try {
        for (const c of draft.clauses) {
          const pattern = (x: string): string =>
            applyReplacements(
              encodeEscapes(x),
              replacements,
              false,
              true,
              options.caseInsensitive,
              declaredClassNames
            )
          const common = { captureFirst: false, warn, marks: true, features, classAliases }
          const matcher = (target: string, ctx: Context): ClauseMatcher => {
            const t = target
              ? expand(pattern(target), classes, { ...common, boundary: null, noLeadSkip: true }).re
              : ''
            const l = ctx.left
              ? expand(pattern(ctx.left), classes, { ...common, boundary: '^' }).re
              : ''
            const r = ctx.right
              ? expand(pattern(ctx.right), classes, { ...common, boundary: '$' }).re
              : ''
            return {
              target: t ? new RegExp(`(?:${t})`, 'u') : null,
              left: l ? new RegExp(`(?<=(?:${l})${SKIP})`, 'uy') : null,
              right: r ? new RegExp(`(?=${r})`, 'uy') : null
            }
          }
          const context = { left: c.left, right: c.right }
          const exception =
            c.exceptLeft || c.exceptRight ? { left: c.exceptLeft, right: c.exceptRight } : null
          const posRaw = c.pos.trim()
          const names = posRaw
            .replace(/^!/, '')
            .split(/[|、\s]+/)
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean)
          clauses.push({
            raw: formatStressClause(c),
            pos: names.length ? { names, negate: posRaw.startsWith('!') } : null,
            count: c.count,
            orMore: c.orMore,
            position:
              c.position === '*' ? 'first' : c.position === '-*' ? 'last' : Number(c.position),
            target: c.target,
            context,
            exception,
            match: matcher(c.target, context),
            except: exception ? matcher('', exception) : null
          })
        }
      } catch (e) {
        return fail(`正则无法编译：${(e as Error).message}`)
      }
      const st: StressLine = {
        kind: 'stress',
        line,
        raw,
        comment,
        level: sm[1] === 'ˌ' ? 'secondary' : 'primary',
        text: decodeEscapes(sm[2]).trim(),
        special: draft.special,
        clauses,
        split: draft.split,
        head: draft.head
      }
      lines.push(st)
      steps.push(st)
      stressScope = true
      return
    }

    // 目标 > 替换 / 环境 - 排除（[-送气] 里的 - 不算排除）
    let rulePart = content
    let contextPart = ''
    const slash = topLevelIndex(content, '/')
    if (slash >= 0) {
      rulePart = content.slice(0, slash)
      contextPart = content.slice(slash + 1)
    }
    let exceptionPart = ''
    const dash = topLevelIndex(contextPart, '-')
    if (dash >= 0) {
      exceptionPart = contextPart.slice(dash + 1).trim()
      contextPart = contextPart.slice(0, dash)
    }
    const gt = rulePart.indexOf('>')
    if (gt < 0) return fail('缺少 >')
    // 编译用换过多合字母的（th → θ）；留给界面显示、再写回规则的是原来的写法
    const writtenTarget = rulePart.slice(0, gt).trim()
    const writtenReplacement = rulePart.slice(gt + 1).trim()
    const target = applyReplacements(
      writtenTarget,
      replacements,
      false,
      true,
      options.caseInsensitive,
      declaredClassNames
    )
    const replacement = applyReplacements(writtenReplacement, replacements, false, true)
    const sigma = content.includes('σ')
    const marks = stressScope || sigma
    const featureHits: Record<string, string[]> = {}
    const classIntersections: Record<string, string[]> = {}
    const featureExclusions: Record<string, string[]> = {}

    const contexts: Context[] = []
    const writtenContexts: Context[] = []
    if (contextPart.trim()) {
      for (const piece of splitTopLevel(contextPart, ',')) {
        const ctx = splitContext(
          applyReplacements(
            piece.trim(),
            replacements,
            false,
            true,
            options.caseInsensitive,
            declaredClassNames
          )
        )
        if (!ctx) return fail(`环境「${decodeEscapes(piece.trim())}」缺少 _`)
        contexts.push(ctx)
        writtenContexts.push(splitContext(piece.trim())!)
      }
    } else {
      contexts.push({ left: '', right: '' })
      writtenContexts.push({ left: '', right: '' })
    }
    // 排除也可以写几个，跟环境一样用 , 隔开
    const exceptions: Context[] = []
    const writtenExceptions: Context[] = []
    if (exceptionPart) {
      for (const piece of splitTopLevel(exceptionPart, ',')) {
        if (!piece.trim()) continue
        const ex = splitContext(
          applyReplacements(
            piece.trim(),
            replacements,
            false,
            true,
            options.caseInsensitive,
            declaredClassNames
          )
        )
        if (!ex) return fail(`排除环境「${decodeEscapes(piece.trim())}」缺少 _`)
        if (ex.left || ex.right) {
          exceptions.push(ex)
          writtenExceptions.push(splitContext(piece.trim())!)
        }
      }
    }

    const quiet = (): void => {}
    // 左环境里定义了几个编号捕获组：目标的捕获组要往后数这么多
    const groupsIn = (re: string): number => (re.match(/\(\?<n[A-Z]\d+>/g) ?? []).length
    const common = {
      marks,
      features,
      featureHits,
      featureExclusions,
      classAliases,
      classIntersections
    }
    /** 左环境：按音节、重音匹配时，环境和目标之间也可以隔着记号 */
    const leftOf = (re: string): string => (marks && re ? `(?:${re})${SKIP}` : re)
    /** 某个目标在各个环境里的匹配（带排除）；环境的警告只报一次 */
    const compileFor = (
      tgt: string,
      envWarn: (m: string) => void,
      segments?: RuleSegment[]
    ): CompiledContext[] => {
      const out: CompiledContext[] = []
      for (const ctx of contexts) {
        const plan = planNumbered(ctx.left, tgt, ctx.right, classes, features, classAliases)
        const l = expand(ctx.left, classes, {
          ...common,
          boundary: '^',
          captureFirst: false,
          warn: envWarn,
          numbered: plan.left,
          numberedMembers: plan.members
        }).re
        const tt = segments
          ? expandSegmentTarget(segments, marks)
          : expand(tgt, classes, {
              ...common,
              boundary: null,
              captureFirst: true,
              warn: quiet,
              numbered: plan.target,
              numberedMembers: plan.members,
              noLeadSkip: marks
            }).re
        const r = expand(ctx.right, classes, {
          ...common,
          boundary: '$',
          captureFirst: false,
          warn: envWarn,
          numbered: plan.right,
          numberedMembers: plan.members
        }).re
        const main = compile(leftOf(l), tt, r)
        const excludes: RegExp[] = []
        for (const exception of exceptions) {
          const ep = planNumbered(
            exception.left,
            tgt,
            exception.right,
            classes,
            features,
            classAliases
          )
          const el = expand(exception.left, classes, {
            ...common,
            boundary: '^',
            captureFirst: false,
            warn: envWarn,
            numbered: ep.left,
            numberedMembers: ep.members
          }).re
          const et = segments
            ? expandSegmentTarget(segments, marks)
            : expand(tgt, classes, {
                ...common,
                boundary: null,
                captureFirst: true,
                warn: quiet,
                numbered: ep.target,
                numberedMembers: ep.members,
                noLeadSkip: marks
              }).re
          const er = expand(exception.right, classes, {
            ...common,
            boundary: '$',
            captureFirst: false,
            warn: envWarn,
            numbered: ep.right,
            numberedMembers: ep.members
          }).re
          excludes.push(compile(leftOf(el), et, er))
        }
        out.push({ main, excludes, offset: groupsIn(l) })
      }
      return out
    }

    // if-else：目标、替换里顶层的 ? 把规则分成「满足环境」「不满足环境」两路。
    // 替换以 \? 开头、后面还有东西、又写了环境时，读作「满足时换位 ? 不满足时……」（\?2）；
    // 单独一个 \?、没有环境的（文字映射）仍是问号本身
    const qmark = String.fromCodePoint(ESCAPE_BASE + 63)
    const branchText = (rep: string): string =>
      rep.startsWith(qmark) &&
      rep.length > qmark.length &&
      contextPart.trim() &&
      splitBranches(rep) === null
        ? '\\?' + rep.slice(qmark.length)
        : rep
    const replacementText = branchText(replacement)
    const targetSplit = splitBranches(target)
    const replacementSplit = splitBranches(replacementText)
    const writtenTargetSplit = splitBranches(writtenTarget)
    const writtenReplacementSplit = splitBranches(branchText(writtenReplacement))
    const pair = (x: [string, string] | 'many' | null, whole: string): [string, string] =>
      x && x !== 'many' ? x : [whole, whole]
    if (targetSplit === 'many' || replacementSplit === 'many')
      return fail(
        '一条规则的目标、替换里各只能有一个 ?（满足环境 ? 不满足环境）；要写问号本身用 \\?'
      )
    const branching = !!targetSplit || !!replacementSplit
    const [thenTarget, elseTarget] = targetSplit ?? [target, target]
    const [thenReplacement, elseReplacement] = replacementSplit ?? [replacement, replacement]
    /** 目标里第一个音类（编号音类是命名组、不算）：跟编好的正则里 tc 那一组是同一个 */
    const firstClassOf = (tgt: string): ExpandResult =>
      expand(tgt, classes, {
        boundary: null,
        captureFirst: true,
        warn,
        numbered: planNumbered('', tgt, '', classes).target,
        features,
        featureHits,
        featureExclusions,
        classAliases,
        classIntersections
      })
    /** 只对成对的纯音类/已定义特征段启用；普通文字下划线、转义和正则原样保留。 */
    const segmentsOf = (tgt: string, rep: string): RuleSegment[] | undefined => {
      const targets = splitTopLevel(tgt, '_').map((part) => part.trim())
      const replacements = splitTopLevel(rep, '_').map((part) => part.trim())
      if (
        targets.length < 2 ||
        targets.length !== replacements.length ||
        !targets.some(
          (part) => part.startsWith('[') && FEATURE_REF.test(decodeEscapes(part.slice(1, -1)))
        )
      )
        return undefined
      const segments: RuleSegment[] = []
      for (let i = 0; i < targets.length; i++) {
        const part = targets[i]
        const bracket = part.startsWith('[') && part.endsWith(']')
        const inner = bracket ? part.slice(1, -1) : ''
        if (!(
          /^[A-Z]$/.test(part) ||
          /^\{[^{}]+\}$/.test(part) ||
          (bracket &&
            (FEATURE_REF.test(decodeEscapes(inner)) ||
              temporaryClassMembers(inner) ||
              !/[\\^[\]-]/u.test(inner)))
        ))
          return undefined
        const ref = firstClassOf(part).firstClass
        const parts = parseReplacement(replacements[i], classes, features, warn, surfaceMembers)
        if (
          !ref?.members.length ||
          !parts.some((p) => p.kind === 'class') ||
          parts.some(
            (p) =>
              p.kind === 'ref' ||
              (p.kind === 'class' && p.ref.members.length !== ref.members.length)
          )
        )
          return undefined
        segments.push({
          capture: `segment${i}`,
          targetClass: ref,
          replacement: replacements[i],
          replacementParts: parts
        })
      }
      return segments
    }
    const thenSegments = segmentsOf(thenTarget, thenReplacement)
    const elseSegments = branching ? segmentsOf(elseTarget, elseReplacement) : undefined
    if (branching && !elseTarget) return fail('? 后面（不满足环境时）要改的目标不能为空')

    const t = firstClassOf(thenTarget)
    const literal =
      branching || marks
        ? undefined
        : literalOf(
            expand(thenTarget, classes, {
              ...common,
              boundary: null,
              captureFirst: true,
              warn: quiet,
              numbered: planNumbered('', thenTarget, '', classes).target
            }).re
          )
    let compiled: CompiledContext[] = []
    let branches: ParsedRule['branches']
    try {
      compiled = compileFor(thenTarget, warn, thenSegments)
      if (branching) {
        const e = firstClassOf(elseTarget)
        const anywherePlan = planNumbered('', elseTarget, '', classes, features, classAliases)
        const anywhere = compile(
          '',
          elseSegments
            ? expandSegmentTarget(elseSegments, marks)
            : expand(elseTarget, classes, {
                ...common,
                boundary: null,
                captureFirst: true,
                warn: quiet,
                numbered: anywherePlan.target,
                numberedMembers: anywherePlan.members,
                noLeadSkip: marks
              }).re,
          ''
        )
        const [wThenTarget, wElseTarget] = pair(writtenTargetSplit, writtenTarget)
        const [wThenRep, wElseRep] = pair(writtenReplacementSplit, writtenReplacement)
        const branch = (
          rep: string,
          shown: [string, string],
          x: ExpandResult,
          c: CompiledContext[],
          segments?: RuleSegment[]
        ): RuleBranch => ({
          target: decodeEscapes(shown[0]),
          replacement: decodeEscapes(shown[1]),
          targetClass: x.firstClass,
          targetGroup: x.groupIndex,
          replacementParts: parseReplacement(rep, classes, features, warn, surfaceMembers),
          ...(segments ? { segments } : {}),
          compiled: c
        })
        branches = {
          then: branch(thenReplacement, [wThenTarget, wThenRep], t, compiled, thenSegments),
          otherwise: {
            ...branch(
              elseReplacement,
              [wElseTarget, wElseRep],
              e,
              compileFor(elseTarget, quiet, elseSegments),
              elseSegments
            ),
            anywhere
          }
        }
        if (!contexts.some((c) => c.left || c.right) && !exceptions.length)
          warn('没有写环境：处处都算满足，? 后面那一路用不上')
      }
    } catch (e) {
      return fail(`正则无法编译：${(e as Error).message}`)
    }

    // 编译用的是带占位字符的文本；留给界面显示、再写回规则的换回反斜杠写法
    const shown = (c: Context): Context => ({
      left: decodeEscapes(c.left),
      right: decodeEscapes(c.right)
    })
    const rule: ParsedRule = {
      kind: 'rule',
      line,
      raw,
      comment,
      target: decodeEscapes(writtenTarget),
      replacement: decodeEscapes(writtenReplacement),
      contexts: writtenContexts.map(shown),
      exceptions: writtenExceptions.map(shown),
      targetClass: t.firstClass,
      targetGroup: t.groupIndex,
      compiled,
      replacementParts: parseReplacement(thenReplacement, classes, features, warn, surfaceMembers),
      ...(thenSegments ? { segments: thenSegments } : {}),
      marks,
      sigma,
      explicitStress: /[ˈˌ]/.test(target),
      ...(literal ? { literal } : {}),
      ...(branches ? { branches } : {}),
      ...(Object.keys(featureHits).length ? { featureMembers: featureHits } : {}),
      ...(Object.keys(classIntersections).length ? { classIntersections } : {}),
      ...(Object.keys(featureExclusions).length ? { featureExclusions } : {})
    }
    lines.push(rule)
    steps.push(rule)
  })

  for (const step of steps)
    if (step.kind === 'rule') {
      const group = groupAt.get(step.line)
      if (group) step.simultaneous = group
    }
  for (const group of new Set(groupBoundaries.values())) {
    if (
      diagnostics.some(
        (d) => d.severity === 'error' && d.line >= group.line && d.line <= group.endLine
      )
    )
      group.valid = false
  }
  if (atoms?.pairs.some(([, unit]) => nestedChars.has(unit))) {
    return compileRuleText(text, options, reserved + [...nestedChars].join(''))
  }
  const program: RuleProgram = {
    ...(atoms ? { atoms } : {}),
    classes,
    featureNames: [...features.keys()],
    replacements,
    lines,
    steps,
    markers,
    diagnostics,
    syllables,
    ...(options.stressSymbols ? { stressSymbols: options.stressSymbols } : {}),
    hasStress: steps.some((x) => x.kind === 'stress')
  }
  if (atoms && options.resolveInclude) atomicResolvers.set(program, options.resolveInclude)
  return program
}
