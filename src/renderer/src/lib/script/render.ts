/**
 * 转写 → 自定义文字。规则文本里的 `@glyphs` 展开为字形表自动映射；程序按文字缓存。
 */
import type { Language, Lexeme, ParenMode, Script, Sentence } from '$lib/core/model'
import {
  isMappingDirective,
  mappingRuleSource,
  escapeRuleText,
  mapRuleWords,
  parseRuleText,
  runRules,
  runRulesOnText,
  type RuleProgram
} from '$lib/engine/sca'
import { packTables, packWord, type PackTables } from './pack'
import { languageParseOptions } from '$lib/engine/phon'
import { canonicalG } from '$lib/ipa/equivalence'
import { glyphValues } from './glyphValues'
import { SourceText } from './sourceTrace'
import { recognizeStressSymbols } from '$lib/core/stressSymbols'
export { glyphValues } from './glyphValues'

/**
 * 编好的转写，按文字对象记：展开的映射、解析好的规则、音节拼合用的表，外加同一段文字转过的结果。
 * 软件里每次改项目（touch、撤销、打开、刷新）都把代数加一；代数没变时直接用，变了先比一遍字形表和设置的指纹，
 * 真变了才重新编。没接到软件里的场合（测试、生成示例的脚本）每次都比指纹。
 */
interface Compiled {
  generation: number
  lang: Language
  sig: string
  program: RuleProgram | null
  commaGlyphs: Set<string>
  symbols: { pattern: RegExp; output: string }[]
  tables: PackTables | null
  readings: Map<string, string> | null
  memo: Map<string, string>
}
const compiled = new WeakMap<Script, Compiled>()
const MEMO_MAX = 20000
let generation = 0
let trusted = false

export function clearScriptCache(): void {
  generation++
}
/** 软件里改项目都会调 clearScriptCache：从此代数没变就不再比指纹 */
export function trustScriptCache(): void {
  trusted = true
}
/** 缓存还能不能直接用：别处按文字记的东西（有没有手写字形）跟着它失效 */
export function scriptCacheValid(stamp: number | undefined): boolean {
  return trusted && stamp === generation
}
export function scriptCacheStamp(): number {
  return generation
}

function fingerprint(lang: Language, script: Script): string {
  const glyphs = script.glyphs.map((g) => `${g.char}\u0001${g.value}`).join('\u0002')
  return [
    script.rules ?? '',
    script.parens ?? '',
    JSON.stringify(script.packing ?? null),
    JSON.stringify(languageParseOptions(lang)),
    // 音节拼合按音位表认元音、辅音
    script.packing?.enabled
      ? JSON.stringify([
          lang.phonemes.map((p) => [p.symbol, p.features]),
          lang.classes.map((c) => [c.name, c.members]),
          lang.phonotactics?.nuclei ?? [],
          script.packing.clusterReadings ||
          script.packing.borrowSyllableVowel ||
          script.packing.preclusterVowels
            ? [
                lang.syllable,
                lang.phonotactics.spelling,
                lang.phonotactics.onsets,
                lang.phonotactics.codas
              ]
            : null
        ])
      : '',
    glyphs
  ].join('\u0003')
}

function compiledFor(lang: Language, script: Script): Compiled {
  const hit = compiled.get(script)
  if (hit && hit.lang === lang && scriptCacheValid(hit.generation)) return hit
  const sig = fingerprint(lang, script)
  if (hit && hit.lang === lang && hit.sig === sig) {
    hit.generation = generation
    return hit
  }
  const text = expandRules(script, lang)
  const entry: Compiled = {
    generation,
    lang,
    sig,
    program: text.trim() ? parseRuleText(text, languageParseOptions(lang)) : null,
    commaGlyphs: new Set(script.glyphs.map((g) => g.char).filter((ch) => /^[,，]$/u.test(ch))),
    symbols: [],
    tables: null,
    readings: null,
    memo: new Map()
  }
  for (const rule of script.packing?.symbolRules ?? []) {
    if (!rule?.pattern || typeof rule.output !== 'string') continue
    try {
      entry.symbols.push({ pattern: new RegExp(rule.pattern, 'gu'), output: rule.output })
    } catch {
      // 规则还没写完整时，其它符号照常转写。
    }
  }
  compiled.set(script, entry)
  return entry
}

/** 规则里会被当成音类的单个大写字母：语言的音类，加上这套文字自己的规则里声明的 */
function classLetters(script: Script, lang?: Language | null): Set<string> {
  const out = new Set<string>()
  for (const c of lang?.classes ?? []) if (/^[A-Z]$/.test(c.name)) out.add(c.name)
  for (const m of (script.rules ?? '').matchAll(/^\s*([A-Z])\s*=/gm)) out.add(m[1])
  return out
}

