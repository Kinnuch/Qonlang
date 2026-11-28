import type { Language, Lexeme, Project } from './model'
import type {
  ToneArrow,
  ToneCondition,
  ToneConstraint,
  ToneContour,
  ToneRepeat,
  ToneSystem,
  WordToneAssignment
} from './toneModel'
import { pitchContour, pitchUnits } from './pitchAccent'
import { newId } from './factory'
import { writtenWordTones } from './writtenWordTones'

export interface ToneTrace {
  phase:
    'pattern' | 'written' | 'morpheme' | 'unit' | 'default' | 'variant' | 'sandhi' | 'constraint'
  name?: string
  id?: string
  units: number[]
  before: ToneContour[]
  after: ToneContour[]
}
export interface ToneDiagnostic {
  code:
    | 'pattern-missing'
    | 'tone-missing'
    | 'morpheme-missing'
    | 'range'
    | 'constraint-unsatisfied'
    | 'limit'
  id?: string
  name?: string
}
export interface ToneRealization {
  source: 'pitch' | 'flow'
  label: string
  unit: 'syllable' | 'mora'
  units: string[]
  underlying: ToneContour[]
  surface: ToneContour[]
  following?: ToneContour
  toneIds: (string | null | undefined)[]
  arrow: ToneArrow
  trace: ToneTrace[]
  diagnostics: ToneDiagnostic[]
  nucleus?: number | null
}
const copy = (rows: ToneContour[]): ToneContour[] => rows.map((r) => [...r])
export const toneContourLevels = (raw: readonly (number | null)[] | undefined): ToneContour =>
  raw?.length
    ? raw
        .slice(0, 16)
        .map((n) => (n === null ? null : Math.max(1, Math.min(5, Math.round(Number(n) || 1)))))
    : [null]
export function parseToneLevels(text: string): ToneContour {
  const out: ToneContour = []
  const ipaLevels: Record<string, number> = {
    '˩': 1,
    '˨': 2,
    '˧': 3,
    '˦': 4,
    '˥': 5,
    '\u030f': 1,
    '\u0300': 2,
    '\u0304': 3,
    '\u0301': 4,
    '\u030b': 5
  }
  for (const c of text.toUpperCase())
    if (c === 'H') out.push(5)
    else if (c === 'L') out.push(1)
    else if (c === 'M') out.push(3)
    else if (/[1-5]/.test(c)) out.push(+c)
    else if (ipaLevels[c]) out.push(ipaLevels[c])
    else if (c === '\u030c') out.push(1, 5)
    else if (c === '\u0302') out.push(5, 1)
    else if (c === '∅' || c === '0') out.push(null)
  return toneContourLevels(out)
}
export function displayToneContour(row: readonly (number | null)[]): ToneContour {
  return row.filter((n, i) => !i || n !== row[i - 1])
}
export function toneTier(rows: readonly ToneContour[], numeric = false): string {
  return rows
    .map((row) =>
      displayToneContour(row)
        .map((n) =>
          n === null
            ? '∅'
            : numeric
              ? String(n)
              : n === 5
                ? 'H'
                : n === 1
                  ? 'L'
                  : n === 3
                    ? 'M'
                    : String(n)
        )
        .join('')
    )
    .join(' ')
}
/** 只作显示插入，原 IPA 的重音、界符、附标和字节顺序都保留；无法精确对齐时不猜。 */
export function toneMarkedIPA(ipa: string, result: ToneRealization): string {
  const inserts: { at: number; end: number; text: string }[] = []
  let cursor = 0,
    pending: ToneContour = []
  for (let i = 0; i < result.units.length; i++) {
    const unit = result.units[i],
      at = ipa.indexOf(unit, cursor)
    if (at < 0) return ipa
    const end = at + unit.length,
      existing = /^[˩˨˧˦˥]+/u.exec(ipa.slice(end))?.[0] ?? ''
    cursor = end + existing.length
    pending.push(...result.surface[i])
    const next = result.units[i + 1],
      attachNext = !!next && /^[ːˑ\p{M}]/u.test(next)
    const text = attachNext
      ? ''
      : displayToneContour(pending)
          .map((n) => (n === null ? '' : '˩˨˧˦˥'[n - 1]))
          .join('')
    inserts.push({ at: end, end: cursor, text })
    if (!attachNext) pending = []
  }
  let out = ipa
  for (const insert of inserts.reverse())
    out = out.slice(0, insert.at) + insert.text + out.slice(insert.end)
  return out
}
export function createToneSystem(lang: Language): ToneSystem {
  const old = lang.prosody.tones.map((t) => ({
    id: t.id,
    name: t.name || t.digits || t.letter,
    levels: parseToneLevels(t.digits || t.letter)
  }))
  return {
    enabled: true,
    unit: 'syllable',
    phonemes: old.length
      ? old
      : [
          { id: newId(), name: 'L', levels: [1] },
          { id: newId(), name: 'H', levels: [5] }
        ],
    patterns: [],
    defaultPatternId: null,
    defaultToneId: null,
    defaultLevel: null,
    rules: [],
    constraints: [],
    arrow: { mode: 'auto' }
  }
}
const sequenceAt = (
  seq: readonly (string | null)[],
  index: number,
  repeat: ToneRepeat
): string | null | undefined =>
  index < seq.length
    ? seq[index]
    : !seq.length || repeat === 'none'
      ? undefined
      : repeat === 'last'
        ? seq[seq.length - 1]
        : seq[index % seq.length]
