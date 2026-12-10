import { prepareLiteralMapping } from '$lib/core/phonemeSpelling'
import {
  applyReplacements,
  BOUNDARY,
  revertReplacements,
  matchingRegex,
  programForInput,
  sameCaseInsensitive,
  type RuleEdit,
  type ObserveRuleEdits,
  type CompiledContext,
  type ParsedRule,
  type RuleBranch,
  type MappingLine,
  type RuleProgram
} from './parse'
import { annotate, assignStress, plainAnnotated, type Annotated } from './syllables'
import { canonicalG, gMemberIndex } from '$lib/ipa/equivalence'
import { recognizeStressSymbols } from '$lib/core/stressSymbols'

export interface TraceEntry {
  line: number
  /** 所在阶段（最近一个 -* 标记名，没有则为空串） */
  stage: string
  before: string
  after: string
  target: string
  replacement: string
  /** stress：这一步是重音规则（target 是 ˈ 或 ˌ，replacement 是规则原文） */
  kind?: 'rule' | 'stress'
  /** 这一步来自引用的那套音变（`-@`）：line 指的是那边的行号 */
  ref?: string
  /** 同组每一行的 before 都是同一个原输入，after 是整组共同输出。 */
  simultaneous?: { line: number; name: string }
}

/** 去掉重音记号（有重音规则的规则集，输出要当拼写用时） */
export function stripStress(s: string): string {
  return s.replace(/[ˈˌ]/g, '')
}

export interface StageForm {
  name: string
  form: string
}

/** 这个词自己带给重音规则的信息（词库、语素里勾了「对重音影响」时才有） */
export interface WordStress {
  /** 词类的各种叫法（名称、缩写，语素还有类型）；重音规则里 <名词> 这样的条目按它对 */
  pos?: readonly string[]
  /** 特殊重音：第几个音节（负数从后数，0 不重读）；重音规则写了 @ 时整个词按它 */
  stress?: number | null
}

export interface RuleExecutionPoint {
  phase: 'input' | 'enter' | 'leave' | 'representation'
  step?: RuleProgram['steps'][number]
  text: string
  stage: string
  replacements: [string, string][]
  ref?: string
}
export interface RunOptions {
  /** 仅在需要音段来源时启用；内部形式、字体替换、同时组均在实际执行的边界上观察。 */
  observeExecution?: (point: RuleExecutionPoint) => void
  observeEdits?: ObserveRuleEdits
  /** 正字法输入可能含同形字母/标点，不把自定义显示符号作为重音剥离。 */
  recognizeStressSymbols?: boolean
  /** 正字法等明确要求时忽略匹配的大小写；规则文字、输出与实际捕获不改。 */
  caseInsensitive?: boolean
  /** 输入里的点号按字面保留（文字转写时句号是标点）；默认去掉，点号只用来隔开字母 */
  keepDots?: boolean
  /** 输入已经是该阶段的形式：跳过它之前的规则 */
  startAt?: string
  /** 推到该阶段为止 */
  stopAt?: string
  /** 只应用到该文本行号（含）为止的规则 */
  stopAtLine?: number
  trace?: boolean
  /** 多合字母里内部符号在这张表里的，输出时不换回写法（正字法转音标：θ 本来就是音标，不该变回 th） */
  keepUnits?: readonly string[]
  /** 这个词的词类与特殊重音，交给重音规则 */
  word?: WordStress
}

export interface RunResult {
  input: string
  output: string
  stages: StageForm[]
  trace: TraceEntry[]
}

function reverseText(s: string): string {
  return Array.from(s).reverse().join('')
}

/** 替换要用到的：替换文本（`\` 换位、`2` 双写）、目标里第一个音类、拆好的替换 */
type Substitution = Pick<
  ParsedRule,
  'replacement' | 'targetClass' | 'replacementParts' | 'segments'
>

