import { etymologyPaths } from '$lib/core/etymologyPaths'
import type { EtymologySource, Lexeme, Project } from '$lib/core/model'
import { createLexemeGraph, collectLexemeGraph } from '$lib/core/lexemeGraph'
import { isReciprocal, updateLexemeRelation } from '$lib/core/lexemeRelations'
import { findExamples } from '$lib/core/examples'
import { etymologyText, sourceForm } from '$lib/core/etymology'
import {
  compareContext,
  compareGroups,
  correspondences,
  lexemeRef,
  wordPath
} from '$lib/core/compare'
import {
  byId,
  choice,
  clip,
  fail,
  fields,
  flag,
  integer,
  list,
  page,
  paging,
  str,
  tool
} from './workflowFields'
import type { McpToolDef } from './tools'

const entry = { lexemeId: str('中心词条 ID。') }
const pathIndex = integer('演化路径序号，从 0 开始；0 为主路径，省略时选择主路径。')
const source = fields(
  '词源中的一项，项目内记录用 ID，外部来源用文字。',
  {
    kind: choice('词条、语素或外部来源。', ['lexeme', 'morpheme', 'external']),
    id: str('词条或语素的 ID。'),
    formKey: str('以词条的某一屈折形为来源时使用该形式键。'),
    form: str('外部来源的形式或屈折形中选取的一个变体。', 1024),
    language: str('外部来源语言名。', 256, true),
    meaning: str('外部来源的释义。', 2048, true)
  },
  ['kind']
)

function get(p: Project, id: string): Lexeme {
  return byId(p.lexemes, id, '词条')
}

function validateSource(p: Project, s: ReturnType<typeof source.read>): EtymologySource {
  if (s.kind === 'external') {
    if (!s.form || s.id || s.formKey) fail('外部来源必须提供 form，不能指定项目 ID 或形式键。')
    return { kind: s.kind, form: s.form, language: s.language ?? '', meaning: s.meaning ?? '' }
  }
  if (!s.id || s.language !== undefined || s.meaning !== undefined)
    fail('项目内来源请指定 ID，不能填写外部来源语言或释义。')
  if (s.kind === 'morpheme') {
    byId(p.morphemes, s.id, '语素')
    if (s.formKey || s.form) fail('语素来源不能指定屈折形。')
    return { kind: s.kind, id: s.id }
  }
  const word = get(p, s.id)
  if (!s.formKey) {
    if (s.form) fail('选取屈折形时请指定 formKey。')
    return { kind: s.kind, id: s.id }
  }
  if (!Object.hasOwn(word.forms, s.formKey)) fail('词条没有这个形式键。')
  const variants = word.forms[s.formKey].surface
    .split(/[,，;；/]+/)
    .map((v) => v.trim())
    .filter(Boolean)
  if (!variants.length || (s.form && !variants.includes(s.form))) fail('该形式键下没有这个变体。')
  return { kind: s.kind, id: s.id, formKey: s.formKey, form: s.form ?? variants[0] }
}

// 只检查新增的显式引用链。外部来源的显示名称不唯一，不按字面猜测关联。
function checkSources(p: Project, ownerId: string, sources: EtymologySource[]): void {
  const words = new Map(p.lexemes.map((w) => [w.id, w]))
  const morphs = new Map(p.morphemes.map((m) => [m.id, m]))
  const seen = new Set<string>()
  const pending = sources.slice()
  while (pending.length) {
    const s = pending.pop()!
    if (s.kind === 'external') continue
    if (s.kind === 'lexeme' && s.id === ownerId) fail('这组词源会形成循环引用。')
    const key = s.kind + ':' + s.id
    if (seen.has(key)) continue
    seen.add(key)
    const item = (s.kind === 'lexeme' ? words : morphs).get(s.id)
    if (item)
      for (const path of etymologyPaths(item)) for (const next of path.sources) pending.push(next)
  }
}

