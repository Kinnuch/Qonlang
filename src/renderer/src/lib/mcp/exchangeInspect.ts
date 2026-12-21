import { etymologyPaths } from '$lib/core/etymologyPaths'
import type { McpToolDef } from './tools'
import type { Etymology, Project } from '$lib/core/model'
import { lexiconStats, morphemeStats, corpusStatsFull } from '$lib/engine/stats'
import { lexiconIssues } from '$lib/core/lexiconIssues'
import { normalizeSentence } from '$lib/core/sentenceDedup'
import {
  compareContext,
  compareGroups,
  correspondences,
  lexemeRef,
  wordPath,
  type RootRef
} from '$lib/core/compare'
import {
  choice,
  languageField,
  languageOf,
  page,
  pageFields,
  schema,
  short,
  targets,
  type Args,
  type Target
} from './exchangeCommon'

function statsTool(): McpToolDef {
  const domains = ['lexemes', 'morphemes', 'sentences'] as const
  return {
    name: 'language_stats',
    description:
      '读取统计面板的词库、语素或语料指标。先看汇总与可查询的 breakdowns，再按分组名称分页读取频次、覆盖、未识别或未使用的记录。',
    inputSchema: schema({
      languageId: languageField,
      target: { type: 'string', enum: domains, description: '统计词条、语素或例句，默认词条。' },
      breakdown: {
        type: 'string',
        description:
          '在 breakdowns 中选一个名称，例如 byPos、byTag、frequency、unresolved 或 unused。'
      },
      categoryId: {
        type: 'string',
        description: '读取 byFeature 时可指定某个维度的 id，查看其全部分组。'
      },
      ...pageFields
    }),
    run: (args, ctx) => {
      const p = ctx.project()
      const lang = languageOf(p, ctx, args)
      const target = choice(args.target === undefined ? 'lexemes' : args.target, domains, 'target')
      const data =
        target === 'lexemes'
          ? lexiconStats(p, lang.id)
          : target === 'morphemes'
            ? morphemeStats(p, lang.id)
            : corpusStatsFull(p, lang.id)
      const summary: Args = {}
      const lists = new Map<string, unknown[]>()
      for (const [key, value] of Object.entries(data)) {
        if (Array.isArray(value)) lists.set(key, value)
        else summary[key] = value
      }
      if (args.categoryId !== undefined && args.breakdown !== 'byFeature')
        throw new Error('categoryId 只用于 byFeature 分组。')
      const breakdowns = Object.fromEntries([...lists].map(([key, list]) => [key, list.length]))
      const base = { target, languageId: lang.id, summary, breakdowns }
      if (args.breakdown === undefined) return base
      const key = choice(args.breakdown, [...lists.keys()], 'breakdown')
      let values = lists.get(key)!
      if (key === 'byFeature' && 'byFeature' in data) {
        if (args.categoryId !== undefined) {
          const hit = data.byFeature.find((f) => f.categoryId === args.categoryId)
          if (!hit) throw new Error('没有对应的语法维度数据。')
          values = hit.buckets
        } else
          values = data.byFeature.map((f) => ({
            categoryId: f.categoryId,
            category: f.category,
            count: f.buckets.length
          }))
      }
      const batch = page(values, args)
      return {
        ...base,
        breakdown: key,
        ...batch,
        items: batch.items.map((value) =>
          typeof value === 'string'
            ? short(value, 400)
            : Object.fromEntries(
                Object.entries(value as Args).map(([k, v]) => [
                  k,
                  typeof v === 'string' ? short(v, 400) : v
                ])
              )
        )
      }
    }
  }
}

const kinds = [
  'noDefinition',
  'duplicate',
  'noMeaning',
  'noGloss',
  'noTranslation',
  'unanalyzed',
  'unresolved',
  'brokenReference',
  'empty'
] as const
type Kind = (typeof kinds)[number]
interface Issue {
  target: Target
  id: string
  label: string
  kind: Kind
  detail?: string
}