function substitute(
  rule: Substitution,
  match: string,
  named: Record<string, string> | undefined,
  caseInsensitive = false
): string {
  if (rule.segments)
    return rule.segments
      .map((segment) => {
        const captured = named?.[segment.capture] ?? ''
        return substitute(segment, captured, { ...named, tc: captured }, caseInsensitive)
      })
      .join('')
  if (rule.replacement === '\\') return reverseText(match)
  if (rule.replacement === '2') return match + match
  if (rule.replacement === '') return ''
  let pos = 0
  const captured = named?.tc ?? ''
  const alias = rule.targetClass?.alias
  const aliasMatches =
    !!alias &&
    (alias.alias === captured || (caseInsensitive && sameCaseInsensitive(alias.alias, captured)))
  if (rule.targetClass) {
    // 目标里第一个音类是命名组 tc（见 parse.ts 的 expand）
    pos = gMemberIndex(rule.targetClass.members, captured)
    if (pos < 0 && alias?.alias === captured) pos = rule.targetClass.members.indexOf(alias.member)
    if (pos < 0 && caseInsensitive)
      pos = rule.targetClass.members.findIndex((member) =>
        sameCaseInsensitive(canonicalG(member), canonicalG(captured))
      )
    if (pos < 0 && aliasMatches) pos = rule.targetClass.members.indexOf(alias!.member)
    if (pos < 0) pos = 9999
  }
  let out = ''
  for (const part of rule.replacementParts) {
    if (part.kind === 'text') out += part.text
    else if (part.kind === 'ref') out += named?.['n' + part.name] ?? ''
    else if (
      part.ref.members === rule.targetClass?.members ||
      part.ref.members === rule.targetClass?.sourceMembers ||
      (part.ref.sourceMembers &&
        part.ref.sourceMembers === rule.targetClass?.sourceMembers &&
        part.ref.name === rule.targetClass.name)
    )
      out += captured
    else out += (part.ref.outputMembers ?? part.ref.members)[pos] ?? ''
  }
  return out
}

/** Numbered captures can refer to a different position, even in the rule's environment. */
function editForMatch(
  rule: Substitution,
  m: RegExpMatchArray,
  out: string,
  insensitive: boolean
): RuleEdit {
  const start = m.index!,
    end = start + m[0].length
  const edit: RuleEdit = { start, end, out, operation: rule.replacement }
  const locations = m.indices?.groups
  if (!locations || rule.replacement === '2' || rule.replacement === '\\\\') return edit
  if (rule.segments) {
    const pieces: RuleEdit[] = []
    for (const seg of rule.segments) {
      const loc = locations[seg.capture]
      if (!loc) return edit
      const captured = m.groups?.[seg.capture] ?? ''
      pieces.push({
        start: loc[0],
        end: loc[1],
        operation: seg.replacement,
        out: substitute(seg, captured, { ...m.groups, tc: captured }, insensitive)
      })
    }
    edit.pieces = pieces
  } else if (rule.replacementParts.some((part) => part.kind !== 'text')) {
    edit.pieces = rule.replacementParts.map((part) => {
      const loc =
        part.kind === 'ref'
          ? locations['n' + part.name]
          : part.kind === 'class'
            ? locations.tc
            : null
      const output = substitute({ ...rule, replacementParts: [part] }, m[0], m.groups, insensitive)
      return { start: loc?.[0] ?? start, end: loc?.[1] ?? end, out: output }
    })
  }
  return edit
}

const comparisonRegex = new WeakMap<RegExp, RegExp>()
/** 匹配在等价视图中进行，UTF-16位置不变；命中和编号捕获仍从原文取回字形。 */
function matchesOf(
  re: RegExp,
  input: string,
  caseInsensitive = false,
  captureRanges = false
): RegExpExecArray[] {
  const original = matchingRegex(re, caseInsensitive)
  const equivalent = input.includes('ɡ')
  if (!equivalent && !captureRanges) return [...input.matchAll(original)]
  let compiled = comparisonRegex.get(original)
  if (!compiled) {
    compiled = new RegExp(
      original.source,
      original.flags.includes('d') ? original.flags : original.flags + 'd'
    )
    comparisonRegex.set(original, compiled)
  }
  if (!equivalent) return [...input.matchAll(compiled)]
  const view = canonicalG(input)
  return [...view.matchAll(compiled)].map((match) => {
    for (let i = 0; i < match.length; i++) {
      const span = match.indices?.[i]
      if (span) match[i] = input.slice(span[0], span[1])
    }
    if (match.groups)
      for (const key of Object.keys(match.groups)) {
        const span = match.indices?.groups?.[key]
        if (span) match.groups[key] = input.slice(span[0], span[1])
      }
    match.input = input
    return match
  })
}

