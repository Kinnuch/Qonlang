import { etymologyPaths } from './etymologyPaths'
import { isReciprocal } from './lexemeRelations'
/** 词关系图的纯拓扑；不依赖界面、坐标或可变项目缓存。 */
import type { Etymology, Id, LocalizedText, Project } from './model'
import { createExternalFormResolver, morphemeLabel, splitSourceForm } from './etymology'
import { canonicalG } from '$lib/ipa/equivalence'

export type GraphGroup = 'sources' | 'derived' | 'cognates' | 'relations' | 'synonyms'
export interface GNode {
  key: string
  label: string
  sub: string
  lexemeId: Id | null
  morphemeId: Id | null
  kind: 'lexeme' | 'morpheme' | 'external'
  languageId: Id | null
  languageLabel: string
}
export interface GraphLabel {
  kind: 'source' | 'etymology' | 'stage' | 'relation' | 'cognate' | 'synonym'
  value?: string
  sourceKind?: 'lexeme' | 'morpheme' | 'external'
  part?: number
  parts?: number
}
export interface GraphEdge {
  key: string
  from: string
  to: string
  type: 'source' | 'stage' | 'relation' | 'cognate' | 'synonym'
  directed: boolean
  label: GraphLabel
}
export interface GraphLink {
  node: GNode
  edge: GraphEdge
  group: GraphGroup
  reversed: boolean
}
export interface LexemeGraphModel {
  nodes: ReadonlyMap<string, GNode>
  linksOf: (key: string) => GraphLink[]
  /** 遍历器按需生成同源 / 同义边，避免预先构建大群的完全图。 */
  neighborsOf: (key: string, disabledSemantics?: ReadonlySet<string>) => Iterable<GraphLink>
  semantics?: ReadonlyMap<string, GraphLabel>
}
export const GRAPH_MAX_NODES = 5000
export const GRAPH_MAX_EDGES = 20000
/** 正反方向共用同一语义，来源的复合／派生类型与自定义标注分别保留。 */
export function graphEdgeSemantic(edge: Pick<GraphEdge, 'type' | 'label'>): string {
  return JSON.stringify([
    edge.type,
    edge.label.kind,
    edge.type === 'stage' ? '' : (edge.label.value ?? '')
  ])
}
export interface GraphCollectOptions {
  depth?: number
  expanded?: ReadonlySet<string>
  collapsed?: ReadonlySet<string>
  maxNodes?: number
  maxEdges?: number
  disabledSemantics?: ReadonlySet<string>
}
export interface CollectedGraphNode {
  node: GNode
  depth: number
  parent: string | null
  group: GraphGroup | null
}
export interface CollectedGraphEdge extends GraphEdge {
  tree: boolean
}
export interface CollectedLexemeGraph {
  centerKey: string
  nodes: CollectedGraphNode[]
  edges: CollectedGraphEdge[]
  byKey: Map<string, CollectedGraphNode>
  treeEdgeKeys: Set<string>
  legend: { key: GraphGroup; n: number }[]
  truncated: boolean
  nodeLimitReached: boolean
  edgeLimitReached: boolean
  /** 预算停止前已遇到的未展示节点数，是下界，不为计数继续枚举整个连通分量。 */
  omittedNodes: number
}
export interface GraphLabelTools {
  t: (key: string) => string
  etymology: (value: string) => string
  relation: (value: string) => string
}

/** 沿用现有翻译工具；自定义词源 / 标注关系交回原标签函数。 */
export function graphLabelText(label: GraphLabel, tools: GraphLabelTools): string {
  let text: string
  if (label.kind === 'source')
    text = tools.t(
      label.sourceKind === 'morpheme'
        ? 'morphemes.title'
        : `lexicon.sourceKinds.${label.sourceKind ?? 'external'}`
    )
  else if (label.kind === 'etymology')
    text = tools.etymology(label.value ?? '') || tools.t('lexicon.groups.derived')
  else if (label.kind === 'stage') text = tools.t('lexicon.etyAddStage')
  else if (label.kind === 'relation') text = tools.relation(label.value ?? '')
  else text = tools.t(`lexicon.groups.${label.kind === 'cognate' ? 'cognates' : 'synonyms'}`)
  return label.parts && label.parts > 1 ? `${text} ${label.part}/${label.parts}` : text
}