interface State {
  id: string | null | undefined
  levels: ToneContour
}
interface ResolvedContext {
  before?: string
  after?: string
  beforeLevels?: ToneContour
  afterLevels?: ToneContour
}
function toneMatches(
  match: string | undefined,
  state: State | undefined,
  boundary: boolean
): boolean {
  if (!match) return true
  if (match === '@boundary') return boundary
  if (boundary) return false
  if (match === '@none') return !state?.levels.some((n) => n !== null)
  if (match === '@toned') return !!state?.levels.some((n) => n !== null)
  if (match === '@H') return !!state?.levels.includes(5)
  if (match === '@L') return !!state?.levels.includes(1)
  return state?.id === match
}
function condition(
  when: ToneCondition,
  index: number,
  states: State[],
  context?: ResolvedContext
): boolean {
  const n = states.length
  if (when.at !== undefined && index !== (when.at > 0 ? when.at - 1 : n + when.at)) return false
  if ((when.minUnits && n < when.minUnits) || (when.maxUnits && n > when.maxUnits)) return false
  if (
    (when.position === 'initial' && index !== 0) ||
    (when.position === 'final' && index !== n - 1) ||
    (when.position === 'medial' && (index === 0 || index === n - 1))
  )
    return false
  const before = index
    ? states[index - 1]
    : context?.before
      ? { id: context.before, levels: context.beforeLevels ?? [null] }
      : undefined
  const after =
    index < n - 1
      ? states[index + 1]
      : context?.after
        ? { id: context.after, levels: context.afterLevels ?? [null] }
        : undefined
  return (
    toneMatches(when.before, before, index === 0 && !context?.before) &&
    toneMatches(when.after, after, index === n - 1 && !context?.after)
  )
}
const high = (s: State): boolean => s.levels.includes(5)
function constraintHolds(c: ToneConstraint, s: State[]): boolean {
  const count = Math.max(1, Math.trunc(c.count ?? 1))
  if (c.kind === 'initial-low') return s[0]?.levels.every((v) => v === 1) ?? true
  if (c.kind === 'max-high') return s.filter(high).length <= count
  if (c.kind === 'require-high') return s.some(high)
  if (c.kind === 'join-highs') {
    const flat = s.flatMap((row) => row.levels),
      first = flat.indexOf(5),
      last = flat.lastIndexOf(5)
    return first < 0 || flat.slice(first, last + 1).every((v) => v === 5)
  }
  let run = 0
  for (const row of s) {
    run = row.levels.every((v) => v === 5) ? run + 1 : 0
    if (run >= count) return true
  }
  return false
}