/**
 * 字形表自动生成的映射行：转写值长的在前，避免短的先吃掉。
 * 转写值和字形都按字面写进规则——`?` `.` `#` 这类符号、跟音类同名的大写字母前面加反斜杠，
 * 不然给问号配了字形之后，`? > 字形` 会把每个词都换成这个字形。
 */
export function autoMappingLines(script: Script, lang?: Language | null): string[] {
  return autoMappingRows(script, lang).map((r) => `${r.from} > ${r.to}`)
}

/** 自动映射的每一行拆成两半：左边是转写（规则写法），右边是字形，显示时右边要用文字自己的字体 */
export function autoMappingRows(
  script: Script,
  lang?: Language | null
): { from: string; to: string }[] {
  const letters = classLetters(script, lang)
  const rows: { value: string; char: string }[] = []
  for (const g of script.glyphs) {
    if (!g.char) continue
    for (const v of glyphValues(g)) rows.push({ value: v, char: g.char })
  }
  rows.sort(
    (a, b) =>
      b.value.length - a.value.length || canonicalG(a.value).localeCompare(canonicalG(b.value))
  )
  const seen = new Set<string>()
  const out: { from: string; to: string }[] = []
  for (const r of rows) {
    const key = canonicalG(r.value)
    if (seen.has(key)) continue
    seen.add(key)
    const to = escapeRuleText(r.char, letters)
    // 替换侧单独一个 2 表示「重叠」，字形本身是 2 时也得写成字面
    out.push({ from: escapeRuleText(r.value, letters), to: to === '2' ? '\\2' : to })
  }
  return out
}

export function expandRules(script: Script, lang?: Language | null): string {
  const auto = autoMappingLines(script, lang).join('\n')
  const lines = mappingRuleSource(script.rules ?? '', '@glyphs').split('\n')
  const at = lines.findIndex((line) => isMappingDirective(line, '@glyphs'))
  lines[at] = auto
  return lines.join('\n')
}

export function scriptProgram(lang: Language, script: Script): RuleProgram | null {
  return compiledFor(lang, script).program
}

/** 把一段转写文本按文字规则逐词转换（空白与标点原样保留） */
/** 方括号里的占位符（短语里的 [名词] 之类）原样留着，不参与转写 */
const PLACEHOLDER = /\[[^\]]*\]/g
function keepPlaceholders(text: string, run: (part: string) => string): string {
  let out = ''
  let last = 0
  for (const m of text.matchAll(PLACEHOLDER)) {
    out += run(text.slice(last, m.index)) + m[0]
    last = (m.index ?? 0) + m[0].length
  }
  return out + run(text.slice(last))
}

/** 成对的括号（半角、全角都算），里面不能再套括号 */
const PAREN = /([（(])([^（）()]*)([）)])/g

/**
 * 按文字的括号设置处理一段文本，再交给 run 转写：
 * keep 把括号里外拆开分别转写、括号原样留着；include 去掉括号，贴着词的内容并进词里
 * （tal(a)n → talan、(s)tal → stal），两边都是空白的算独立一段；omit 连内容一起去掉，
 * 贴着词的直接去掉（tal(a)n → taln），独立的换成空格。
 */