/** 各个排除环境命中的范围 */
function exclusionRanges(
  excludes: RegExp[],
  input: string,
  caseInsensitive = false
): [number, number][] {
  return excludes.flatMap((re) =>
    matchesOf(re, input, caseInsensitive).map((m): [number, number] => [
      m.index,
      m.index + m[0].length
    ])
  )
}

/** 这个匹配有没有整个落在排除范围里 */
const excluded = (ranges: [number, number][], start: number, end: number): boolean =>
  ranges.some(([s, e]) => start >= s && end <= e)

/**
 * if-else 规则：满足环境的 x1 改成 a，其余位置的 x2 改成 b。两路都按改之前的词判断、一次改完，
 * 满足环境那一路先占位置，另一路跟它重叠的不改。
 */
function applyBranches(
  branches: NonNullable<ParsedRule['branches']>,
  input: string,
  caseInsensitive = false,
  observe?: ObserveRuleEdits
): string {
  const spans: RuleEdit[] = []
  const free = (start: number, end: number): boolean =>
    spans.every((x) =>
      start === end
        ? !(x.start < start && start < x.end)
        : x.start === x.end
          ? !(start < x.start && x.start < end)
          : end <= x.start || start >= x.end
    )
  const take = (
    branch: RuleBranch,
    m: RegExpExecArray | RegExpMatchArray,
    contextIndex?: number
  ): void => {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (!free(start, end)) return
    const out = substitute(branch, m[0], m.groups, caseInsensitive)
    spans.push(
      observe
        ? {
            ...editForMatch(branch, m, out, caseInsensitive),
            contextIndex,
            branch: branch === branches.then ? 'then' : 'otherwise'
          }
        : { start, end, out }
    )
  }
  const inContext = (c: CompiledContext): RegExpMatchArray[] => {
    const ranges = exclusionRanges(c.excludes, input, caseInsensitive)
    return matchesOf(c.main, input, caseInsensitive, !!observe).filter(
      (m) => !excluded(ranges, m.index ?? 0, (m.index ?? 0) + m[0].length)
    )
  }
  for (const c of branches.then.compiled)
    for (const m of inContext(c)) take(branches.then, m, branches.then.compiled.indexOf(c))
  // x2 满足环境的位置：留给上面那一路（改不改看 x1），这里不动
  const inside = new Set<number>()
  for (const c of branches.otherwise.compiled)
    for (const m of inContext(c)) inside.add(m.index ?? 0)
  for (const m of matchesOf(branches.otherwise.anywhere, input, caseInsensitive, !!observe))
    if (m[0].length && !inside.has(m.index ?? 0)) take(branches.otherwise, m)
  if (!spans.length) return input
  spans.sort((a, b) => a.start - b.start || a.end - b.end)
  observe?.(input, spans)
  let out = ''
  let pos = 0
  for (const s of spans) {
    out += input.slice(pos, s.start) + s.out
    pos = s.end
  }
  return out + input.slice(pos)
}

/** 按音节、重音匹配时的一处命中：位置是原词里的，text 去掉了中间的记号 */
interface Hit {
  start: number
  end: number
  text: string
  groups: Record<string, string> | undefined
  originalMatch?: RegExpMatchArray
  /** 命中范围里被跳过的重音记号：[去掉记号后的位置, 记号] */
  marks: [number, string][]
}

const MARKS_RE = new RegExp(`[${BOUNDARY}ˈˌ]`, 'g')

function hitsOf(re: RegExp, ann: Annotated, word: string, caseInsensitive = false): Hit[] {
  const out: Hit[] = []
  let lastEmpty = -1
  for (const m of matchesOf(re, ann.text, caseInsensitive)) {
    const a = m.index ?? 0
    const start = ann.source(a)
    const end = ann.source(a + m[0].length)
    let text = ''
    const marks: [number, string][] = []
    for (const ch of word.slice(start, end)) {
      if (ch === 'ˈ' || ch === 'ˌ') marks.push([text.length, ch])
      else text += ch
    }
    // 空的命中（增生）：同一个音前后隔着记号的几个位置只算一次
    if (start === end) {
      const plain = start - (word.slice(0, start).match(/[ˈˌ]/g)?.length ?? 0)
      if (plain === lastEmpty) continue
      lastEmpty = plain
    }
    const groups = m.groups
      ? Object.fromEntries(
          Object.entries(m.groups).map(([k, v]) => [k, v?.replace(MARKS_RE, '') ?? v])
        )
      : undefined
    out.push({ start, end, text, groups, marks })
  }
  return out
}