/** 一次调用一次局部索引；从不写项目或长期缓存可变项目。规则按列表顺序，后执行的表层限制优先。 */
export function resolveToneFlow(
  project: Project | undefined,
  lang: Language,
  ipa: string,
  word?: Lexeme,
  context?: { before?: string; after?: string },
  options: { trace?: boolean } = {}
): ToneRealization | null {
  const system = lang.prosody.toneSystem
  if (
    !system?.enabled ||
    !['pitch', 'tone'].includes(lang.prosody.type) ||
    word?.wordTone?.disabled
  )
    return null
  const allUnits = pitchUnits(lang, ipa, system.unit, project),
    units = allUnits.slice(0, 512)
  if (!units.length) return null
  const defs = new Map(system.phonemes.map((t) => [t.id, t])),
    bindings = word?.wordTone?.morphemes ?? []
  const morphemes = new Map(
    bindings.length
      ? (project?.morphemes.filter((m) => m.languageId === lang.id).map((m) => [m.id, m]) ?? [])
      : []
  )
  const resolvedContext: ResolvedContext = {
    ...context,
    beforeLevels: context?.before ? toneContourLevels(defs.get(context.before)?.levels) : undefined,
    afterLevels: context?.after ? toneContourLevels(defs.get(context.after)?.levels) : undefined
  }
  const states: State[] = units.map(() => ({ id: undefined, levels: [null] })),
    trace: ToneTrace[] = [],
    diagnostics: ToneDiagnostic[] = []
  const tracing = options.trace !== false,
    snapshotBefore = (): ToneContour[] => (tracing ? copy(states.map((s) => s.levels)) : [])
  const warn = (code: ToneDiagnostic['code'], id?: string, name?: string): void => {
    if (!diagnostics.some((d) => d.code === code && d.id === id))
      diagnostics.push({ code, id, name })
  }
  if (
    allUnits.length > units.length ||
    system.rules.length > 128 ||
    system.constraints.length > 128
  )
    warn('limit')
  const set = (index: number, id: string | null): void => {
    const def = id ? defs.get(id) : undefined
    if (id && !def) warn('tone-missing', id)
    states[index] = { id, levels: def ? toneContourLevels(def.levels) : [null] }
  }
  const record = (
    phase: ToneTrace['phase'],
    before: ToneContour[],
    name?: string,
    id?: string
  ): void => {
    if (!tracing) return
    const after = states.map((s) => [...s.levels]),
      changed = after.flatMap((r, i) =>
        JSON.stringify(r) !== JSON.stringify(before[i]) ? [i + 1] : []
      )
    trace.push({ phase, name, id, units: changed, before, after })
  }
  const assign = (
    seq: readonly (string | null)[],
    start: number,
    count: number,
    repeat: ToneRepeat
  ): void => {
    if (!Number.isFinite(start) || !Number.isFinite(count)) return
    const from = Math.max(0, Math.min(states.length, start)),
      end = Math.max(from, Math.min(states.length, start + count))
    for (let at = from; at < end; at++) {
      const id = sequenceAt(seq, at - start, repeat)
      if (id !== undefined) set(at, id)
    }
  }
  const chosen: WordToneAssignment | undefined = word?.wordTone
  const patternId = chosen?.patternId === undefined ? system.defaultPatternId : chosen.patternId
  const pattern = system.patterns.find((p) => p.id === patternId)
  if (patternId && !pattern) warn('pattern-missing', patternId)
  let before = snapshotBefore()
  if (pattern) assign(pattern.tones, 0, states.length, pattern.repeat)
  record('pattern', before, pattern?.name, pattern?.id)
  if (system.readWrittenTones) {
    before = snapshotBefore()
    writtenWordTones(lang, ipa, word, system, units).forEach((id, i) => {
      if (id !== undefined && i < states.length) set(i, id)
    })
    record('written', before)
  }
  for (const binding of bindings) {
    before = snapshotBefore()
    const m = morphemes.get(binding.morphemeId)
    if (!m) warn('morpheme-missing', binding.morphemeId)
    else if (m.tone)
      assign(
        m.tone.tones,
        Math.trunc(binding.start) - 1,
        Math.max(0, Math.trunc(binding.count)),
        m.tone.repeat
      )
    if (binding.start < 1 || binding.start + binding.count - 1 > units.length)
      warn('range', binding.id)
    record('morpheme', before, m?.form, binding.id)
  }
  before = snapshotBefore()
  for (const [key, id] of Object.entries(chosen?.units ?? {})) {
    const at = Number(key) - 1
    if (Number.isInteger(at) && at >= 0 && at < states.length) set(at, id)
    else warn('range', key)
  }
  record('unit', before)
  before = snapshotBefore()
  for (let i = 0; i < states.length; i++)
    if (states[i].id === undefined) {
      if (system.defaultToneId) set(i, system.defaultToneId)
      else states[i] = { id: null, levels: toneContourLevels([system.defaultLevel ?? null]) }
    }
  record('default', before)
  const underlying = copy(states.map((s) => s.levels)),
    snapshot = states.map((s) => ({ id: s.id, levels: [...s.levels] }))
  for (let i = 0; i < states.length; i++) {
    const def = states[i].id ? defs.get(states[i].id!) : undefined
    const variant = def?.variants
      ?.slice(0, 64)
      .find((v) => condition(v.when, i, snapshot, resolvedContext))
    if (variant) {
      before = snapshotBefore()
      states[i].levels = toneContourLevels(variant.levels)
      record('variant', before, variant.name, variant.id)
    }
  }
  for (const rule of system.rules.slice(0, 128)) {
    if (!rule.enabled) continue
    before = snapshotBefore()
    const source =
      rule.simultaneous === false
        ? states
        : states.map((s) => ({ id: s.id, levels: [...s.levels] }))
    for (let i = 0; i < states.length; i++)
      if (
        toneMatches(rule.target, source[i], false) &&
        condition(rule.when, i, source, resolvedContext)
      ) {
        if (rule.outputToneId !== undefined) set(i, rule.outputToneId)
        else states[i].levels = toneContourLevels(rule.levels)
      }
    record('sandhi', before, rule.name, rule.id)
  }
  const explicitNucleus = chosen?.nucleus === undefined ? pattern?.nucleus : chosen.nucleus
  const firstHigh = states.findIndex(high)
  const nucleus =
    explicitNucleus === undefined ? (firstHigh < 0 ? null : firstHigh + 1) : explicitNucleus
  const active = system.constraints.slice(0, 128).filter((c) => {
    if (
      !c.enabled ||
      (c.minUnits && units.length < c.minUnits) ||
      (c.maxUnits && units.length > c.maxUnits)
    )
      return false
    if (c.trigger === 'nucleus-initial') return nucleus === 1
    if (c.trigger === 'nucleus-noninitial') return nucleus !== null && nucleus > 1
    if (c.trigger === 'has-nucleus') return nucleus !== null
    if (c.trigger === 'no-nucleus') return nucleus === null
    return true
  })
  for (const c of active) {
    before = snapshotBefore()
    const count = Math.max(1, Math.trunc(c.count ?? 1))
    if (c.kind === 'initial-low') states[0].levels = states[0].levels.map(() => 1)
    else if (c.kind === 'max-high') {
      const hits = states.flatMap((s, i) => (high(s) ? [i] : [])),
        keep = new Set(c.side === 'first' ? hits.slice(0, count) : hits.slice(-count))
      states.forEach((s, i) => {
        if (!keep.has(i)) s.levels = s.levels.map((n) => (n === 5 ? 1 : n))
      })
    } else if (c.kind === 'require-high' && !states.some(high))
      states[c.side === 'first' ? 0 : states.length - 1].levels = [5]
    else if (c.kind === 'join-highs') {
      const points = states.flatMap((s, unit) =>
          s.levels.map((level, index) => ({ unit, index, level }))
        ),
        first = points.findIndex((p) => p.level === 5),
        last = points.findLastIndex((p) => p.level === 5)
      if (first >= 0 && last > first)
        for (let i = first; i <= last; i++) states[points[i].unit].levels[points[i].index] = 5
    } else if (c.kind === 'high-run' && !constraintHolds(c, states)) {
      const n = Math.min(states.length, count),
        start = c.side === 'first' ? 0 : states.length - n
      for (let i = start; i < start + n; i++) states[i].levels = [5]
    }
    record('constraint', before, c.name, c.id)
  }
  for (const c of active)
    if (!constraintHolds(c, states)) warn('constraint-unsatisfied', c.id, c.name)
  return {
    source: 'flow',
    label: pattern?.name ?? '',
    unit: system.unit,
    units,
    underlying,
    surface: copy(states.map((s) => s.levels)),
    toneIds: states.map((s) => s.id),
    arrow: pattern?.arrow ?? system.arrow ?? { mode: 'auto' },
    nucleus,
    trace,
    diagnostics
  }
}

/** 旧模式只适配显示，不写回旧工程；未启用新流程时保持旧的默认/逐词选择。 */
export function resolveWordTone(
  project: Project | undefined,
  lang: Language,
  ipa: string,
  word?: Lexeme,
  choice = word?.pitchAccent
): ToneRealization | null {
  if (lang.prosody.toneSystem?.enabled)
    return resolveToneFlow(project, lang, ipa, word, undefined, { trace: false })
  const c = pitchContour(lang, ipa, choice, project)
  if (!c) return null
  const contours =
    c.pattern.kind === 'custom' && c.pattern.contours?.length
      ? c.units.map((_, i) =>
          toneContourLevels(c.pattern.contours![Math.min(i, c.pattern.contours!.length - 1)])
        )
      : c.levels.map((v) => [v === 'H' ? 5 : 1])
  return {
    source: 'pitch',
    label: c.pattern.name,
    unit: c.pattern.unit,
    units: c.units,
    underlying: copy(contours),
    surface: contours,
    following: [c.after === 'H' ? 5 : 1],
    toneIds: c.units.map(() => null),
    arrow: c.pattern.arrow ?? { mode: 'auto' },
    trace: [],
    diagnostics: []
  }
}
