/** 把工具请求翻译为人可以核对的操作清单。这里不执行写入，也不渲染来自请求的 HTML。 */
import type { Project } from '$lib/core/model'
import { etymologyPaths, pathLabel } from '$lib/core/etymologyPaths'
import { documentTextLines } from '$lib/core/documentFormat'
import { notesIn } from '$lib/core/documentNotes'
import { collections, groups, labelOf } from './collections'
import { references } from './recordChanges'
import { isObj, type Obj } from './recordSchema'
import { actionLabel, fieldLabel, valueLabel } from './confirmationLabels'
import { collectionLabel } from './confirmationCollections'
import { importReview } from './exchangeImport'

export interface ReviewLine {
  label: string
  value: string
  before?: string
}
export interface ReviewItem {
  action: string
  name: string
  kind: string
  rows: ReviewLine[]
  warning?: string
}
export interface McpReview {
  project: string
  items: ReviewItem[]
  raw: string
  deleting: boolean
}
type Translate = (key: string, params?: Record<string, string | number>) => string
const direct: Record<string, string> = {
  entry: 'lexemes',
  language: 'languages',
  phrase: 'phrasebook',
  document: 'docs',
  sentence: 'sentences',
  morpheme: 'morphemes',
  script: 'scripts',
  rule_set: 'ruleSets',
  paradigm: 'paradigms'
}
const identityFields = [
  'name',
  'title',
  'lemma',
  'text',
  'form',
  'definition',
  'symbol',
  'char',
  'abbr',
  'from',
  'cluster'
]
function compact(s: string, n = 320): string {
  const value = s.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim()
  return value.length > n ? value.slice(0, n) + '…' : value
}
function content(s: string): string {
  const plain = /<(?:p|div|h[1-6]|table|span|li|article|main)(?:\s|>)/i.test(s)
    ? documentTextLines({ format: 'html', markdown: s.slice(0, 8000) }).join('\n')
    : s
  return compact(
    plain
      .replace(/\n{2,}/g, '\n')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\[(.*?)\]\([^)\n]*\)/g, '$1')
      .replace(/\n{3,}/g, '\n\n')
  )
}
function operation(name: string, args: Obj): Obj | undefined {
  const m = /^(add|create|update|delete|reorder)_(.+)$/.exec(name)
  if (!m) return
  const c =
    m[2] === 'record' ? args.collection : Object.hasOwn(direct, m[2]) ? direct[m[2]] : undefined
  if (!c) return
  const { id, ownerId, ...legacy } = args
  return {
    ...args,
    id,
    ownerId,
    collection: c,
    action: m[1] === 'add' ? 'create' : m[1],
    data: args.data ?? legacy
  }
}