function dataIssues(p: Project, languageId: string, target: 'all' | Target): Issue[] {
  const out: Issue[] = []
  const has = (key: Target): boolean => target === 'all' || target === key
  const lexemes = new Set(p.lexemes.map((l) => l.id))
  const morphemes = new Set(p.morphemes.map((m) => m.id))
  const pos = new Set(p.posList.map((x) => x.id))
  const sentences = new Set(p.sentences.map((x) => x.id))
  const paradigms = new Set(p.paradigms.map((x) => x.id))
  const brokenSource = (e: Etymology): boolean =>
    e.sources.some((s) =>
      s.kind === 'lexeme' ? !lexemes.has(s.id) : s.kind === 'morpheme' && !morphemes.has(s.id)
    )
  const add = (target: Target, id: string, label: string, kind: Kind, detail?: string): void => {
    out.push({ target, id, label: short(label), kind, ...(detail ? { detail } : {}) })
  }
  if (has('lexemes')) {
    const words = p.lexemes.filter((l) => l.languageId === languageId)
    for (const issue of lexiconIssues(words))
      add('lexemes', issue.lexemeId, issue.lemma, issue.kind)
    for (const l of words) {
      if (!l.lemma.trim()) add('lexemes', l.id, l.lemma, 'empty')
      if (
        etymologyPaths(l).some(
          (path) =>
            brokenSource(path) || path.senseIds?.some((id) => !l.senses.some((s) => s.id === id))
        ) ||
        l.relations.some((r) => !lexemes.has(r.lexemeId)) ||
        (l.posId && !pos.has(l.posId)) ||
        (l.paradigmId && !paradigms.has(l.paradigmId)) ||
        l.senses.some(
          (s) => (s.posId && !pos.has(s.posId)) || s.examples.some((id) => !sentences.has(id))
        ) ||
        Object.values(l.morphemeBindings ?? {}).some((id) => !morphemes.has(id))
      )
        add('lexemes', l.id, l.lemma, 'brokenReference')
    }
  }
  // 使用与统计面板、表格导入一致的去重口径。
  function duplicates<T>(rows: T[], key: (row: T) => string, report: (row: T) => void): void {
    const counts = new Map<string, number>()
    for (const item of rows) {
      const k = key(item)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    for (const item of rows) if (counts.get(key(item))! > 1) report(item)
  }
  if (has('morphemes')) {
    const rows = p.morphemes.filter((m) => m.languageId === languageId)
    duplicates(
      rows.filter((m) => m.form.trim()),
      (m) => m.type + ':' + m.form.trim().toLowerCase(),
      (m) => add('morphemes', m.id, m.form, 'duplicate')
    )
    for (const m of rows) {
      if (!m.form.trim()) add('morphemes', m.id, m.form, 'empty')
      if (!m.gloss.trim()) add('morphemes', m.id, m.form, 'noGloss')
      if (!Object.values(m.meaning).some((x) => x.trim()))
        add('morphemes', m.id, m.form, 'noMeaning')
      if (brokenSource(m.etymology)) add('morphemes', m.id, m.form, 'brokenReference')
    }
  }
  for (const key of ['sentences', 'phrasebook'] as const) {
    if (!has(key)) continue
    const rows = p[key].filter((x) => x.languageId === languageId)
    duplicates(
      rows.filter((x) => x.text.trim()),
      (x) =>
        JSON.stringify([
          'sourceOrthographyId' in x ? (x.sourceOrthographyId ?? '') : '',
          normalizeSentence(x.text)
        ]),
      (x) => add(key, x.id, x.text, 'duplicate')
    )
    for (const x of rows) {
      if (!x.text.trim()) add(key, x.id, x.text, 'empty')
      if (!Object.values(x.translation).some((v) => v.trim()))
        add(key, x.id, x.text, 'noTranslation')
      if (key === 'sentences' && !x.tokens?.length) add(key, x.id, x.text, 'unanalyzed')
      const unresolved = x.tokens?.filter(
        (t) => !t.analyses[t.chosen] || t.analyses[t.chosen].morphs.some((m) => m.gloss === '?')
      )
      if (unresolved?.length)
        add(
          key,
          x.id,
          x.text,
          'unresolved',
          short(
            unresolved
              .slice(0, 10)
              .map((t) => t.surface)
              .join(' ')
          )
        )
      if (
        x.tokens?.some((t) =>
          t.analyses.some(
            (a) =>
              (a.lexemeId && !lexemes.has(a.lexemeId)) ||
              a.morphs.some(
                (m) =>
                  (m.morphemeId && !morphemes.has(m.morphemeId)) ||
                  (m.lexemeId && !lexemes.has(m.lexemeId))
              )
          )
        )
      )
        add(key, x.id, x.text, 'brokenReference')
    }
  }
  if (has('docs'))
    for (const doc of p.docs)
      if (doc.languageId === languageId && (!doc.title.trim() || !doc.markdown.trim()))
        add('docs', doc.id, doc.title, 'empty')
  return out
}

function checkTool(): McpToolDef {
  return {
    name: 'check_data',
    description:
      '按语言检查重复记录、缺释义、缺译文、空内容、未分析例句、未认出词和部分无效引用。每项附记录 id，供逐条核对，不自动改动或合并。',
    inputSchema: schema({
      languageId: languageField,
      target: {
        type: 'string',
        enum: ['all', ...targets],
        description: '指定记录种类，默认 all。'
      },
      kind: { type: 'string', enum: kinds, description: '只返回这一类提示，省略时返回所有提示。' },
      ...pageFields
    }),
    run: (args, ctx) => {
      const p = ctx.project()
      const lang = languageOf(p, ctx, args)
      const target = choice(
        args.target === undefined ? 'all' : args.target,
        ['all', ...targets] as const,
        'target'
      )
      const kind = args.kind === undefined ? undefined : choice(args.kind, kinds, 'kind')
      const issues = dataIssues(p, lang.id, target)
      const counts: Partial<Record<Kind, number>> = {}
      for (const issue of issues) counts[issue.kind] = (counts[issue.kind] ?? 0) + 1
      return {
        languageId: lang.id,
        target,
        counts,
        ...page(kind ? issues.filter((i) => i.kind === kind) : issues, args)
      }
    }
  }
}

function compareTool(): McpToolDef {
  const brief = (ref: RootRef): RootRef => ({
    ...ref,
    label: short(ref.label),
    languageName: short(ref.languageName),
    gloss: short(ref.gloss)
  })
  return {
    name: 'compare_cognates',
    description:
      '按工程中已记录的词源查找同源词。先列同源组，再传 rootKey 查看词源路径、构成和按拼写对齐的对应位置。沿用关系图的上限，最多 12 组、每组 40 词。',
    inputSchema: schema(
      {
        lexemeId: { type: 'string', description: '中心词条 id。' },
        rootKey: { type: 'string', description: '同源组返回的 root.key。指定后列本组成员。' },
        ...pageFields
      },
      ['lexemeId']
    ),
    run: (args, ctx) => {
      const p = ctx.project()
      const center = p.lexemes.find((l) => l.id === args.lexemeId)
      if (!center) throw new Error('找不到中心词条，请核对 lexemeId。')
      const comp = compareContext(p, p.settings.glossLanguages)
      const groups = compareGroups(comp, center)
      if (args.rootKey === undefined)
        return {
          lexemeId: center.id,
          groups: groups.map((g) => ({
            root: brief(g.root),
            depth: g.depth,
            total: g.total,
            available: g.lexemes.length,
            languageCount: g.languageCount
          }))
        }
      const group = groups.find((g) => g.root.key === args.rootKey)
      if (!group) throw new Error('没有对应的同源组，请使用上次返回的 root.key。')
      const batch = page(group.lexemes, args)
      // 逐字对齐要建立二维编辑距离表，过长的形式只展示词源。
      const align =
        group.root.label.length <= 160 && batch.items.every((l) => l.lemma.length <= 160)
      return {
        lexemeId: center.id,
        root: brief(group.root),
        groupTotal: group.total,
        ...batch,
        items: batch.items.map((l) => {
          const path = wordPath(comp, l, group.root.key)
          return {
            word: brief(lexemeRef(comp, l)),
            steps: path.steps.slice(0, 8).map((s) => ({
              from: short(s.from.form),
              to: short(s.to.label),
              type: short(s.type)
            })),
            components: path.components
              .slice(0, 8)
              .map((c) => ({ at: short(c.at), form: short(c.ref.label), kind: c.ref.kind }))
          }
        }),
        correspondences: align
          ? correspondences(
              group.root.label,
              batch.items.map((l) => ({ id: l.id, form: l.lemma }))
            )
          : null
      }
    }
  }
}

export function inspectionTools(): McpToolDef[] {
  return [statsTool(), checkTool(), compareTool()]
}