/** 被规则换掉的那段里原来有重音记号的，按原来的位置放回去（规则自己写了 ˈ ˌ 的不放） */
function keepMarks(out: string, hit: Hit, explicit: boolean): string {
  if (explicit || !hit.marks.length) return out
  let res = out
  hit.marks.forEach(([at, mark], i) => {
    const pos = Math.min(at, out.length) + i
    res = res.slice(0, pos) + mark + res.slice(pos)
  })
  return res
}

function applyMarked(
  rule: ParsedRule,
  input: string,
  program: RuleProgram,
  caseInsensitive = false,
  observe?: ObserveRuleEdits
): string {
  const annotated = (w: string): Annotated =>
    rule.sigma ? annotate(w, program, caseInsensitive) : plainAnnotated(w)
  if (rule.branches) {
    const b = rule.branches
    const ann = annotated(input)
    const spans: RuleEdit[] = []
    const free = (start: number, end: number): boolean =>
      spans.every((x) =>
        start === end
          ? !(x.start < start && start < x.end)
          : x.start === x.end
            ? !(start < x.start && x.start < end)
            : end <= x.start || start >= x.end
      )
    const take = (branch: RuleBranch, h: Hit, contextIndex?: number): void => {
      if (!free(h.start, h.end)) return
      spans.push({
        start: h.start,
        end: h.end,
        operation: branch.replacement,
        ...(observe && {
          contextIndex,
          branch: branch === b.then ? ('then' as const) : ('otherwise' as const)
        }),
        out: keepMarks(
          substitute(branch, h.text, h.groups, caseInsensitive),
          h,
          rule.explicitStress
        )
      })
    }
    const inContext = (c: CompiledContext): Hit[] => {
      const ranges = c.excludes.flatMap((re) =>
        hitsOf(re, ann, input, caseInsensitive).map((h): [number, number] => [h.start, h.end])
      )
      return hitsOf(c.main, ann, input, caseInsensitive).filter(
        (h) => !excluded(ranges, h.start, h.end)
      )
    }
    for (const c of b.then.compiled)
      for (const h of inContext(c)) take(b.then, h, b.then.compiled.indexOf(c))
    const inside = new Set<number>()
    for (const c of b.otherwise.compiled) for (const h of inContext(c)) inside.add(h.start)
    for (const h of hitsOf(b.otherwise.anywhere, ann, input, caseInsensitive))
      if (h.end > h.start && !inside.has(h.start)) take(b.otherwise, h)
    if (!spans.length) return input
    spans.sort((x, y) => x.start - y.start || x.end - y.end)
    observe?.(input, spans)
    let out = ''
    let pos = 0
    for (const x of spans) {
      out += input.slice(pos, x.start) + x.out
      pos = x.end
    }
    return out + input.slice(pos)
  }
  let current = input
  for (const c of rule.compiled) {
    const ann = annotated(current)
    const ranges = c.excludes.flatMap((re) =>
      hitsOf(re, ann, current, caseInsensitive).map((h): [number, number] => [h.start, h.end])
    )
    let out = ''
    let pos = 0
    const edits: RuleEdit[] | undefined = observe && []
    for (const h of hitsOf(c.main, ann, current, caseInsensitive)) {
      if (h.start < pos || excluded(ranges, h.start, h.end)) continue
      const replacement = keepMarks(
        substitute(rule, h.text, h.groups, caseInsensitive),
        h,
        rule.explicitStress
      )
      edits?.push({
        start: h.start,
        end: h.end,
        out: replacement,
        operation: rule.replacement,
        contextIndex: rule.compiled.indexOf(c)
      })
      out += current.slice(pos, h.start) + replacement
      pos = h.end
    }
    if (edits?.length) observe?.(current, edits)
    current = out + current.slice(pos)
  }
  return current
}