const GROUPS: GraphGroup[] = ['sources', 'derived', 'cognates', 'relations', 'synonyms']
const strip = (s: string): string => s.replace(/^[-=*·]+|[-=*·]+$/g, '').trim()
const tuple = (...values: unknown[]): string => JSON.stringify(values)
const pick = (text: LocalizedText | undefined, langs: string[]): string => {
  if (!text) return ''
  return langs.map((l) => text[l]).find(Boolean) ?? Object.values(text).find(Boolean) ?? ''
}
export const externalGraphKey = (language: string, piece: string): string =>
  `x:${language.normalize('NFC').trim().toLowerCase()}|${canonicalG(strip(piece).normalize('NFC').toLowerCase())}`

/** 与 resolveFormInLanguage 同一优先级的索引；模糊档仍用候选自身语言的 matchIgnore。 */
function formResolver(project: Project): {
  language: (name: string) => Project['languages'][number] | undefined
  resolve: (language: string, form: string) => string | undefined
} {
  const resolver = createExternalFormResolver(project)
  return {
    language: (name) => resolver.language(name) ?? undefined,
    resolve: (name, form) => {
      const hit = resolver.resolve(name, form)
      return hit ? `${hit.kind === 'lexeme' ? 'l' : 'm'}:${hit.id}` : undefined
    }
  }
}

function groupOf(edge: GraphEdge, key: string): GraphGroup {
  if (edge.type === 'source' || edge.type === 'stage')
    return edge.to === key ? 'sources' : 'derived'
  return edge.type === 'cognate' ? 'cognates' : edge.type === 'synonym' ? 'synonyms' : 'relations'
}

/**
 * 项目相关字段变更时重建一次；显式边建邻接表，同源 / 同义仅记群成员，查询时才生成边。
 * 不对关系施加旧的 16/24/40 条静默截断，由收集器统一报告预算。
 */
