import type { RuleProgram } from '$lib/engine/sca'
import type { SoundChainGraph } from '$lib/engine/sca/soundChain'

type ChainNode = SoundChainGraph['nodes'][number]
export type ChainEdge = SoundChainGraph['edges'][number]
export type ChainStage = SoundChainGraph['stages'][number]

export interface ChainViewState {
  sample?: string
  limit?: number
  included?: string[]
  folded?: string[]
  earlier?: string
  later?: string
  retain?: boolean
  source?: 'test' | 'lexicon' | 'rules'
}

export function visiblePair(
  ids: string[],
  earlier?: string,
  later?: string
): [string, string] | null {
  if (ids.length < 2) return null
  const left =
    earlier && ids.indexOf(earlier) >= 0 && ids.indexOf(earlier) < ids.length - 1 ? earlier : ids[0]
  return [left, later && ids.indexOf(later) > ids.indexOf(left) ? later : ids[ids.length - 1]]
}

interface PositionedSound {
  node: ChainNode
  x: number
  y: number
  width: number
  inCount: number
  outCount: number
}
interface ChainLayout {
  stages: { stage: ChainStage; width: number; folded: boolean }[]
  nodes: Map<string, PositionedSound>
  edges: ChainEdge[]
  width: number
  height: number
}
/** 折叠列仍有独立列头；画线使用可见阶段的真实词例投影。 */
export function layoutChain(
  graph: SoundChainGraph,
  columns: ChainStage[],
  folded: string[],
  retain: boolean
): ChainLayout {
  const neighbors = new Map<string, Set<string>>()
  const changing = new Set<string>()
  for (const edge of graph.edges) {
    for (const [a, b] of [
      [edge.source, edge.target],
      [edge.target, edge.source]
    ]) {
      if (!neighbors.has(a)) neighbors.set(a, new Set())
      neighbors.get(a)!.add(b)
    }
    if (edge.from !== edge.to) {
      changing.add(edge.source)
      changing.add(edge.target)
    }
  }
  const queue = [...changing]
  for (let i = 0; i < queue.length; i++)
    for (const id of neighbors.get(queue[i]) ?? []) {
      if (!changing.has(id)) {
        changing.add(id)
        queue.push(id)
      }
    }
  const edges = graph.edges.filter((edge) => retain || changing.has(edge.source))
  const incoming = new Map<string, string[]>(),
    outgoing = new Map<string, string[]>()
  for (const e of edges) {
    if (!incoming.has(e.target)) incoming.set(e.target, [])
    if (!outgoing.has(e.source)) outgoing.set(e.source, [])
    incoming.get(e.target)!.push(e.source)
    outgoing.get(e.source)!.push(e.target)
  }
  const groups = new Map<string, ChainNode[]>()
  for (const n of graph.nodes) {
    if (!retain && !changing.has(n.id)) continue
    if (!groups.has(n.stageId)) groups.set(n.stageId, [])
    groups.get(n.stageId)!.push(n)
  }
  const nodes = new Map<string, PositionedSound>()
  const stages: { stage: ChainStage; width: number; folded: boolean }[] = []
  let width = 0,
    height = 80
  for (const stage of columns) {
    const collapsed = folded.includes(stage.id)
    const list = groups.get(stage.id) ?? []
    const weight = new Map<string, number>()
    for (const n of list) {
      const prev = incoming.get(n.id) ?? []
      weight.set(
        n.id,
        prev.length ? prev.reduce((sum, id) => sum + (nodes.get(id)?.y ?? 0), 0) / prev.length : 0
      )
    }
    list.sort(
      (a, b) =>
        Number(changing.has(b.id)) - Number(changing.has(a.id)) ||
        weight.get(a.id)! - weight.get(b.id)! ||
        (a.sound ?? '').localeCompare(b.sound ?? '')
    )
    const nodeWidth = (n: ChainNode): number => {
      const merged = (incoming.get(n.id)?.length ?? 0) > 1,
        split = (outgoing.get(n.id)?.length ?? 0) > 1
      return Math.min(
        260,
        Math.max(
          merged && split ? 144 : merged || split ? 106 : 74,
          25 + Array.from(n.sound ?? '∅').length * 10
        )
      )
    }
    const columnWidth = collapsed ? 84 : list.reduce((w, n) => Math.max(w, nodeWidth(n) + 60), 172)
    stages.push({ stage, width: columnWidth, folded: collapsed })
    if (!collapsed)
      list.forEach((n, i) => {
        const y = 23 + i * 42
        nodes.set(n.id, {
          node: n,
          x: width + columnWidth / 2,
          y,
          width: nodeWidth(n),
          inCount: incoming.get(n.id)?.length ?? 0,
          outCount: outgoing.get(n.id)?.length ?? 0
        })
        height = Math.max(height, y + 25)
      })
    width += columnWidth
  }
  return { stages, nodes, edges, width, height }
}