export function lexiconWorkflowTools(): McpToolDef[] {
  return [
    tool(
      'find_entry_examples',
      '反查语料、短语与文档中出现这个词条的例句及命中位置。另列出各义项手动关联的语料 ID。',
      { ...entry, ...paging },
      ['lexemeId'],
      (a, p) => {
        const l = get(p, a.lexemeId)
        const hits = findExamples(p, l, p.settings.glossLanguages)
        const result = page(hits, a)
        return {
          lexemeId: l.id,
          ...result,
          items: result.items.map((h) => ({
            id: h.id,
            kind: h.kind,
            where: clip(h.where),
            text: clip(h.text, 2000),
            translation: clip(h.translation),
            location: h.excerptLocation,
            spans: h.spans.slice(0, 50),
            truncated: h.text.length > 2000 || h.spans.length > 50
          })),
          senses: l.senses.slice(0, 50).map((s) => ({
            senseId: s.id,
            examples: s.examples.slice(0, 100),
            total: s.examples.length
          })),
          senseCount: l.senses.length
        }
      }
    ),
    tool(
      'get_entry_graph',
      '按词关系图的规则，列出词源、派生、同源、同义和自定义关系。返回节点、方向、边、图例及是否已截断。',
      {
        ...entry,
        depth: integer('从中心词向外展开的层数，默认 1。', 0, 6),
        maxNodes: integer('最多返回的节点数，默认 40。', 1, 150),
        maxEdges: integer('最多返回的边数，默认 100。', 1, 400)
      },
      ['lexemeId'],
      (a, p) => {
        const l = get(p, a.lexemeId)
        const graph = collectLexemeGraph(
          createLexemeGraph(p, p.settings.glossLanguages),
          'l:' + l.id,
          { depth: a.depth ?? 1, maxNodes: a.maxNodes ?? 40, maxEdges: a.maxEdges ?? 100 }
        )
        const {
          centerKey,
          nodes,
          edges,
          legend,
          truncated,
          nodeLimitReached,
          edgeLimitReached,
          omittedNodes
        } = graph
        return {
          centerKey,
          nodes,
          edges,
          legend,
          truncated,
          nodeLimitReached,
          edgeLimitReached,
          omittedNodes
        }
      }
    ),
    tool(
      'compare_related_entries',
      '从词根向下对照同源词。先不传 rootKey 列出可对照的词根组，再传指定键查看逐音对应和构词路径。',
      {
        ...entry,
        rootKey: str('上一次返回的某组 root.key。', 2048),
        ...paging
      },
      ['lexemeId'],
      (a, p) => {
        const l = get(p, a.lexemeId)
        const ctx = compareContext(p, p.settings.glossLanguages)
        const groups = compareGroups(ctx, l)
        if (!a.rootKey)
          return {
            lexemeId: l.id,
            groups: groups.map((g) => ({
              root: g.root,
              depth: g.depth,
              total: g.total,
              languageCount: g.languageCount,
              available: g.lexemes.length
            }))
          }
        const group =
          groups.find((g) => g.root.key === a.rootKey) ?? fail('没有这个对照组，请检查 rootKey。')
        const result = page(group.lexemes, a)
        if (group.root.label.length > 512 || result.items.some((w) => w.lemma.length > 512))
          fail('词形太长，无法逐音对照。')
        return {
          root: group.root,
          groupSize: group.total,
          ...result,
          items: result.items.map((w) => ({
            word: lexemeRef(ctx, w),
            path: wordPath(ctx, w, group.root.key)
          })),
          correspondences: correspondences(
            group.root.label,
            result.items.map((w) => ({ id: w.id, form: w.lemma }))
          )
        }
      }
    ),
    tool(
      'get_entry_etymology',
      '列出演化路径及关联义项，并查看指定路径的来源、历史中间态、直接派生词条及语素。列表共用分页。',
      { ...entry, pathIndex, ...paging },
      ['lexemeId'],
      (a, p) => {
        const l = get(p, a.lexemeId),
          paths = etymologyPaths(l),
          index = a.pathIndex ?? 0,
          e = paths[index]
        if (!e) fail('演化路径不存在。')
        const matches = (s: EtymologySource): boolean => s.kind === 'lexeme' && s.id === l.id
        const sources = page(e.sources, a),
          pathPage = page(paths, a)
        return {
          lexemeId: l.id,
          pathIndex: index,
          senseIds: e.senseIds,
          paths: {
            ...pathPage,
            items: pathPage.items.map((path, i) => ({
              pathIndex: pathPage.offset + i,
              type: path.type,
              senseIds: path.senseIds,
              chain: clip(etymologyText(p, path, l.lemma, true), 4096)
            }))
          },
          type: e.type,
          notes: clip(e.notes, 4096),
          chain: clip(etymologyText(p, e, l.lemma, true), 4096),
          sources: {
            ...sources,
            items: sources.items.map((s) => ({ ...s, resolvedForm: sourceForm(p, s) }))
          },
          stages: page(e.stages, a),
          derivedEntries: page(
            p.lexemes
              .filter((w) => etymologyPaths(w).some((path) => path.sources.some(matches)))
              .map((w) => ({ id: w.id, languageId: w.languageId, lemma: w.lemma })),
            a
          ),
          derivedMorphemes: page(
            p.morphemes
              .filter((m) => m.etymology.sources.some(matches))
              .map((m) => ({ id: m.id, languageId: m.languageId, form: m.form })),
            a
          )
        }
      }
    ),
    tool(
      'set_entry_sources',
      '按给出的顺序替换指定演化路径的来源，保留历史中间态、关联义项和其他路径。允许跨语言词源，拒绝直接或间接的显式循环引用。',
      {
        ...entry,
        pathIndex,
        sources: list('完整来源列表，传空数组清空。', source, 64, 0),
        type: str('可选词源类别，允许自定义名称。'),
        notes: str('可选词源备注，空串清空。', 8000, true)
      },
      ['lexemeId', 'sources'],
      (a, p, ctx) => {
        const l = get(p, a.lexemeId),
          sources = a.sources.map((s) => validateSource(p, s))
        checkSources(p, l.id, sources)
        const index = a.pathIndex ?? 0,
          current = etymologyPaths(l)[index]
        if (!current) fail('演化路径不存在。')
        const type = a.type ?? current.type
        ctx.edit((owner) => {
          const w = get(owner, l.id)
          const path = etymologyPaths(w)[index]
          if (!path) fail('演化路径不存在。')
          path.type = type
          path.sources = sources
          if (a.notes !== undefined) path.notes = a.notes
          w.updatedAt = new Date().toISOString()
        })
        return { lexemeId: l.id, pathIndex: index, count: sources.length, type: clip(type) }
      },
      true
    ),
    tool(
      'set_entry_relation',
      '添加或移除指定词间关系。synonym 和 antonym 同步双方，其余关系按给出的方向保存。',
      {
        ...entry,
        targetId: str('关系另一端的词条 ID。'),
        kind: str('关系名，可使用自定义名称。'),
        linked: flag('true 添加，false 移除。')
      },
      ['lexemeId', 'targetId', 'kind', 'linked'],
      (a, p, ctx) => {
        const l = get(p, a.lexemeId),
          peer = get(p, a.targetId)
        if (l.id === peer.id) fail('不能将词条关联到自身。')
        const kind = a.kind.trim(),
          reciprocal = isReciprocal(kind)
        const pairs = reciprocal
          ? [
              [l.id, peer.id],
              [peer.id, l.id]
            ]
          : [[l.id, peer.id]]
        const has = (w: typeof l, id: string): boolean =>
          w.relations.some((r) => r.kind === kind && r.lexemeId === id)
        const changed = pairs.some(([from, to]) => has(get(p, from), to) !== a.linked)
        if (changed)
          ctx.edit((owner) => {
            const now = new Date().toISOString()
            for (const [from, to] of pairs) {
              const w = get(owner, from)
              if (a.linked && !has(w, to)) w.relations.push({ kind, lexemeId: to })
              if (!a.linked)
                for (let i = w.relations.length - 1; i >= 0; i--) {
                  const r = w.relations[i]
                  if (r.kind === kind && r.lexemeId === to) updateLexemeRelation(owner, w, i, null)
                }
              w.updatedAt = now
            }
          })
        return { lexemeId: l.id, targetId: peer.id, kind, linked: a.linked, reciprocal, changed }
      },
      true
    ),
    tool(
      'set_sense_example',
      '按义项 ID 添加或移除显式例句关联。词条与语料必须属于同一门语言，操作不改动分词结果。',
      {
        ...entry,
        senseId: str('词条内的义项 ID。'),
        sentenceId: str('同一语言的语料 ID。'),
        linked: flag('true 添加，false 移除。')
      },
      ['lexemeId', 'senseId', 'sentenceId', 'linked'],
      (a, p, ctx) => {
        const l = get(p, a.lexemeId),
          sense = byId(l.senses, a.senseId, '义项')
        if (byId(p.sentences, a.sentenceId, '语料').languageId !== l.languageId)
          fail('例句与词条必须属于同一门语言。')
        const changed = sense.examples.includes(a.sentenceId) !== a.linked
        if (changed)
          ctx.edit((owner) => {
            const w = get(owner, l.id),
              s = byId(w.senses, a.senseId, '义项')
            if (a.linked) s.examples.push(a.sentenceId)
            else s.examples = s.examples.filter((id) => id !== a.sentenceId)
            w.updatedAt = new Date().toISOString()
          })
        return {
          lexemeId: l.id,
          senseId: sense.id,
          sentenceId: a.sentenceId,
          linked: a.linked,
          changed
        }
      },
      true
    )
  ]
}