function applyRule(
  rule: ParsedRule,
  input: string,
  program: RuleProgram,
  caseInsensitive = false,
  observe?: ObserveRuleEdits
): string {
  if (!caseInsensitive && rule.literal && !canonicalG(input).includes(canonicalG(rule.literal)))
    return input
  if (rule.marks) return applyMarked(rule, input, program, caseInsensitive, observe)
  if (rule.branches) return applyBranches(rule.branches, input, caseInsensitive, observe)
  let current = input
  for (const [contextIndex, { main, excludes }] of rule.compiled.entries()) {
    const ranges = exclusionRanges(excludes, current, caseInsensitive)
    let out = '',
      cursor = 0
    const edits: RuleEdit[] | undefined = observe && []
    for (const m of matchesOf(main, current, caseInsensitive, !!observe)) {
      const match = m[0],
        offset = m.index!
      if (ranges.length) {
        const end = offset + match.length
        if (ranges.some(([s, e]) => offset >= s && end <= e)) continue
      }
      const replacement = substitute(rule, match, m.groups, caseInsensitive)
      if (edits)
        edits.push({ ...editForMatch(rule, m, replacement, caseInsensitive), contextIndex })
      out += current.slice(cursor, offset) + replacement
      cursor = offset + match.length
    }
    if (edits?.length) observe?.(current, edits)
    current = out + current.slice(cursor)
  }
  return current
}

interface SimultaneousEdit {
  start: number
  end: number
  out: string
  rule: ParsedRule
  order: number
}
const editOverlap = (a: SimultaneousEdit, b: SimultaneousEdit): boolean =>
  a.start === b.start || (a.start < b.end && b.start < a.end)

/** 每条规则只收集原输入上的区间，不在中间结果上再次匹配，也不借用文字占位。 */
function simultaneousEdits(
  rule: ParsedRule,
  input: string,
  program: RuleProgram,
  order: number,
  caseInsensitive = false,
  traceOrigins = false
): SimultaneousEdit[] {
  const ann = rule.marks
    ? rule.sigma
      ? annotate(input, program, caseInsensitive)
      : plainAnnotated(input)
    : null
  const hits = (re: RegExp): Hit[] =>
    ann
      ? hitsOf(re, ann, input, caseInsensitive)
      : matchesOf(re, input, caseInsensitive, traceOrigins).map((m) => ({
          start: m.index!,
          end: m.index! + m[0].length,
          text: m[0],
          groups: m.groups,
          originalMatch: traceOrigins ? m : undefined,
          marks: []
        }))
  const within = (context: CompiledContext): Hit[] => {
    const ranges = context.excludes.flatMap((re) =>
      hits(re).map((h): [number, number] => [h.start, h.end])
    )
    return hits(context.main).filter((h) => !excluded(ranges, h.start, h.end))
  }
  const edits: SimultaneousEdit[] = []
  const take = (branch: Substitution, hit: Hit, contextIndex?: number): void => {
    const out = keepMarks(
      substitute(branch, hit.text, hit.groups, caseInsensitive),
      hit,
      rule.explicitStress
    )
    const change = hit.originalMatch
      ? editForMatch(branch, hit.originalMatch, out, caseInsensitive)
      : { start: hit.start, end: hit.end, out, operation: branch.replacement }
    const direction = rule.branches
      ? branch === rule.branches.then
        ? ('then' as const)
        : ('otherwise' as const)
      : undefined
    const edit = {
      ...change,
      rule,
      order,
      ...(traceOrigins && { contextIndex, branch: direction })
    }
    edits.push(edit)
  }
  if (rule.branches) {
    for (const context of rule.branches.then.compiled)
      for (const hit of within(context))
        take(rule.branches.then, hit, rule.branches.then.compiled.indexOf(context))
    const inside = new Set(rule.branches.otherwise.compiled.flatMap(within).map((hit) => hit.start))
    for (const hit of hits(rule.branches.otherwise.anywhere))
      if (hit.end > hit.start && !inside.has(hit.start)) take(rule.branches.otherwise, hit)
  } else
    for (const context of rule.compiled)
      for (const hit of within(context)) take(rule, hit, rule.compiled.indexOf(context))
  return edits
}