export function createLexemeGraph(project: Project, glossLangs: string[]): LexemeGraphModel {
  const nodes = new Map<string, GNode>()
  const langById = new Map(project.languages.map((l) => [l.id, l]))
  const languageLabel = (id: Id): string => langById.get(id)?.abbr || langById.get(id)?.name || ''
  for (const l of project.lexemes)
    nodes.set(`l:${l.id}`, {
      key: `l:${l.id}`,
      label: l.lemma,
      sub: pick(l.senses[0]?.definition, glossLangs),
      lexemeId: l.id,
      morphemeId: null,
      kind: 'lexeme',
      languageId: l.languageId,
      languageLabel: languageLabel(l.languageId)
    })
  for (const m of project.morphemes)
    nodes.set(`m:${m.id}`, {
      key: `m:${m.id}`,
      label: morphemeLabel(m) || '?',
      sub: m.gloss || pick(m.meaning, glossLangs),
      lexemeId: null,
      morphemeId: m.id,
      kind: 'morpheme',
      languageId: m.languageId,
      languageLabel: languageLabel(m.languageId)
    })
  const resolver = formResolver(project)
  const adjacency = new Map<string, GraphEdge[]>()
  const edges = new Map<string, GraphEdge>()
  const semantics = new Map<string, GraphLabel>()
  const sourceFacts = new Set<string>()
  const addEdge = (edge: GraphEdge): void => {
    if (!nodes.has(edge.from) || !nodes.has(edge.to) || edges.has(edge.key)) return
    edges.set(edge.key, edge)
    semantics.set(graphEdgeSemantic(edge), edge.label)
    for (const key of new Set([edge.from, edge.to])) {
      if (!adjacency.has(key)) adjacency.set(key, [])
      adjacency.get(key)!.push(edge)
    }
  }
  const sourceEdge = (
    from: string,
    to: string,
    ety: Etymology,
    sourceKind: GraphLabel['sourceKind'],
    part?: number,
    parts?: number
  ): void => {
    sourceFacts.add(tuple(from, to, ety.type || 'unknown'))
    addEdge({
      key: tuple('source', from, to, ety.type || 'unknown'),
      from,
      to,
      type: 'source',
      directed: true,
      label: {
        kind: 'etymology',
        value: ety.type,
        sourceKind,
        ...(parts && parts > 1 ? { part, parts } : {})
      }
    })
  }
  const origins = new Map<string, Set<string>>(),
    definitions = new Map<string, Set<string>>()
  const originsOf = new Map<string, Set<string>>(),
    definitionsOf = new Map<string, Set<string>>()
  const addMember = (
    index: Map<string, Set<string>>,
    reverse: Map<string, Set<string>>,
    group: string,
    key: string
  ): void => {
    if (!index.has(group)) index.set(group, new Set())
    index.get(group)!.add(key)
    if (!reverse.has(key)) reverse.set(key, new Set())
    reverse.get(key)!.add(group)
  }
  const external = (
    language: string,
    form: string,
    meaning: string
  ): { key: string; part: number; parts: number; piece: string }[] => {
    const pieces = splitSourceForm(project, form)
    const list = pieces.length > 1 ? pieces : [form.replace(/^\*+/, '').trim() || form]
    const lang = resolver.language(language),
      tag = lang?.abbr || lang?.name || language
    return list
      .filter((piece) => piece.trim())
      .map((piece, i) => {
        const hit = resolver.resolve(language, piece)
        if (hit) return { key: hit, part: i + 1, parts: list.length, piece }
        const key = externalGraphKey(language, piece)
        if (!nodes.has(key))
          nodes.set(key, {
            key,
            label: (list.length === 1 && form.startsWith('*') ? '*' : '') + piece,
            sub: [tag, list.length === 1 ? meaning : ''].filter(Boolean).join(' · '),
            lexemeId: null,
            morphemeId: null,
            kind: 'external',
            languageId: lang?.id ?? null,
            languageLabel: tag
          })
        else if (
          list.length === 1 &&
          meaning &&
          !nodes.get(key)!.sub.split(' · ').includes(meaning)
        ) {
          const old = nodes.get(key)!
          nodes.set(key, { ...old, sub: [old.sub, meaning].filter(Boolean).join(' · ') })
        }
        return { key, part: i + 1, parts: list.length, piece }
      })
  }
  const owners = [
    ...project.lexemes.flatMap((l) =>
      etymologyPaths(l).map((ety) => ({ key: `l:${l.id}`, ety, lexeme: true }))
    ),
    ...project.morphemes.map((m) => ({ key: `m:${m.id}`, ety: m.etymology, lexeme: false }))
  ]
  for (const owner of owners) {
    for (const s of owner.ety.sources) {
      if (s.kind !== 'external') {
        const key = `${s.kind === 'lexeme' ? 'l' : 'm'}:${s.id}`
        if (nodes.has(key)) sourceEdge(key, owner.key, owner.ety, s.kind)
        if (owner.lexeme) addMember(origins, originsOf, tuple('source', key), owner.key)
      } else {
        if (owner.lexeme && s.form)
          addMember(
            origins,
            originsOf,
            tuple(
              'external',
              resolver.language(s.language)?.id ?? s.language.normalize('NFC').trim().toLowerCase(),
              canonicalG(s.form.normalize('NFC'))
            ),
            owner.key
          )
        for (const part of external(s.language, s.form, s.meaning)) {
          sourceEdge(part.key, owner.key, owner.ety, 'external', part.part, part.parts)
        }
      }
    }
    for (const stage of owner.ety.stages) {
      if (!stage.form) continue
      for (const part of external('', stage.form, ''))
        addEdge({
          key: tuple('stage', part.key, owner.key, stage.id),
          from: part.key,
          to: owner.key,
          type: 'stage',
          directed: true,
          label: {
            kind: 'stage',
            value: stage.type || owner.ety.type,
            ...(part.parts > 1 ? { part: part.part, parts: part.parts } : {})
          }
        })
    }
  }
  for (const l of project.lexemes) {
    const from = `l:${l.id}`
    // 旧词源编辑器曾将“本词来自来源”再写成一条同名反向关系。它与当前真实来源是同一事实，
    // 图中以来源→本词的一条来源边表示；其它标注、反向事实及项目原始数据都保留。
    const mirrors = new Set(
      etymologyPaths(l).flatMap((ety) =>
        ety.sources.flatMap((source) =>
          source.kind === 'lexeme' ? [tuple(source.id, ety.type || 'unknown')] : []
        )
      )
    )
    for (const r of l.relations) {
      if (mirrors.has(tuple(r.lexemeId, r.kind))) continue
      const to = `l:${r.lexemeId}`
      // 来源方也可能保存“派生到本词”的显式关系；同方向、同类别仍是同一事实。
      if (sourceFacts.has(tuple(from, to, r.kind))) continue
      const reciprocal = isReciprocal(r.kind)
      const [start, end] = reciprocal && from > to ? [to, from] : [from, to]
      addEdge({
        key: tuple('relation', start, end, r.kind),
        from: start,
        to: end,
        type: 'relation',
        directed: !reciprocal,
        label: { kind: 'relation', value: r.kind }
      })
    }
    for (const s of l.senses)
      for (const text of Object.values(s.definition)) {
        const definition = text.trim()
        if (definition) addMember(definitions, definitionsOf, tuple(l.languageId, definition), from)
      }
  }
  const virtual = function* (key: string, type: 'cognate' | 'synonym'): Iterable<GraphEdge> {
    const index = type === 'cognate' ? origins : definitions,
      reverse = type === 'cognate' ? originsOf : definitionsOf
    const seen = new Set<string>([key])
    for (const group of reverse.get(key) ?? [])
      for (const other of index.get(group) ?? []) {
        if (seen.has(other)) continue
        seen.add(other)
        const [from, to] = [key, other].sort()
        yield { key: tuple(type, from, to), from, to, type, directed: false, label: { kind: type } }
      }
  }
  if ([...origins.values()].some((members) => members.size > 1))
    semantics.set(graphEdgeSemantic({ type: 'cognate', label: { kind: 'cognate' } }), {
      kind: 'cognate'
    })
  if ([...definitions.values()].some((members) => members.size > 1))
    semantics.set(graphEdgeSemantic({ type: 'synonym', label: { kind: 'synonym' } }), {
      kind: 'synonym'
    })
  const neighborsOf = function* (key: string, disabled?: ReadonlySet<string>): Iterable<GraphLink> {
    if (!nodes.has(key)) return
    for (const group of GROUPS) {
      const virtualType = group === 'cognates' ? 'cognate' : group === 'synonyms' ? 'synonym' : null
      if (
        virtualType &&
        disabled?.has(graphEdgeSemantic({ type: virtualType, label: { kind: virtualType } }))
      )
        continue
      const list =
        group === 'cognates'
          ? virtual(key, 'cognate')
          : group === 'synonyms'
            ? virtual(key, 'synonym')
            : (adjacency.get(key) ?? [])
      for (const edge of list) {
        if (disabled?.has(graphEdgeSemantic(edge))) continue
        if (groupOf(edge, key) !== group) continue
        const node = nodes.get(edge.from === key ? edge.to : edge.from)!
        yield { node, edge, group, reversed: edge.directed && edge.to === key }
      }
    }
  }
  return { nodes, semantics, neighborsOf, linksOf: (key) => [...neighborsOf(key)] }
}

