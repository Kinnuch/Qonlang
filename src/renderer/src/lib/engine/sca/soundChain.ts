import { canonicalG } from '$lib/ipa/equivalence'
import { runRules, type RuleExecutionPoint, type WordStress } from './apply'
import { revertReplacements, type Context, type RuleEdit, type RuleProgram } from './parse'

export interface SoundChainSample {
  id: string
  word: string
  label?: string
  stress?: WordStress
}
export interface SoundChainStage {
  id: string
  name: string
  kind: 'input' | 'marker' | 'rule' | 'output'
  line?: number
}
export interface ChainRule {
  line: number
  stage: string
  raw: string
  comment?: string
  ref?: string
  context?: string
  branch?: 'then' | 'otherwise'
}
export interface ChainEvidence {
  sampleId: string
  word: string
  label?: string
  fromForm: string
  toForm: string
  rules: ChainRule[]
  retainedRules?: ChainRule[]
  fromOccurrences: string[]
  toOccurrences: string[]
}
export interface SoundChainNode {
  id: string
  stageId: string
  sound: string | null
  count: number
}
export interface SoundChainEdge {
  id: string
  source: string
  target: string
  fromStageId: string
  toStageId: string
  from: string | null
  to: string | null
  count: number
  evidence: ChainEvidence[]
}
export interface SoundChainGraph {
  stages: SoundChainStage[]
  nodes: SoundChainNode[]
  edges: SoundChainEdge[]
}

type Step = RuleProgram['steps'][number]
interface Sound {
  text: string
  vertex: number
}
interface Snapshot {
  form: string
  sounds: Sound[]
  boundary: number
}
interface Vertex {
  parents: number[]
  rule?: ChainRule
  dead?: boolean
  unmatched?: boolean
}
interface WordTrace {
  sample: SoundChainSample
  vertices: Vertex[]
  stages: Map<string, Snapshot>
  serial: number
}
export interface SoundChainTrace {
  stages: SoundChainStage[]
  defaultStageIds: string[]
  words: WordTrace[]
  skippedSamples: number
}