function applySimultaneous(
  rules: ParsedRule[],
  input: string,
  program: RuleProgram,
  options: RunOptions
): { output: string; changed: ParsedRule[] } {
  const candidates = rules
    .flatMap((rule, order) =>
      simultaneousEdits(
        rule,
        input,
        program,
        order,
        options.caseInsensitive,
        !!options.observeEdits
      )
    )
    .sort((a, b) => a.start - b.start || a.order - b.order)
  const chosen: SimultaneousEdit[] = []
  for (const candidate of candidates) {
    const last = chosen[chosen.length - 1]
    if (!last || !editOverlap(last, candidate)) chosen.push(candidate)
  }
  let output = '',
    cursor = 0
  for (const edit of chosen) {
    output += input.slice(cursor, edit.start) + edit.out
    cursor = edit.end
  }
  output += input.slice(cursor)
  if (chosen.length) options.observeEdits?.(input, chosen)
  return {
    output,
    changed: [
      ...new Set(
        chosen
          .filter((edit) => edit.out !== input.slice(edit.start, edit.end))
          .map((edit) => edit.rule)
      )
    ]
  }
}

// 编译结果只读，同一个映射块批量处理词库时复用匹配器。
const mappingFunctions = new WeakMap<MappingLine, ReturnType<typeof prepareLiteralMapping>>()
function applyMapping(step: MappingLine, word: string, observe?: ObserveRuleEdits): string {
  let convert = mappingFunctions.get(step)
  if (!convert) {
    convert = prepareLiteralMapping(step.block.rows, step.block.ignoreCase)
    mappingFunctions.set(step, convert)
  }
  if (!observe) return convert(word)
  const edits: RuleEdit[] = []
  const result = convert(word, (start, end, out) => edits.push({ start, end, out }))
  if (edits.length) observe(word, edits)
  return result
}