/** 用同一词的音段出现位置接线，合流后不会跳到另一个词或同词的另一次出现。 */
export function chainHighlight(
  graph: SoundChainGraph,
  startNode: ChainNode | null,
  startEdge: ChainEdge | null
): Set<string> {
  const lit = new Set<string>()
  if (!startNode && !startEdge) return lit
  // 正向和逆向分别走。高亮某条跨阶段对应时，中间同时要求两端可达。
  function walk(
    stageId: string,
    seed: Set<string>,
    forward: boolean,
    initialNode?: string
  ): { marks: Set<string>; evidence: Set<ChainEdge['evidence'][number]> } {
    const passed = new Set<ChainEdge['evidence'][number]>(),
      marks = new Set<string>(),
      stages = graph.stages
    let at = stages.findIndex((s) => s.id === stageId),
      first = true
    while (at >= 0 && at < stages.length) {
      const other = at + (forward ? 1 : -1)
      if (other < 0 || other >= stages.length) break
      const next = new Set<string>()
      for (const edge of graph.edges) {
        if ((forward ? edge.fromStageId : edge.toStageId) !== stages[at].id) continue
        const own = forward ? edge.source : edge.target
        let hit = false
        for (const evidence of edge.evidence) {
          const input = forward ? evidence.fromOccurrences : evidence.toOccurrences
          if (!(first && own === initialNode) && !input.some((id) => seed.has(id))) continue
          for (const id of forward ? evidence.toOccurrences : evidence.fromOccurrences) next.add(id)
          passed.add(evidence)
          hit = true
        }
        if (hit) {
          marks.add(edge.id)
          marks.add(edge.source)
          marks.add(edge.target)
        }
      }
      if (!next.size) break
      seed = next
      first = false
      at = other
    }
    return { marks, evidence: passed }
  }
  const collect = (ids: Set<string>): void => {
    for (const id of ids) lit.add(id)
  }
  if (startNode) {
    lit.add(startNode.id)
    collect(walk(startNode.stageId, new Set(), true, startNode.id).marks)
    collect(walk(startNode.stageId, new Set(), false, startNode.id).marks)
    return lit
  }
  const edge = startEdge!
  const from = new Set(edge.evidence.flatMap((e) => e.fromOccurrences)),
    to = new Set(edge.evidence.flatMap((e) => e.toOccurrences))
  collect(walk(edge.fromStageId, from, false).marks)
  collect(walk(edge.toStageId, to, true).marks)
  const fwd = walk(edge.fromStageId, from, true),
    back = walk(edge.toStageId, to, false)
  const left = graph.stages.findIndex((s) => s.id === edge.fromStageId),
    right = graph.stages.findIndex((s) => s.id === edge.toStageId)
  const between = new Set(graph.stages.slice(left, right).map((s) => s.id))
  for (const segment of graph.edges) {
    if (!between.has(segment.fromStageId)) continue
    if (
      (from.size || to.size) &&
      segment.evidence.some(
        (ev) => (!from.size || fwd.evidence.has(ev)) && (!to.size || back.evidence.has(ev))
      )
    ) {
      lit.add(segment.id)
      lit.add(segment.source)
      lit.add(segment.target)
    }
  }
  lit.add(edge.id)
  lit.add(edge.source)
  lit.add(edge.target)
  return lit
}
/** 引擎的行号用于本次投影；页面偏好另存命名阶段或其所在阶段与原始规则，防止插行后串绑。 */
export function chainStageMemory(
  stages: readonly ChainStage[],
  program: RuleProgram | null
): {
  key: (id: string) => string
  id: (key: string | undefined) => string | undefined
} {
  const boundaryRows = new Map<number, string[]>()
  for (const step of program?.steps ?? []) {
    if (step.kind === 'marker') continue
    const line = step.kind === 'rule' && step.simultaneous ? step.simultaneous.endLine : step.line
    const rows = boundaryRows.get(line)
    if (rows) rows.push(step.raw.trim())
    else boundaryRows.set(line, [step.raw.trim()])
  }
  const names = new Map<string, number>()
  for (const stage of stages)
    if (stage.kind === 'marker') names.set(stage.name, (names.get(stage.name) ?? 0) + 1)
  let scope = 'input'
  const records = stages.map((s) => {
    let name: string
    if (s.kind === 'input' || s.kind === 'output') name = s.kind
    else if (s.kind === 'marker') {
      const count = names.get(s.name) ?? 1
      name = JSON.stringify(count === 1 ? ['marker', s.name] : ['marker', s.name, count, s.line])
      scope = name
    } else name = JSON.stringify(['rule', scope, s.name, boundaryRows.get(s.line ?? -1) ?? []])
    return { id: s.id, name }
  })
  const counts = new Map<string, number>()
  for (const r of records) counts.set(r.name, (counts.get(r.name) ?? 0) + 1)
  const byId = new Map<string, string>(),
    byKey = new Map<string, string>()
  for (const r of records) {
    const count = counts.get(r.name)!
    const key = count === 1 ? r.name : JSON.stringify(['duplicate', r.name, count, r.id])
    byId.set(r.id, key)
    byKey.set(key, r.id)
  }
  return { key: (id) => byId.get(id) ?? '', id: (key) => (key ? byKey.get(key) : undefined) }
}

export function restoreChainColumns(
  remembered: readonly string[] | undefined,
  memory: ReturnType<typeof chainStageMemory>,
  defaults: readonly string[]
): readonly string[] {
  if (!remembered) return defaults
  const ids = remembered.flatMap((key) => memory.id(key) ?? [])
  if (remembered.length && (ids.length === 0 || (remembered.length >= 2 && ids.length < 2)))
    return defaults
  return ids
}