function stepBoundary(step: Step): SoundChainStage {
  if (step.kind === 'marker')
    return { id: 'marker:' + step.line, name: step.name, kind: 'marker', line: step.line }
  const group = step.kind === 'rule' ? step.simultaneous : undefined
  const line = group ? group.endLine : step.line
  return { id: 'rule:' + line, name: group?.name || step.raw, kind: 'rule', line }
}
function listStages(program: RuleProgram): SoundChainStage[] {
  const stages: SoundChainStage[] = [{ id: 'input', name: '', kind: 'input' }]
  const seen = new Set<string>()
  for (const step of program.steps) {
    if (step.kind === 'rule' && step.simultaneous && !step.simultaneous.valid) continue
    const stage = stepBoundary(step)
    if (!seen.has(stage.id)) {
      seen.add(stage.id)
      stages.push(stage)
    }
  }
  stages.push({ id: 'output', name: '', kind: 'output' })
  return stages
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const nonSound = /^[\s.ˈˌ]+$/u
const modifier = /^[ʰʱʲʷˠˤ˞ːˑ]$/u
interface SoundUnit {
  start: number
  end: number
  text: string
}
function tokenizer(program: RuleProgram, extra: readonly string[]): (value: string) => SoundUnit[] {
  const byFirst = new Map<string, string[]>()
  const words = new Set([...extra, ...program.replacements.flat()])
  // @-names are morpheme references. Their members can be complete stems or words.
  for (const [name, members] of program.classes)
    if (!name.startsWith('@')) for (const member of members) words.add(member)
  for (const word of words) {
    if (!word || word.length < 2 || /\s/u.test(word)) continue
    const key = word[0],
      options = byFirst.get(key) ?? []
    options.push(word)
    byFirst.set(key, options)
  }
  for (const options of byFirst.values()) options.sort((a, b) => b.length - a.length)
  return (value) => {
    const out: SoundUnit[] = []
    if (!value) return out
    const graphemes = segmenter.segment(value)
    for (let start = 0; start < value.length;) {
      const explicit = byFirst.get(value[start])?.find((s) => value.startsWith(s, start))
      let end = start + (explicit?.length ?? graphemes.containing(start)!.segment.length)
      // 组合音符、连音弧和送气/长音等附着在基音上，即使没有单独登记音位。
      const last = graphemes.containing(end - 1)!
      end = Math.max(end, last.index + last.segment.length)
      while (
        end < value.length &&
        !nonSound.test(value.slice(start, end)) &&
        (/[͜͡]$/u.test(value.slice(start, end)) ||
          modifier.test(String.fromCodePoint(value.codePointAt(end)!)))
      ) {
        const part = graphemes.containing(end)!
        end = part.index + part.segment.length
      }
      out.push({ start, end, text: value.slice(start, end) })
      start = end
    }
    return out
  }
}
const unique = (cells: readonly number[]): number[] => [...new Set(cells)]
function formatContext(ctx: Context): string {
  return ctx.left || ctx.right ? ctx.left + '_' + ctx.right : ''
}
function ruleInfo(
  point: RuleExecutionPoint | undefined,
  edit: Pick<RuleEdit, 'rule' | 'contextIndex' | 'branch'>
): ChainRule | undefined {
  const step = edit.rule ?? point?.step
  if (!point || !step || step.kind === 'marker' || step.kind === 'include') return
  const info: ChainRule = { line: step.line, stage: point.stage, raw: step.raw }
  if (step.comment) info.comment = step.comment
  if (point.ref) info.ref = point.ref
  if (step.kind === 'rule') {
    const options =
      edit.contextIndex === undefined
        ? step.contexts
        : step.contexts.slice(edit.contextIndex, edit.contextIndex + 1)
    const env = options.map(formatContext).filter(Boolean).join(', ')
    const except = step.exceptions.map(formatContext).filter(Boolean).join(', ')
    if (env || except) info.context = env + (except ? ' - ' + except : '')
    if (edit.branch) info.branch = edit.branch
  }
  return info
}
class TraceLimit extends Error {}
class WordTracker {
  readonly vertices: Vertex[] = []
  readonly stages = new Map<string, Snapshot>()
  private text: string
  private cells: number[] = []
  private point?: RuleExecutionPoint
  private unmatched?: { rule: ChainRule; vertices: Set<number> }
  private last?: {
    text: string
    cells: number[]
    replacements: [string, string][]
    snapshot: Snapshot
  }
  private static readonly noReplacements: [string, string][] = []
  constructor(
    word: string,
    private split: (s: string) => SoundUnit[]
  ) {
    if (word.length > 65536) throw new TraceLimit()
    this.text = word
    for (const { text } of split(word)) {
      const v = this.vertex([])
      for (let i = 0; i < text.length; i++) this.cells.push(v)
    }
  }
  private vertex(parents: number[], rule?: ChainRule, dead?: boolean, unmatched?: boolean): number {
    if (this.vertices.length >= 150000) throw new TraceLimit()
    this.vertices.push({ parents, rule, dead, unmatched })
    return this.vertices.length - 1
  }
  // 重音分配只移动附加记号；遇到没有观察到的实质替换时放弃该词证据，不靠相似拼写补线。
  private sync(value: string): void {
    if (this.text === value) return
    const old = this.text,
      newCells: number[] = []
    let at = 0
    for (let i = 0; i < value.length; i++) {
      const ch = value[i]
      if (/[ˈˌ.]/u.test(ch)) {
        if (old[at] === ch) newCells.push(this.cells[at++])
        else newCells.push(this.vertex([]))
        continue
      }
      while (at < old.length && /[ˈˌ.]/u.test(old[at])) at++
      if (old[at] !== ch) throw new TraceLimit('unobserved segment change')
      newCells.push(this.cells[at++])
    }
    if (at < old.length && !/^[ˈˌ.]*$/u.test(old.slice(at))) throw new TraceLimit()
    this.text = value
    this.cells = newCells
  }
  private output(edit: RuleEdit, rule: ChainRule | undefined, retained: Set<number>): number[] {
    if (edit.pieces && edit.pieces.map((p) => p.out).join('') === edit.out)
      return edit.pieces.flatMap((piece) => this.output(piece, rule, retained))
    if (!edit.out) return []
    const source = this.text.slice(edit.start, edit.end)
    const old = this.cells.slice(edit.start, edit.end)
    const parents = unique(old)
    for (const parent of parents) retained.add(parent)
    let copied: number[] | undefined
    if (edit.out === source) copied = old
    else if (edit.operation === '2' && edit.out === source + source) copied = [...old, ...old]
    else if (edit.operation === '\\' && edit.out === Array.from(source).reverse().join('')) {
      const pieces: number[][] = []
      let i = 0
      for (const ch of source) {
        pieces.push(old.slice(i, i + ch.length))
        i += ch.length
      }
      copied = pieces.reverse().flat()
    }
    if (copied) {
      if (!rule) return copied
      const changed = new Map<number, number>()
      return copied.map((v) => {
        if (!changed.has(v)) changed.set(v, this.vertex([v], rule))
        return changed.get(v)!
      })
    }
    return Array<number>(edit.out.length).fill(this.vertex(parents, rule))
  }
  edit(before: string, edits: readonly RuleEdit[]): void {
    this.sync(before)
    let length = before.length
    for (const e of edits) length += e.out.length - e.end + e.start
    if (length > 65536) throw new TraceLimit()
    const cells: number[] = [],
      pieces: string[] = []
    let cursor = 0
    for (const e of edits) {
      for (let i = cursor; i < e.start; i++) cells.push(this.cells[i])
      pieces.push(before.slice(cursor, e.start), e.out)
      if (this.unmatched)
        for (let i = e.start; i < e.end; i++) this.unmatched.vertices.delete(this.cells[i])
      const rule = ruleInfo(this.point, e),
        used = new Set<number>()
      for (const v of this.output(e, rule, used)) cells.push(v)
      const lost = unique(this.cells.slice(e.start, e.end)).filter((v) => !used.has(v))
      if (lost.length) this.vertex(lost, rule, true)
      cursor = e.end
    }
    for (let i = cursor; i < this.cells.length; i++) cells.push(this.cells[i])
    pieces.push(before.slice(cursor))
    this.cells = cells
    this.text = pieces.join('')
  }
  // A simple target that survived this conditional rule without a hit is direct
  // negative evidence for this occurrence. Complex or overlapping target expressions
  // remain unannotated because an unchanged character cannot identify their match.
  private beginRetention(point: RuleExecutionPoint): void {
    const step = point.step
    if (step?.kind !== 'rule' || step.branches || step.simultaneous) return
    const info = ruleInfo(point, {})
    if (!info?.context) return
    const cls = step.targetClass
    const members = step.literal
      ? [step.literal]
      : cls && (cls.name === step.target || '{' + cls.name + '}' === step.target)
        ? cls.members
        : []
    if (!members.length) return
    const targets = new Set(members.map(canonicalG)),
      vertices = new Set<number>()
    for (const unit of this.split(this.text)) {
      if (!targets.has(canonicalG(unit.text))) continue
      for (let i = unit.start; i < unit.end; i++) vertices.add(this.cells[i])
    }
    if (vertices.size) this.unmatched = { rule: info, vertices }
  }
  private endRetention(): void {
    if (!this.unmatched) return
    const { vertices, rule } = this.unmatched
    const copies = new Map<number, number>()
    if (vertices.size)
      this.cells = this.cells.map((v) => {
        if (!vertices.has(v)) return v
        if (!copies.has(v)) copies.set(v, this.vertex([v], rule, false, true))
        return copies.get(v)!
      })
    this.unmatched = undefined
  }
  observe(point: RuleExecutionPoint): void {
    this.sync(point.text)
    if (point.phase === 'input' && !point.ref) this.snapshot('input', WordTracker.noReplacements)
    if (point.phase === 'leave') this.endRetention()
    this.point = point.phase === 'enter' ? point : undefined
    if (this.point) this.beginRetention(this.point)
    if (point.phase === 'leave' && point.step && !point.ref)
      this.snapshot(stepBoundary(point.step).id, point.replacements)
  }
  finish(output: string): void {
    this.sync(output)
    this.snapshot('output', WordTracker.noReplacements)
  }
  private snapshot(id: string, replacements: [string, string][]): void {
    const last = this.last
    if (
      last &&
      last.text === this.text &&
      last.cells === this.cells &&
      last.replacements === replacements
    ) {
      this.stages.set(id, last.snapshot)
      return
    }
    const tokens = this.split(this.text),
      sounds: Sound[] = []
    const known = new Set<number>(),
      needsAnchors = tokens.some((t) => {
        const parents = unique(this.cells.slice(t.start, t.end))
        if (parents.length !== 1 || known.has(parents[0])) return true
        known.add(parents[0])
        return false
      })
    for (const token of tokens) {
      let vertex = this.cells[token.start]
      if (needsAnchors) {
        vertex = this.vertex(unique(this.cells.slice(token.start, token.end)))
        for (let i = token.start; i < token.end; i++) this.cells[i] = vertex
      }
      const text = revertReplacements(token.text, replacements)
      if (text && !nonSound.test(text)) sounds.push({ text, vertex })
    }
    const snapshot = {
      form: revertReplacements(this.text, replacements),
      sounds,
      boundary: this.vertices.length
    }
    this.stages.set(id, snapshot)
    this.last = { text: this.text, cells: this.cells, replacements, snapshot }
  }
}

export function traceSoundChain(
  program: RuleProgram,
  samples: readonly SoundChainSample[],
  units: readonly string[] = []
): SoundChainTrace {
  const stages = listStages(program),
    defaults = stages.filter((s) => s.kind === 'marker').map((s) => s.id)
  if (stages[1]?.kind !== 'marker' || !defaults.length) defaults.unshift('input')
  if (stages[stages.length - 2]?.kind !== 'marker' || defaults.length < 2) defaults.push('output')
  const result: SoundChainTrace = {
    stages,
    defaultStageIds: defaults,
    words: [],
    skippedSamples: 0
  }
  const split = tokenizer(program, units)
  for (const [serial, sample] of samples.entries()) {
    if (!sample.word) continue
    try {
      const tracker = new WordTracker(sample.word, split)
      const run = runRules(program, sample.word, {
        word: sample.stress,
        trace: false,
        observeExecution: (p) => tracker.observe(p),
        observeEdits: (before, edits) => tracker.edit(before, edits)
      })
      tracker.finish(run.output)
      const input = tracker.stages.get('input')!
      if (input.form !== sample.word) tracker.stages.set('input', { ...input, form: sample.word })
      result.words.push({ sample, serial, vertices: tracker.vertices, stages: tracker.stages })
    } catch (err) {
      if (!(err instanceof TraceLimit)) throw err
      result.skippedSamples++
    }
  }
  return result
}

interface History {
  origins: number[]
  births: number[]
}
const emptyHistory: History = { origins: [], births: [] }
class Components {
  private parent: number[]
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i)
  }
  find(x: number): number {
    let root = x
    while (root !== this.parent[root]) root = this.parent[root]
    while (x !== root) {
      const next = this.parent[x]
      this.parent[x] = root
      x = next
    }
    return root
  }
  join(a: number, b: number): void {
    this.parent[this.find(a)] = this.find(b)
  }
}
interface Correspondence {
  from: number[]
  to: number[]
  rules: Set<number>
}
function correspondences(word: WordTrace, from: Snapshot, to: Snapshot): Correspondence[] {
  const history = new Map<number, History>()
  for (const [i, s] of from.sounds.entries()) history.set(s.vertex, { origins: [i], births: [] })
  const deaths: { vertex: number; origins: number[] }[] = []
  for (let i = from.boundary; i < to.boundary; i++) {
    const v = word.vertices[i],
      parents = v.parents.map((p) => history.get(p) ?? emptyHistory)
    const h: History = {
      origins: unique(parents.flatMap((p) => p.origins)),
      births: v.parents.length ? unique(parents.flatMap((p) => p.births)) : [i]
    }
    history.set(i, h)
    if (v.dead && h.origins.length) deaths.push({ vertex: i, origins: h.origins })
  }
  const n = from.sounds.length,
    components = new Components(n + to.sounds.length),
    survived = new Set<number>(),
    birthTargets = new Map<number, number>()
  const targets = to.sounds.map((s) => history.get(s.vertex) ?? emptyHistory)
  for (const [i, h] of targets.entries()) {
    const target = n + i
    for (const source of h.origins) {
      components.join(source, target)
      survived.add(source)
    }
    if (!h.origins.length)
      for (const birth of h.births) {
        const prior = birthTargets.get(birth)
        if (prior !== undefined) components.join(prior, target)
        else birthTargets.set(birth, target)
      }
  }
  // 只报告到末端确已消失的音。双写后其中一份脱落，不等于先前那个基音完全脱落。
  for (const h of deaths) {
    const lost = h.origins.filter((i) => !survived.has(i))
    for (const i of lost.slice(1)) components.join(lost[0], i)
  }
  const parts = new Map<number, Correspondence>()
  const part = (i: number): Correspondence => {
    const key = components.find(i)
    let p = parts.get(key)
    if (!p) {
      p = { from: [], to: [], rules: new Set() }
      parts.set(key, p)
    }
    return p
  }
  for (let i = 0; i < n; i++) part(i).from.push(i)
  for (let i = 0; i < targets.length; i++) {
    const p = part(n + i)
    p.to.push(i)
    p.rules.add(to.sounds[i].vertex)
  }
  for (const h of deaths)
    for (const i of h.origins)
      if (!survived.has(i)) {
        const p = part(i)
        p.rules.add(h.vertex)
      }
  // Walk back only once per observed correspondence. Copying a cumulative list
  // of all earlier hits at every rule would make long linear chains quadratic.
  for (const p of parts.values()) {
    const pending = [...p.rules],
      visited = new Set<number>()
    p.rules.clear()
    while (pending.length) {
      const id = pending.pop()!
      if (id < from.boundary || visited.has(id)) continue
      visited.add(id)
      const v = word.vertices[id]
      if (v.rule) p.rules.add(id)
      for (const parent of v.parents) pending.push(parent)
    }
  }
  return [...parts.values()]
}