/** 对一个词运行整套规则 */
export function runRules(program: RuleProgram, word: string, options: RunOptions = {}): RunResult {
  program = programForInput(program, word)
  const input = word
  if (program.stressSymbols && options.recognizeStressSymbols !== false) {
    const edits: RuleEdit[] | undefined = options.observeExecution ? [] : undefined
    word = recognizeStressSymbols(
      word,
      program.stressSymbols,
      edits ? (start, end, out) => edits.push({ start, end, out }) : undefined
    )
    if (edits?.length) options.observeEdits?.(input, edits)
  }
  const keep = options.keepUnits?.length ? new Set(options.keepUnits) : null
  const replacements = keep
    ? program.replacements.filter(([, to]) => !keep.has(to))
    : program.replacements
  // 开头的字面表先于多合折叠，与默认音位写法的历史行为一致。
  const first = program.steps[0]
  const initialMapping =
    first?.kind === 'mapping' &&
    !options.startAt &&
    (options.stopAtLine === undefined || first.line <= options.stopAtLine)
      ? first
      : undefined
  const point = (
    phase: RuleExecutionPoint['phase'],
    text: string,
    step?: RuleExecutionPoint['step'],
    stage = ''
  ): void => options.observeExecution?.({ phase, text, step, stage, replacements })
  point('input', word)
  if (initialMapping) {
    point('enter', word, initialMapping)
    word = applyMapping(
      initialMapping,
      word,
      options.observeExecution ? options.observeEdits : undefined
    )
  }
  point('representation', word)
  let current = applyReplacements(
    word,
    program.replacements,
    options.keepDots,
    false,
    options.caseInsensitive,
    undefined,
    options.observeEdits
  )
  const stages: StageForm[] = []
  const trace: TraceEntry[] = []
  const visible = (text: string): string =>
    program.atoms ? revertReplacements(text, program.atoms.pairs) : text
  let stage = ''
  let active = !options.startAt
  const visitedGroups = new Set<number>()

  for (const step of program.steps) {
    if (options.stopAtLine != null && step.line > options.stopAtLine) break
    if (step.kind === 'marker') {
      if (!active) {
        if (step.name === options.startAt) {
          active = true
          stage = step.name
          stages.push({ name: step.name, form: revertReplacements(current, replacements) })
          point('leave', current, step, stage)
        }
        continue
      }
      stage = step.name
      stages.push({ name: step.name, form: revertReplacements(current, replacements) })
      point('leave', current, step, stage)
      if (options.stopAt && step.name === options.stopAt) break
      continue
    }
    if (step.kind === 'include') {
      if (!active) continue
      const sub = step.program
      if (!sub) {
        point('leave', current, step, stage)
        continue
      }
      point('representation', current)
      // 引用的那套有自己的音类与多合字母：先换回写法交给它，跑完再按这边的换回去
      const sr = runRules(sub, revertReplacements(current, replacements, options.observeEdits), {
        ...options,
        startAt: step.from ?? undefined,
        stopAt: step.to ?? undefined,
        stopAtLine: undefined,
        trace: options.trace,
        observeExecution: options.observeExecution
          ? (p) =>
              options.observeExecution!({ ...p, ref: p.ref ? step.ref + ' → ' + p.ref : step.ref })
          : undefined
      })
      for (const st of sr.stages) {
        stage = st.name
        stages.push(st)
      }
      if (options.trace !== false) for (const t of sr.trace) trace.push({ ...t, ref: step.ref })
      point('representation', sr.output)
      current = applyReplacements(
        sr.output,
        program.replacements,
        options.keepDots,
        false,
        options.caseInsensitive,
        undefined,
        options.observeEdits
      )
      point('leave', current, step, stage)
      // 外面要停在引用段里的某个阶段：停在这里
      if (options.stopAt && sr.stages.some((x) => x.name === options.stopAt)) break
      continue
    }
    if (!active) continue
    if (step.kind === 'mapping') {
      if (step === initialMapping || !step.block.rows.length) {
        point('leave', current, step, stage)
        continue
      }
      const original = revertReplacements(current, program.replacements)
      const converted = applyMapping(step, original)
      if (original !== converted) {
        if (options.observeExecution) {
          point('representation', current)
          revertReplacements(current, program.replacements, options.observeEdits)
          point('enter', original, step, stage)
          applyMapping(step, original, options.observeEdits)
          point('representation', converted)
        }
        current = applyReplacements(
          converted,
          program.replacements,
          options.keepDots,
          false,
          options.caseInsensitive,
          undefined,
          options.observeExecution ? options.observeEdits : undefined
        )
        if (options.trace !== false)
          trace.push({
            line: step.line,
            stage,
            before: original,
            after: converted,
            target: step.block.directive,
            replacement: converted
          })
      }
      point('leave', current, step, stage)
      continue
    }
    if (step.kind === 'rule' && step.simultaneous) {
      const group = step.simultaneous
      if (visitedGroups.has(group.line)) continue
      visitedGroups.add(group.line)
      if (!group.valid) continue
      const members = program.steps.filter(
        (item): item is ParsedRule => item.kind === 'rule' && item.simultaneous?.line === group.line
      )
      point('enter', current, step, stage)
      const result = applySimultaneous(members, current, program, options)
      if (options.trace !== false)
        for (const member of result.changed)
          trace.push({
            line: member.line,
            stage,
            before: visible(current),
            after: visible(result.output),
            target: member.target,
            replacement: member.replacement,
            simultaneous: { line: group.line, name: group.name }
          })
      current = result.output
      point('leave', current, step, stage)
      continue
    }
    point('enter', current, step, stage)
    const next =
      step.kind === 'stress'
        ? assignStress(step, current, program, options.word, options.caseInsensitive)
        : applyRule(step, current, program, options.caseInsensitive, options.observeEdits)
    if (next !== current) {
      if (options.trace !== false) {
        trace.push(
          step.kind === 'stress'
            ? {
                line: step.line,
                stage,
                before: visible(current),
                after: visible(next),
                target: step.level === 'secondary' ? 'ˌ' : 'ˈ',
                replacement: step.text,
                kind: 'stress'
              }
            : {
                line: step.line,
                stage,
                before: visible(current),
                after: visible(next),
                target: step.target,
                replacement: step.replacement
              }
        )
      }
      current = next
    }
    point('leave', current, step, stage)
  }
  point('representation', current)
  return {
    input,
    output: revertReplacements(current, replacements, options.observeEdits),
    stages,
    trace
  }
}

/** 词两头的标点（逗号、句号、引号……）：单独过规则，不挡住词首、词末（`kam,` 里的逗号） */
const EDGE_PUNCT =
  /^([.,;:!?…“”"«»‹›—–「」『』，。！？；：、]*)(.*?)([.,;:!?…“”"«»‹›—–「」『』，。！？；：、]*)$/su

/** 规则和正字法共用词界切分；转换函数不接收空串，空白与标点规则保持一致。 */
export function mapRuleWords(
  text: string,
  convert: (word: string, start: number) => string
): string {
  const conv = (word: string, start: number): string => (word ? convert(word, start) : '')
  return text.replace(/\S+/gu, (word, start: number) => {
    const m = EDGE_PUNCT.exec(word)
    if (!m || (!m[1] && !m[3]) || !m[2]) return conv(word, start)
    return (
      conv(m[1], start) +
      conv(m[2], start + m[1].length) +
      conv(m[3], start + m[1].length + m[2].length)
    )
  })
}