/** 真正按最短距离分层；折叠只阻断该分支，其他父节点仍可到达共享节点。 */
export function collectLexemeGraph(
  model: LexemeGraphModel,
  centerKey: string,
  options: GraphCollectOptions = {}
): CollectedLexemeGraph {
  const budget = (value: number | undefined, fallback: number, min: number, max: number): number =>
    value === undefined || !Number.isFinite(value)
      ? fallback
      : Math.max(min, Math.min(max, Math.floor(value)))
  const maxNodes = budget(options.maxNodes, 1000, 1, GRAPH_MAX_NODES),
    maxEdges = budget(options.maxEdges, 5000, 0, GRAPH_MAX_EDGES),
    depth =
      options.depth === Infinity ? GRAPH_MAX_NODES : budget(options.depth, 1, 0, GRAPH_MAX_NODES)
  const allowed = (edge: GraphEdge): boolean =>
    !options.disabledSemantics?.has(graphEdgeSemantic(edge))
  const root = model.nodes.get(centerKey),
    nodes: CollectedGraphNode[] = root ? [{ node: root, depth: 0, parent: null, group: null }] : []
  const byKey = new Map(nodes.map((n) => [n.node.key, n])),
    treeEdges = new Map<string, GraphEdge>(),
    treeEdgeKeys = new Set<string>(),
    omitted = new Set<string>()
  let nodeLimitReached = false,
    edgeLimitReached = false
  traversal: for (let i = 0; i < nodes.length; i++) {
    const current = nodes[i],
      key = current.node.key
    if (options.collapsed?.has(key) || !(current.depth < depth || options.expanded?.has(key)))
      continue
    for (const link of model.neighborsOf(key, options.disabledSemantics)) {
      if (!allowed(link.edge)) continue
      if (byKey.has(link.node.key)) continue
      if (nodes.length >= maxNodes || treeEdges.size >= maxEdges) {
        omitted.add(link.node.key)
        if (nodes.length >= maxNodes) nodeLimitReached = true
        if (treeEdges.size >= maxEdges) edgeLimitReached = true
        // 预算已满，再扫其余展开节点不能增加可见节点；只记已遇到的遗漏下界。
        break traversal
      }
      const next = { node: link.node, depth: current.depth + 1, parent: key, group: link.group }
      nodes.push(next)
      byKey.set(link.node.key, next)
      treeEdges.set(link.edge.key, link.edge)
      treeEdgeKeys.add(link.edge.key)
    }
  }
  const edges: CollectedGraphEdge[] = [...treeEdges.values()].map((edge) => ({
      ...edge,
      tree: true
    })),
    edgeKeys = new Set(treeEdgeKeys)
  outer: for (const current of nodes)
    for (const link of model.neighborsOf(current.node.key, options.disabledSemantics)) {
      const edge = link.edge
      if (!allowed(edge)) continue
      if (!byKey.has(link.node.key) || edgeKeys.has(edge.key)) continue
      if (edges.length >= maxEdges) {
        edgeLimitReached = true
        break outer
      }
      edges.push({ ...edge, tree: false })
      edgeKeys.add(edge.key)
    }
  const legend: CollectedLexemeGraph['legend'] = []
  if (root) {
    const seen = new Map<GraphGroup, Set<string>>()
    for (const link of model.neighborsOf(centerKey, options.disabledSemantics)) {
      if (!allowed(link.edge)) continue
      if (!seen.has(link.group)) seen.set(link.group, new Set())
      seen.get(link.group)!.add(link.node.key)
    }
    for (const key of GROUPS) if (seen.get(key)?.size) legend.push({ key, n: seen.get(key)!.size })
  }
  for (const key of byKey.keys()) omitted.delete(key)
  return {
    centerKey,
    nodes,
    edges,
    byKey,
    treeEdgeKeys,
    legend,
    truncated: nodeLimitReached || edgeLimitReached,
    nodeLimitReached,
    edgeLimitReached,
    omittedNodes: omitted.size
  }
}