export function buildReview(
  p: Project | null,
  tool: string,
  args: Obj,
  locale: string,
  t: Translate,
  extra: { recentName?: string; languageId?: string | null } = {}
): McpReview {
  const aliases = new Map<string, Obj>(),
    byId = new Map<string, Obj>(),
    virtual = new Map<string, Obj>()
  const rows = new Map<string, Map<unknown, Obj>>()
  function getRow(kind: string, id: unknown, ownerId?: unknown): Obj | undefined {
    if (isObj(id) && typeof id.$ref === 'string') return aliases.get(id.$ref)
    if (typeof id !== 'string' || !p) return
    const c = collections.find((item) => item.name === kind)
    if (!c) return
    const tag = kind + ' ' + String(ownerId ?? '')
    if (!rows.has(tag)) {
      const list = new Map<unknown, Obj>()
      for (const group of groups(p, c, typeof ownerId === 'string' ? ownerId : undefined))
        for (const r of group.rows) {
          list.set(r[c.identity], r)
          if (typeof r.id === 'string') byId.set(r.id, r)
        }
      rows.set(tag, list)
    }
    return virtual.get(tag + ' ' + id) ?? rows.get(tag)?.get(id)
  }
  function resolve(id: string): string {
    if (!id) return 'Default'
    if (!byId.has(id))
      for (const c of collections) {
        if (getRow(c.name, id)) break
      }
    const row = byId.get(id)
    return row ? labelOf(row) || t('mcp.unavailable') : t('mcp.unavailable')
  }
  function amount(n: number): string {
    return t('mcp.items', { n })
  }
  const senseLabels = new Map<string, string>()
  function show(k: string, v: unknown, level = 0): string {
    if (v === null || v === undefined || v === '')
      return v === '' && /folderId$/i.test(k) ? 'Default' : t('common.none')
    if (typeof v === 'boolean') return t(v ? 'common.yes' : 'common.no')
    if (typeof v === 'number') return String(v)
    if (typeof v === 'string') {
      if (k === 'senseIds' && senseLabels.has(v)) return senseLabels.get(v)!
      if (k === 'recentId') return extra.recentName ?? t('mcp.unavailable')
      if (k === 'target' || k === 'collection') return collectionLabel(v, locale)
      if (
        k === 'dataUrl' ||
        (k === 'source' && v.startsWith('data:')) ||
        v.startsWith('data:image/') ||
        /^data:audio\//i.test(v)
      )
        return '≈ ' + Math.ceil((v.length * 0.75) / 1024) + ' KiB'
      if (k === 'markdown' || k === 'replacement' || k === 'expectedText')
        return content(v) || t('common.none')
      if (k === 'languageId' && v === '') return t('common.none')
      if (k === 'id' || (/Ids?$/.test(k) && !['noteId', 'previewId'].includes(k))) return resolve(v)
      return valueLabel(k, v, locale) ?? compact(v)
    }
    if (Array.isArray(v)) {
      if (!v.length) return t('common.none')
      if (level >= 2 || v.length > 10) return amount(v.length)
      return compact(v.map((o) => show(k, o, level + 1)).join('、'))
    }
    if (isObj(v)) {
      // 预览发生在最终字段校验之前，只提取已知字段，不能把请求直接当成合法的工程对象。
      if ((k === 'etymology' || k === 'alternativeEtymologies') && level <= 1) {
        const chain = [
          Array.isArray(v.sources)
            ? v.sources
                .slice(0, 10)
                .map((s) => show('sources', s, 1))
                .join(' + ')
            : '',
          ...(Array.isArray(v.stages)
            ? v.stages
                .slice(0, 10)
                .map((s) => (isObj(s) && typeof s.form === 'string' ? s.form : ''))
            : [])
        ]
          .filter(Boolean)
          .join(' → ')
        const senses = Array.isArray(v.senseIds) ? show('senseIds', v.senseIds) : ''
        return (
          compact(
            [
              typeof v.type === 'string' ? show('type', v.type) : '',
              chain,
              senses,
              typeof v.notes === 'string' ? v.notes : ''
            ]
              .filter(Boolean)
              .join(' · ')
          ) || t('common.none')
        )
      }
      if (typeof v.$ref === 'string')
        return labelOf(aliases.get(v.$ref) ?? {}) || t('mcp.unavailable')
      const entries = Object.entries(v)
      if (!entries.length) return t('common.none')
      if (['name', 'definition', 'translation', 'meaning'].includes(k))
        return compact(entries.map(([, val]) => String(val)).join(' / '))
      if (typeof v.id === 'string' && v.kind) return resolve(v.id)
      if (k === 'recording' && typeof v.name === 'string' && typeof v.dataUrl === 'string')
        return compact(show('name', v.name) + ' · ' + show('dataUrl', v.dataUrl))
      if (labelOf(v)) return compact(labelOf(v))
      if (level >= 2 || entries.length > 8) return amount(entries.length)
      return compact(
        entries
          .map(([key, val]) =>
            [fieldLabel(key, locale), show(key, val, level + 1)].filter(Boolean).join(' ')
          )
          .join(' · ')
      )
    }
    return t('common.none')
  }
  const ignored = new Set(['projectId', 'revision', 'previewId'])
  function lines(data: Obj, previous?: Obj, skip?: string): ReviewLine[] {
    const output: ReviewLine[] = []
    for (const [key, value] of Object.entries(data)) {
      if (ignored.has(key) || key === skip || value === undefined) continue
      const label = fieldLabel(key, locale) ?? t('mcp.other')
      const after = show(key, value)
      let before = previous && Object.hasOwn(previous, key) ? show(key, previous[key]) : undefined
      if (key === 'index' && typeof value === 'number') {
        output.push({ label, value: String(value + 1) })
        continue
      }
      if (before === after) before = undefined
      output.push({ label, value: after, before })
    }
    if (output.length > 20)
      return [
        ...output.slice(0, 20),
        { label: '…', value: t('mcp.more', { n: output.length - 20 }) }
      ]
    return output
  }
  function record(op: Obj): ReviewItem {
    const target = String(op.collection),
      kind = String(op.action),
      create = kind === 'create',
      remove = kind === 'delete'
    const old = create ? undefined : getRow(target, op.id, op.ownerId)
    const data = isObj(op.data) ? op.data : {}
    senseLabels.clear()
    if (target === 'lexemes')
      for (const values of [old?.senses, data.senses]) {
        if (Array.isArray(values))
          for (const sense of values)
            if (isObj(sense) && typeof sense.id === 'string')
              senseLabels.set(sense.id, show('definition', sense.definition))
      }
    const field = identityFields.find((k) => data[k] !== undefined)
    const label = collectionLabel(target, locale)
    const title = create ? labelOf(data) : labelOf(old ?? {})
    const verb = t(
      create ? 'mcp.create' : remove ? 'mcp.remove' : kind === 'reorder' ? 'mcp.move' : 'mcp.change'
    )
    const action = locale.startsWith('zh') || locale === 'ja' ? verb + label : verb + ' · ' + label
    const item: ReviewItem = { kind, action, name: compact(title, 110), rows: [] }
    const owner = op.ownerId
    if (owner)
      item.rows.push({
        label: collectionLabel(collections.find((c) => c.name === target)?.owner ?? '', locale),
        value: show('ownerId', owner)
      })
    if (remove) {
      if (target === 'folders') item.warning = t('mcp.keepFiles')
      else if (p && old && typeof op.id === 'string') {
        const c = collections.find((c) => c.name === target)
        if (c) {
          const refs = references(p, c, op.id, typeof owner === 'string' ? owner : undefined)
          if (refs.count)
            item.warning =
              t('mcp.linked', { n: Number(refs.count) }) +
              (op.onReferences === 'detach' ? ' · ' + t('mcp.cleanup') : '')
        }
      }
      if (old)
        item.rows.push(
          ...lines(
            Object.fromEntries(
              ['languageId', 'folderId', 'gloss', 'translation', 'abbr']
                .filter((k) => old[k])
                .map((k) => [k, old[k]])
            )
          )
        )
    } else if (kind === 'reorder') item.rows = lines({ index: op.index })
    else {
      const before =
        old && target === 'lexemes' && data.definition !== undefined
          ? { ...old, definition: (old.senses as Obj[] | undefined)?.[0]?.definition }
          : old
      item.rows.push(...lines(data, before, create && title ? field : undefined))
      if (Array.isArray(op.unset))
        for (const k of op.unset)
          if (typeof k === 'string')
            item.rows.push({
              label: fieldLabel(k, locale) ?? t('mcp.other'),
              before: show(k, old?.[k]),
              value: t('mcp.clear')
            })
      if (op.index !== undefined) item.rows.push(...lines({ index: op.index }))
      if (
        create &&
        !owner &&
        !data.languageId &&
        extra.languageId &&
        ['lexemes', 'morphemes', 'sentences', 'phrasebook'].includes(target)
      )
        item.rows.unshift(...lines({ languageId: extra.languageId }))
      if (target === 'ruleSets') {
        for (const r of item.rows)
          if (r.label === fieldLabel('text', locale)) {
            r.label = fieldLabel('rules', locale) ?? r.label
            r.value = r.value.replace(/\s+>\s+/g, ' → ')
          }
      }
      if (typeof op.as === 'string') aliases.set(op.as, data)
      if (isObj(op.id) && typeof op.id.$ref === 'string')
        aliases.set(op.id.$ref, { ...old, ...data })
      if (typeof op.id === 'string')
        virtual.set(target + ' ' + String(owner ?? '') + ' ' + op.id, { ...old, ...data })
    }
    return item
  }
  const single = operation(tool, args)
  const items: ReviewItem[] = []
  if (tool === 'apply_changes' && Array.isArray(args.operations)) {
    if (!args.operations.length || args.operations.length > 100)
      throw Error('每次需要 1 到 100 条操作')
    for (const op of args.operations) {
      if (!isObj(op)) throw Error('请输入操作对象')
      items.push(record(op))
    }
  } else if (single) items.push(record(single))
  else {
    const data = { ...args },
      doc = p?.docs.find((d) => d.id === args.docId)
    const row: ReviewItem = {
      kind: 'action',
      action: actionLabel(tool, locale) ?? t('mcp.reviewTitle'),
      name: doc?.title ?? '',
      rows: []
    }
    if (doc) {
      delete data.docId
      if (
        tool === 'edit_document_range' &&
        typeof args.start === 'number' &&
        typeof args.end === 'number'
      ) {
        const old = doc.markdown.slice(args.start, args.end)
        row.rows.push({
          label: fieldLabel('markdown', locale) ?? t('mcp.other'),
          before: old ? content(old) : undefined,
          value: content(String(args.replacement ?? '')) || t('mcp.clear')
        })
        delete data.expectedText
        delete data.replacement
        delete data.start
        delete data.end
      }
      if (tool === 'edit_document_note' && typeof args.noteId === 'string') {
        const note = notesIn(doc).get(args.noteId)
        if (note) {
          row.rows.push({
            label: t(note.kind === 'footnote' ? 'docs.tools.footnote' : 'docs.tools.sidenote'),
            before: note.text,
            value: typeof args.text === 'string' ? compact(args.text) : t('mcp.remove')
          })
          delete data.noteId
          delete data.text
        }
        if (args.action === 'remove') row.kind = 'delete'
      }
    }
    if (tool === 'import_data') {
      const summary = importReview(p, args)
      if (!summary) throw Error(t('mcp.stale'))
      row.name = collectionLabel(String(summary.target), locale)
      delete summary.target
      row.rows = lines(summary)
    } else if (tool === 'update_project_settings') {
      row.rows = [
        ...lines(isObj(args.meta) ? args.meta : {}, p?.meta as unknown as Obj),
        ...lines(isObj(args.settings) ? args.settings : {}, p?.settings as unknown as Obj)
      ]
      if (Array.isArray(args.unset))
        for (const k of args.unset)
          if (typeof k === 'string')
            row.rows.push({ label: fieldLabel(k, locale) ?? t('mcp.other'), value: t('mcp.clear') })
    } else if (tool === 'set_entry_sources' && p) {
      const word = p.lexemes.find((w) => w.id === args.lexemeId)
      const index = typeof args.pathIndex === 'number' ? args.pathIndex : 0
      const path = word && etymologyPaths(word)[index]
      if (!word || !path) throw Error(t('mcp.stale'))
      row.name = compact(word.lemma)
      row.rows.push({
        label: t('evolutionPaths.path', { n: index + 1 }),
        value: compact(pathLabel(p, path, word.lemma)) || t('common.none')
      })
      delete data.lexemeId
      delete data.pathIndex
      row.rows.push(...lines(data, { ...path }))
    } else row.rows.push(...lines(data))
    items.push(row)
  }
  return {
    project: p?.meta.name ?? t('mcp.workspace'),
    items,
    // 即使主动展开技术详情，也不展示一长串录音字节。
    raw: JSON.stringify(
      { tool, arguments: args },
      (_key, value: unknown) =>
        typeof value === 'string' && /^data:audio\//i.test(value) ? show('dataUrl', value) : value,
      2
    ),
    deleting: items.some((x) => x.kind === 'delete')
  }
}