/**
 * 一段可能有好几个词的文字：按空白切开，每个词单独跑一遍规则——`#` 是每个词自己的词首、词尾
 * （`A B` 里 A 的末尾也是词尾），空白原样留着；词两头的标点单独跑。只要输出文字时用它。
 */
export function runRulesOnText(
  program: RuleProgram,
  text: string,
  options: RunOptions = {}
): string {
  if (program.stressSymbols && options.recognizeStressSymbols !== false)
    text = recognizeStressSymbols(text, program.stressSymbols)
  const conv = (x: string): string =>
    x ? runRules(program, x, { ...options, trace: false }).output : ''
  return mapRuleWords(text, conv)
}

/** 只应用一条规则（预览用）。输入输出都是书写形式（经多合字母替换与还原）。 */
export function runSingleRule(
  program: RuleProgram,
  rule: ParsedRule,
  word: string,
  options: RunOptions = {}
): string {
  const safe = programForInput(program, word)
  if (safe !== program) {
    const current = safe.steps.find(
      (step): step is ParsedRule => step.kind === 'rule' && step.line === rule.line
    )
    return current ? runSingleRule(safe, current, word, options) : word
  }
  if (program.stressSymbols && options.recognizeStressSymbols !== false)
    word = recognizeStressSymbols(word, program.stressSymbols)
  const inner = applyReplacements(
    word,
    program.replacements,
    options.keepDots,
    false,
    options.caseInsensitive
  )
  const replacements = options.keepUnits?.length
    ? program.replacements.filter(([, to]) => !options.keepUnits!.includes(to))
    : program.replacements
  const after = rule.simultaneous
    ? rule.simultaneous.valid
      ? applySimultaneous(
          program.steps.filter(
            (step): step is ParsedRule =>
              step.kind === 'rule' && step.simultaneous?.line === rule.simultaneous!.line
          ),
          inner,
          program,
          options
        ).output
      : inner
    : applyRule(rule, inner, program, options.caseInsensitive)
  return revertReplacements(after, replacements)
}

/** 只有本条规则确实改动、且外显结果不同才算命中；预处理变化不冒充规则效果。 */
export function changedRuleResult(
  program: RuleProgram,
  rule: ParsedRule,
  word: string,
  options: RunOptions = {}
): string | null {
  const safe = programForInput(program, word)
  if (safe !== program) {
    const current = safe.steps.find(
      (step): step is ParsedRule => step.kind === 'rule' && step.line === rule.line
    )
    return current ? changedRuleResult(safe, current, word, options) : null
  }
  if (program.stressSymbols && options.recognizeStressSymbols !== false)
    word = recognizeStressSymbols(word, program.stressSymbols)
  const inner = applyReplacements(
    word,
    program.replacements,
    options.keepDots,
    false,
    options.caseInsensitive
  )
  const groupResult = rule.simultaneous?.valid
    ? applySimultaneous(
        program.steps.filter(
          (step): step is ParsedRule =>
            step.kind === 'rule' && step.simultaneous?.line === rule.simultaneous!.line
        ),
        inner,
        program,
        options
      )
    : null
  if (
    rule.simultaneous &&
    (!groupResult || !groupResult.changed.some((member) => member.line === rule.line))
  )
    return null
  const after = groupResult?.output ?? applyRule(rule, inner, program, options.caseInsensitive)
  if (after === inner) return null
  const replacements = options.keepUnits?.length
    ? program.replacements.filter(([, to]) => !options.keepUnits!.includes(to))
    : program.replacements
  const result = revertReplacements(after, replacements)
  return result === word ? null : result
}

/** 规则序号（第 1 条起，不计标记与注释）：文本行号 → 序号 */
export function ruleOrdinals(program: RuleProgram): Map<number, number> {
  const m = new Map<number, number>()
  let n = 0
  for (const s of program.steps) if (s.kind === 'rule') m.set(s.line, ++n)
  return m
}

/** 批量运行；每个词独立 */
export function runRulesBatch(
  program: RuleProgram,
  words: string[],
  options: RunOptions = {}
): RunResult[] {
  return words.map((w) => runRules(program, w, options))
}