export function applyParens(text: string, mode: ParenMode, run: (part: string) => string): string {
  if (!/[（(]/.test(text)) return run(text)
  const around = (all: string, offset: number): { before: boolean; after: boolean } => ({
    before: /\S/.test(text[offset - 1] ?? ''),
    after: /\S/.test(text[offset + all.length] ?? '')
  })
  if (mode === 'omit') {
    const cut = text.replace(PAREN, (all, _o, _inner: string, _c, offset: number) => {
      const e = around(all, offset)
      return e.before && e.after ? '' : ' '
    })
    return run(cut.replace(/[ \t]{2,}/g, ' ').trim())
  }
  if (mode === 'include') {
    const merged = text.replace(PAREN, (all, _o, inner: string, _c, offset: number) => {
      const e = around(all, offset)
      return (e.before || e.after) && !/\s/.test(inner) ? inner : ` ${inner} `
    })
    return run(merged.replace(/[ \t]{2,}/g, ' ').trim())
  }
  // 空段不转写（括号贴着句首句尾时两边会切出空串）
  const go = (part: string): string => (part ? run(part) : '')
  let out = ''
  let last = 0
  for (const m of text.matchAll(PAREN)) {
    const i = m.index ?? 0
    out += go(text.slice(last, i)) + m[1] + go(m[2]) + m[3]
    last = i + m[0].length
  }
  return out + go(text.slice(last))
}

export function renderScript(lang: Language, script: Script, text: string, manual = false): string {
  if (!text) return ''
  const c = compiledFor(lang, script)
  if (manual && /[,，]/u.test(text)) return renderFresh(c, lang, script, text, true)
  const done = c.memo.get(text)
  if (done !== undefined) return done
  const out = renderFresh(c, lang, script, text)
  if (c.memo.size >= MEMO_MAX) c.memo.clear()
  c.memo.set(text, out)
  return out
}

function renderFresh(
  c: Compiled,
  lang: Language,
  script: Script,
  text: string,
  manual = false
): string {
  const mode = script.parens ?? 'keep'
  // [占位符] 先护住（里面写了括号也不拆开），其余的再按括号设置转写
  if (script.packing?.enabled)
    return keepPlaceholders(text, (part) =>
      mode === 'keep' && c.symbols.length
        ? packText(lang, script, part, manual)
        : applyParens(part, mode, (t) => packText(lang, script, t, manual))
    )
  const p = c.program
  if (!p) return ''
  // 逐词转写（词两头的标点不挡词末规则）；句号在文字转写里是标点，不是隔开字母的点号：留着交给字形表
  return keepPlaceholders(text, (part) =>
    applyParens(part, mode, (t) =>
      !manual && /[,，]/u.test(t)
        ? mapRuleWords(p.stressSymbols ? recognizeStressSymbols(t, p.stressSymbols) : t, (word) =>
            /[,，]/u.test(word)
              ? ordinaryTrace(c, SourceText.original(word), false).text
              : runRules(p, word, { keepDots: true, trace: false }).output
          )
        : runRulesOnText(p, t, { keepDots: true })
    )
  )
}

/** 音节拼合模式：先拼成读音序列，再按字形表换成字形 */
export function packText(lang: Language, script: Script, text: string, manual = false): string {
  const c = compiledFor(lang, script)
  const { byReading, tables } = packingFor(lang, script, c)
  return keepPlaceholders(text, (chunk) =>
    packedChunk(lang, script, c, tables, byReading, chunk, undefined, undefined, manual)
  )
}

function packingFor(
  lang: Language,
  script: Script,
  c: Compiled
): { byReading: Map<string, string>; tables: PackTables } {
  if (!c.readings) {
    c.readings = new Map<string, string>()
    for (const g of script.glyphs) {
      if (!g.char) continue
      for (const v of glyphValues(g)) {
        const k = canonicalG(v.toLowerCase())
        if (!c.readings.has(k)) c.readings.set(k, g.char)
      }
    }
  }
  c.tables ??= packTables(lang, script)
  return { byReading: c.readings, tables: c.tables }
}

/** 一段已辨认的词使用自己的文字写法；位置指原文 UTF-16 偏移。 */
export interface FixedScriptWord {
  start: number
  end: number
  form: string
  output: string
}

interface PackedReplacement {
  start: number
  end: number
  output: string
  word?: boolean
}

function packedChunk(
  lang: Language,
  script: Script,
  c: Compiled,
  tables: PackTables,
  byReading: Map<string, string>,
  text: string,
  trace?: SourceText,
  pieces?: SourceText[],
  manual = false,
  words: readonly FixedScriptWord[] = []
): string {
  if (!c.symbols.length && !words.length)
    return plainPackedChunk(lang, script, c, tables, byReading, text, trace, pieces, manual)

  const ranges: PackedReplacement[] = []
  if (trace) {
    for (const word of words) {
      const start = trace.origins.findIndex((o) => o.sourceRanges[0]?.start === word.start)
      if (start >= 0 && text.startsWith(word.form, start))
        ranges.push({ start, end: start + word.form.length, output: word.output, word: true })
    }
  }
  for (const rule of c.symbols) {
    for (const m of text.matchAll(rule.pattern)) {
      if (m[0]) ranges.push({ start: m.index, end: m.index + m[0].length, output: rule.output })
    }
  }
  // 未映射的成对括号沿用「保留」模式。配置了括号字形的规则排在它们前面。
  if (c.symbols.length && (script.parens ?? 'keep') === 'keep') {
    for (const m of text.matchAll(PAREN)) {
      const close = m.index + m[0].length - 1
      ranges.push({ start: m.index, end: m.index + 1, output: m[1] })
      ranges.push({ start: close, end: close + 1, output: m[3] })
    }
  }
  ranges.sort((a, b) => a.start - b.start)
  let out = ''
  let cursor = 0
  const ordinary = (end: number): void => {
    if (end > cursor)
      out += plainPackedChunk(
        lang,
        script,
        c,
        tables,
        byReading,
        text.slice(cursor, end),
        trace?.slice(cursor, end),
        pieces,
        manual,
        text[end] === '·'
      )
  }
  for (const range of ranges) {
    if (range.start < cursor) continue
    ordinary(range.start)
    out += range.output
    if (trace && pieces && range.output) {
      const origin = trace.slice(range.start, range.end).substitute(range.output)
      pieces.push(
        range.word
          ? SourceText.fixed(range.output, {
              kind: 'word',
              sourceRanges: origin.origins[0].sourceRanges
            })
          : origin
      )
    }
    cursor = range.end
  }
  ordinary(text.length)
  return out
}

function plainPackedChunk(
  lang: Language,
  script: Script,
  c: Compiled,
  tables: PackTables,
  byReading: Map<string, string>,
  text: string,
  trace?: SourceText,
  pieces?: SourceText[],
  manual = false,
  headAtEnd = false
): string {
  let cursor = 0
  const out = text.replace(/[^\s]+/gu, (word, start: number) => {
    if (trace) pieces?.push(trace.slice(cursor, start))
    cursor = start + word.length
    let result = ''
    for (const m of word.matchAll(/[,，]|[^,，·-]+/gu)) {
      const seg = m[0],
        offset = m.index! + start
      if (seg === ',' || seg === '，') {
        const input = trace?.slice(offset, offset + 1) ?? SourceText.original(seg)
        const comma = manual
          ? input.substitute(
              c.program
                ? runRulesOnText(c.program, seg, { keepDots: true })
                : (byReading.get(seg) ?? seg)
            )
          : c.program
            ? ordinaryTrace(c, input)
            : input.substitute(byReading.get(seg) ?? '')
        result += comma.text
        pieces?.push(comma)
      } else {
        const isHead =
          word[m.index! + seg.length] === '·' || (headAtEnd && offset + seg.length === text.length)
        const written = (r: string): string => byReading.get(canonicalG(r)) ?? r
        const normalized = trace
          ?.slice(offset, offset + seg.length)
          .normalized((g) => g.normalize('NFC').toLowerCase())
        const readings = packWord(
          lang,
          script,
          seg,
          isHead,
          tables,
          normalized &&
            ((r, a, b) => {
              pieces?.push(normalized.slice(a, b).substitute(written(r), r))
            })
        )
        result += readings.map(written).join('')
      }
    }
    return result
  })
  if (trace) pieces?.push(trace.slice(cursor))
  return out
}

/**
 * 这套文字按词条的哪一栏转写（文字检视器里的「转写来源」）：
 * 默认单词，也可以是某个词干、屈折形、正字法的发音或检视器模块；那一栏空着就回落到单词。
 */
export function scriptSourceText(script: Script, lexeme: Lexeme): string {
  const from = (script.from ?? '').trim()
  if (!from || from === 'lemma') return lexeme.lemma
  const at = from.indexOf(':')
  const kind = at < 0 ? from : from.slice(0, at)
  const key = at < 0 ? '' : from.slice(at + 1)
  const pick =
    kind === 'stem'
      ? lexeme.stems?.[key]
      : kind === 'form'
        ? lexeme.forms?.[key]?.surface
        : kind === 'pron'
          ? lexeme.pronunciations?.[key]?.ipa
          : kind === 'custom'
            ? lexeme.custom?.[key]
            : ''
  return (pick ?? '').trim() || lexeme.lemma
}

/**
 * 转写来源是检视器模块的文字（意音文字按字号写这类）：手填的写法里也常写字号，
 * 照样过一遍映射——已经是字形的字没有规则对得上，原样留着
 */
export function readsInspectorField(script: Script): boolean {
  return (script.from ?? '').startsWith('custom:')
}

/** 词条的文字写法：手工覆盖优先，其次按「转写来源」那一栏转写 */
export function lexemeScript(
  lang: Language,
  script: Script,
  lexeme: Lexeme,
  surface?: string
): string {
  const o = lexeme.scriptForms?.[script.id]
  if (o && surface === undefined)
    return readsInspectorField(script) ? renderScript(lang, script, o, true) : o
  return renderScript(lang, script, surface ?? scriptSourceText(script, lexeme))
}

/** 例句的文字写法：逐词转换 */
export function sentenceScript(lang: Language, script: Script, s: Sentence): string {
  const o = s.scriptForms?.[script.id]
  return o ? o : renderScript(lang, script, s.text)
}

function ordinaryTrace(c: Compiled, input: SourceText, recognize = true): SourceText {
  const p = c.program
  if (!p) return input.slice(0, 0)
  if (recognize && p.stressSymbols) {
    const marks: { start: number; end: number; out: string }[] = []
    recognizeStressSymbols(input.text, p.stressSymbols, (start, end, out) =>
      marks.push({ start, end, out })
    )
    if (marks.length) input = input.replace(marks)
  }
  let cursor = 0
  const pieces: SourceText[] = []
  mapRuleWords(input.text, (word, start) => {
    pieces.push(input.slice(cursor, start))
    cursor = start + word.length
    let current = input.slice(start, cursor)
    const run = runRules(p, word, {
      keepDots: true,
      trace: false,
      observeEdits(before, edits) {
        current = current.align(before).replace(edits)
      }
    })
    current = current.align(run.output)
    if (/[,，]/u.test(word) && /[,，]/u.test(current.text)) {
      current = current.filter(
        (ch, at) =>
          (ch !== ',' && ch !== '，') || c.commaGlyphs.has(ch) || !!current.origins[at].rewritten
      )
    }
    pieces.push(current)
    return ''
  })
  pieces.push(input.slice(cursor))
  return SourceText.join(pieces)
}

/** Split at exactly the same placeholders and parentheses as the display renderer.
 * For merging/omitting parentheses, assemble the retained original slices before running rules. */
function traceParentheses(
  input: SourceText,
  mode: ParenMode,
  render: (part: SourceText) => SourceText
): SourceText {
  if (!/[（(]/u.test(input.text)) return render(input)
  let cursor = 0
  const parts: SourceText[] = []
  for (const m of input.text.matchAll(PAREN)) {
    const at = m.index!,
      end = at + m[0].length
    const before = input.slice(cursor, at),
      inner = input.slice(at + 1, end - 1)
    if (mode === 'keep')
      parts.push(render(before), input.slice(at, at + 1), render(inner), input.slice(end - 1, end))
    else {
      parts.push(before)
      const left = /\S/u.test(input.text[at - 1] ?? ''),
        right = /\S/u.test(input.text[end] ?? '')
      if (mode === 'omit') {
        if (!(left && right)) parts.push(input.slice(at, end).substitute(' '))
      } else if ((left || right) && !/\s/u.test(inner.text)) parts.push(inner)
      else
        parts.push(
          input.slice(at, at + 1).substitute(' '),
          inner,
          input.slice(end - 1, end).substitute(' ')
        )
    }
    cursor = end
  }
  const tail = input.slice(cursor)
  if (mode === 'keep') return SourceText.join([...parts, render(tail)])
  const joined = SourceText.join([...parts, tail])
  const compact = joined.replace(
    Array.from(joined.text.matchAll(/[ \t]{2,}/gu), (m) => ({
      start: m.index!,
      end: m.index! + m[0].length,
      out: ' '
    }))
  )
  const start = compact.text.length - compact.text.trimStart().length
  return render(compact.slice(start, start + compact.text.trim().length))
}

export function traceScript(
  lang: Language,
  script: Script,
  input: SourceText,
  words: readonly FixedScriptWord[] = []
): SourceText {
  const c = compiledFor(lang, script)
  if (!script.packing?.enabled && !c.program) return input.slice(0, 0)
  const render = (part: SourceText): SourceText => {
    if (!script.packing?.enabled) return ordinaryTrace(c, part)
    const pieces: SourceText[] = []
    const { byReading, tables } = packingFor(lang, script, c)
    packedChunk(lang, script, c, tables, byReading, part.text, part, pieces, false, words)
    return SourceText.join(pieces)
  }
  const run = (part: SourceText): SourceText =>
    (script.parens ?? 'keep') === 'keep' && script.packing?.enabled && c.symbols.length
      ? render(part)
      : traceParentheses(part, script.parens ?? 'keep', render)
  const pieces: SourceText[] = []
  let cursor = 0
  for (const m of input.text.matchAll(PLACEHOLDER)) {
    const at = m.index!,
      end = at + m[0].length
    pieces.push(run(input.slice(cursor, at)), input.slice(at, end))
    cursor = end
  }
  pieces.push(run(input.slice(cursor)))
  return SourceText.join(pieces)
}