function joined(sounds: Sound[], indices: number[]): string | null {
  if (!indices.length) return null
  return indices.map((n, i) => (i && indices[i - 1] + 1 !== n ? '…' : '') + sounds[n].text).join('')
}
export function projectSoundChain(
  trace: SoundChainTrace,
  visibleStageIds: readonly string[] = trace.defaultStageIds
): SoundChainGraph {
  const ids = new Set(visibleStageIds),
    stages = trace.stages.filter((s) => ids.has(s.id))
  const nodes = new Map<string, SoundChainNode>(),
    edges = new Map<string, SoundChainEdge>(),
    counts = new Map<string, Set<string>>()
  function addNode(stageId: string, sound: string | null, identity: string): string {
    const key = JSON.stringify([stageId, sound])
    if (!nodes.has(key)) {
      nodes.set(key, { id: key, stageId, sound, count: 0 })
      counts.set(key, new Set())
    }
    const seen = counts.get(key)!
    if (!seen.has(identity)) {
      seen.add(identity)
      nodes.get(key)!.count++
    }
    return key
  }
  for (let i = 1; i < stages.length; i++) {
    const first = stages[i - 1].id,
      last = stages[i].id
    for (const word of trace.words) {
      const a = word.stages.get(first),
        b = word.stages.get(last)
      if (!a || !b) continue
      for (const c of correspondences(word, a, b)) {
        const from = joined(a.sounds, c.from),
          to = joined(b.sounds, c.to)
        const occurrence = (stage: string, indices: number[]): string[] =>
          indices.map((n) => JSON.stringify([word.serial, stage, n]))
        const start = occurrence(first, c.from),
          end = occurrence(last, c.to)
        const source = addNode(first, from, JSON.stringify(start.length ? start : [last, ...end]))
        const target = addNode(last, to, JSON.stringify(end.length ? end : [first, ...start]))
        const id = JSON.stringify([first, last, from, to])
        let edge = edges.get(id)
        if (!edge) {
          edge = {
            id,
            source,
            target,
            fromStageId: first,
            toStageId: last,
            from,
            to,
            count: 0,
            evidence: []
          }
          edges.set(id, edge)
        }
        const seenRules = new Set<string>(),
          rules: ChainRule[] = [],
          retainedRules: ChainRule[] = []
        for (const vertex of [...c.rules].sort((a, b) => a - b)) {
          const fact = word.vertices[vertex],
            rule = fact.rule!
          const key = JSON.stringify([
            rule.line,
            rule.ref,
            rule.context,
            rule.branch,
            fact.unmatched
          ])
          if (!seenRules.has(key)) {
            seenRules.add(key)
            const list = fact.unmatched ? retainedRules : rules
            list.push(rule)
          }
        }
        edge.count++
        edge.evidence.push({
          sampleId: word.sample.id,
          word: word.sample.word,
          label: word.sample.label,
          fromForm: a.form,
          toForm: b.form,
          rules,
          ...(retainedRules.length ? { retainedRules } : {}),
          fromOccurrences: start,
          toOccurrences: end
        })
      }
    }
  }
  return { stages, nodes: [...nodes.values()], edges: [...edges.values()] }
}
