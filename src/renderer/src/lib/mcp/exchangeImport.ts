import { etymologyPaths } from '$lib/core/etymologyPaths'
import type { McpContext, McpToolDef } from './tools'
import type { Language, Project } from '$lib/core/model'
import { newId } from '$lib/core/factory'
import { importDocumentSource } from '$lib/core/documentImport'
import { safeDocumentHtml } from '$lib/core/documentFormat'
import { stripTextBom } from '$lib/core/textLines'
import {
  applyCsvImport,
  defaultMapping,
  guessMapping,
  LEXEME_FIELDS,
  MORPHEME_FIELDS,
  type FieldSpec
} from '$lib/importers/csvImport'
import {
  guessColumns,
  importPhraseRecords,
  importPhrasesJson,
  importSentenceRecords,
  importSentencesJson,
  phraseFields,
  phraseRecord,
  rowsToRecords,
  sentenceFields,
  sentenceRecord
} from '$lib/importers/corpusIO'
import { PREVIEW_LIMIT, scratchProject } from '$lib/importers/preview'
import { parseTableText } from '$lib/importers/tableText'
import {
  choice,
  languageField,
  languageOf,
  schema,
  short,
  targetField,
  targets,
  type Args,
  type Target
} from './exchangeCommon'

const MAX_TEXT = 256000
const MAX_ROWS = 500
const MAX_COLUMNS = 80
const formats = ['csv', 'tsv', 'lines', 'json'] as const
const badKey = (s: string): boolean => ['__proto__', 'constructor', 'prototype'].includes(s)
function flag(args: Args, key: string, fallback = false): boolean {
  const v = args[key]
  if (v === undefined) return fallback
  if (typeof v !== 'boolean') throw new Error(key + ' 应为布尔值。')
  return v
}

/** 不缓存工程副本。预览只暂存已校验的输入，写入前在当前数据上重新计算，拒绝过期和重复提交。 */
interface Pending {
  languageId: string
  target: Target
  updatedAt: string
  revision: string
  expires: number
  input: string
  confirmation: string
  created: number
  updated: number
}
const previews = new WeakMap<Project, Map<string, Pending>>()
interface Prepared {
  created: number
  updated?: number
  skipped: number
  columns?: unknown[]
  sample: unknown[]
  details?: Args
  ids: string[]
  apply: (p: Project) => void
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(stripTextBom(text), (key, value: unknown) => {
      if (badKey(key)) throw new Error()
      return value
    })
  } catch {
    throw new Error('请提供有效的 JSON 数据，不能包含原型属性。')
  }
}

function documents(raw: unknown, lang: Language): Prepared {
  if (!Array.isArray(raw) || !raw.length || raw.length > 40)
    throw new Error('一次请提供 1 到 40 篇文档。')
  const names = new Set<string>()
  const group = raw.length > 1 ? newId() : undefined
  let length = 0
  const docs = raw.map((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).some((k) => k !== 'name' && k !== 'content')
    )
      throw new Error('每篇文档只能提供 name 和 content。')
    const { name, content } = item as Args
    if (
      typeof name !== 'string' ||
      name.length > 180 ||
      !/^[^/\\:*?"<>|\p{Cc}]+\.(?:md|markdown|html?|tex|latex)$/iu.test(name) ||
      names.has(name.toLowerCase())
    )
      throw new Error('请提供不重复的 Markdown、HTML 或 LaTeX 文件名，不含路径。')
    names.add(name.toLowerCase())
    if (typeof content !== 'string' || !content.trim() || (length += content.length) > MAX_TEXT)
      throw new Error('文档内容不能为空，合计最多 ' + MAX_TEXT + ' 个字符。')
    const doc = importDocumentSource(name, content, lang.id)
    doc.sourcePath = name
    if (group) doc.importGroup = group
    if (doc.format === 'html') {
      // 只接收静态正文。去掉可执行标签、事件、网络资源和外部样式。
      doc.markdown = safeDocumentHtml(doc.markdown, { keepSource: true })
      delete doc.css
    }
    if (!doc.markdown.trim()) throw new Error('文档没有可导入的正文。')
    return doc
  })
  return {
    created: docs.length,
    skipped: 0,
    ids: docs.map((d) => d.id),
    sample: docs
      .slice(0, PREVIEW_LIMIT)
      .map((d) => ({ title: short(d.title), format: d.format, content: short(d.markdown, 500) })),
    apply: (p) => p.docs.push(...docs)
  }
}

/** 字段用「类型:参数」书写，避免把任意对象透传给导入器。 */
function wordField(label: string, key: string, target: 'lexemes' | 'morphemes'): FieldSpec {
  const [kind, ...rest] = label.trim().split(':')
  const value = rest.join(':').trim()
  const allowed = target === 'lexemes' ? LEXEME_FIELDS : MORPHEME_FIELDS
  const field = choice(kind || 'ignore', allowed, 'columns')
  if (badKey(value)) throw new Error('列名不能使用原型属性。')
  switch (field) {
    case 'definition': {
      if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(value || key))
        throw new Error('请用 definition:语言代码 指定释义语言。')
      return { kind: field, lang: value || key }
    }
    case 'notes':
    case 'etymologyStage':
      return { kind: field, label: value }
    case 'protoForm':
      return { kind: field, language: value }
    case 'pronunciation':
      return { kind: field, orthography: value }
    case 'scriptForm':
      return { kind: field, script: value }
    case 'stem':
    case 'custom':
    case 'form':
    case 'feature':
    case 'relation': {
      if (!value) throw new Error('请指定 ' + field + ' 的参数。')
      if (field === 'form') return { kind: field, slot: value }
      if (field === 'feature') return { kind: field, category: value }
      if (field === 'relation') return { kind: field, relKind: value }
      return { kind: field, name: value }
    }
    default:
      if (value) throw new Error(field + ' 列不接受附加参数。')
      return { kind: field }
  }
}

function wordTable(
  p: Project,
  lang: Language,
  target: 'lexemes' | 'morphemes',
  args: Args,
  rows: string[][],
  header: boolean,
  width: number,
  labels?: string[]
): Prepared {
  let mapping = defaultMapping(lang.id, width)
  mapping.target = target
  mapping.hasHeader = header
  mapping.splitSenses = flag(args, 'splitSenses', true)
  mapping.splitProtoArrow = flag(args, 'splitProtoArrow')
  mapping.automaticIpa = flag(args, 'automaticIpa')
  mapping.overwriteExisting = flag(args, 'overwriteExisting')
  if (target === 'morphemes' && (mapping.overwriteExisting || mapping.automaticIpa))
    throw new Error('只有词条支持覆盖和自动发音。')
  const key = p.settings.glossLanguages[0] ?? 'en'
  if (labels) mapping.columns = labels.map((label) => wordField(label, key, target))
  else if (header) {
    mapping = guessMapping(rows[0], mapping, p.customFields)
    const allowed = target === 'lexemes' ? LEXEME_FIELDS : MORPHEME_FIELDS
    mapping.columns = mapping.columns.map((col, i) => {
      if (
        col.kind === 'definition' &&
        /^(meaning|definition|释义|含义|意思|意义|定义)$/i.test(rows[0][i].trim())
      )
        return { kind: 'definition', lang: key }
      return allowed.includes(col.kind) ? col : { kind: 'ignore' }
    })
  } else {
    mapping.columns[0] = { kind: 'lemma' }
    if (width > 1)
      mapping.columns[1] =
        target === 'lexemes' ? { kind: 'definition', lang: key } : { kind: 'gloss' }
  }
  if (mapping.columns.filter((c) => c.kind === 'lemma').length !== 1)
    throw new Error('需要一列且仅一列词头或语素形式，请在 columns 中指定 lemma。')
  // 不让表内的语言列把操作静默转到其它语言。
  mapping.columns.forEach((c, i) => {
    if (c.kind !== 'language') return
    for (const row of rows.slice(Number(header))) {
      const value = row[i]?.trim()
      if (
        value &&
        value !== lang.id &&
        ![lang.name, lang.abbr].some((s) => s.toLowerCase() === value.toLowerCase())
      )
        throw new Error('表格中出现了其它语言，请按语言分批导入。')
    }
    mapping.columns[i] = { kind: 'ignore' }
  })
  const scratch = scratchProject(p)
  // 检查同形项与词源须保留现有记录。导入同反义词时还会向旧词条补反向关系。
  const relations = mapping.columns.some((c) => c.kind === 'relation')
  scratch.lexemes = relations
    ? p.lexemes.map((l) => ({ ...l, relations: [...l.relations] }))
    : [...p.lexemes]
  const previous = [...scratch.lexemes]
  scratch.morphemes = [...p.morphemes]
  const report = applyCsvImport(scratch, rows, mapping)
  const changed = scratch.lexemes.flatMap((l, i) =>
    i < previous.length &&
    (l !== previous[i] || l.relations.length !== p.lexemes[i].relations.length)
      ? [i]
      : []
  )
  const words = scratch.lexemes.slice(p.lexemes.length)
  const morphs = scratch.morphemes.slice(p.morphemes.length)
  const imported = [
    ...words,
    ...changed.filter((i) => previous[i] !== scratch.lexemes[i]).map((i) => scratch.lexemes[i]),
    ...morphs
  ]
  const details: Args = {}
  for (const [name, value] of Object.entries(report))
    if (Array.isArray(value) && value.length)
      details[name] = {
        total: value.length,
        items: value.slice(0, 20).map((x) => short(String(x)))
      }
  const sample = imported.slice(0, PREVIEW_LIMIT).map((item) =>
    'lemma' in item
      ? {
          lemma: short(item.lemma),
          definition: item.senses
            .slice(0, 4)
            .map((s) => short(Object.values(s.definition).join(' / '))),
          tags: item.tags.slice(0, 10).map((t) => short(t)),
          notes: short(item.notes),
          pos: short(
            Object.values(scratch.posList.find((pos) => pos.id === item.posId)?.name ?? {}).join(
              ' / '
            )
          ),
          ipa: Object.values(item.pronunciations)
            .slice(0, 5)
            .map((x) => short(x.ipa)),
          relations: item.relations.length,
          sources: etymologyPaths(item).reduce((sum, path) => sum + path.sources.length, 0)
        }
      : {
          form: short(item.form),
          type: item.type,
          gloss: short(item.gloss),
          meaning: short(Object.values(item.meaning).join(' / '))
        }
  )
  return {
    created: report.created,
    updated: report.updated,
    skipped: report.skipped,
    details,
    columns: mapping.columns,
    sample,
    ids: imported.map((x) => x.id),
    apply: (project) => {
      // 只提交导入器涉及的字段，保留其它对象及其界面引用。
      for (const i of changed) project.lexemes[i] = scratch.lexemes[i]
      project.lexemes.push(...words)
      project.morphemes.push(...morphs)
      project.posList.push(...scratch.posList.slice(project.posList.length))
      project.customFields.push(...scratch.customFields.slice(project.customFields.length))
      project.categories.forEach((c, i) =>
        c.values.push(...scratch.categories[i].values.slice(c.values.length))
      )
      project.categories.push(...scratch.categories.slice(project.categories.length))
      project.languages.forEach((l, i) =>
        l.dialects.push(...scratch.languages[i].dialects.slice(l.dialects.length))
      )
    }
  }
}

function prepare(p: Project, lang: Language, target: Target, args: Args): Prepared {
  const format = choice(
    args.format === undefined ? (target === 'docs' ? 'json' : 'csv') : args.format,
    formats,
    'format'
  )
  const text = args.text
  if (text !== undefined && (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT))
    throw new Error('请提供非空文本，一次最多 ' + MAX_TEXT + ' 个字符。')
  if (target === 'docs') {
    if (
      format !== 'json' ||
      args.columns !== undefined ||
      args.hasHeader !== undefined ||
      (text === undefined) === (args.documents === undefined)
    )
      throw new Error('请用 documents 或 JSON 文本提供文档，二选一。')
    return documents(typeof text === 'string' ? parseJson(text) : args.documents, lang)
  }
  if (typeof text !== 'string' || args.documents !== undefined)
    throw new Error('请用 text 传入待导入的内容。')
  const scratch = { ...p, sentences: [...p.sentences], phrasebook: [...p.phrasebook] }
  let columns: string[] | undefined
  let rows: string[][] = []
  let inputCount = 0
  const isWords = target === 'lexemes' || target === 'morphemes'
  if (format === 'json') {
    if (isWords || args.columns !== undefined || args.hasHeader !== undefined)
      throw new Error('JSON 仅支持千语集语料、短语和文档，不使用表格列设置。')
    const bundle = parseJson(text)
    const items =
      bundle && typeof bundle === 'object'
        ? (bundle as Args)[target === 'sentences' ? 'sentences' : 'phrases']
        : undefined
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > MAX_ROWS ||
      items.some((x) => !x || typeof x !== 'object' || Array.isArray(x))
    )
      throw new Error('JSON 应包含 1 到 ' + MAX_ROWS + ' 条千语集记录。')
    inputCount = items.length
  } else {
    rows = parseTableText(text, format === 'lines' ? 'line' : format === 'csv' ? ',' : '\t').rows
    const header = flag(args, 'hasHeader', format !== 'lines')
    inputCount = rows.length - Number(header)
    if (inputCount < 1 || inputCount > MAX_ROWS || rows.some((row) => row.length > MAX_COLUMNS))
      throw new Error('一次请提供 1 到 ' + MAX_ROWS + ' 行数据，最多 ' + MAX_COLUMNS + ' 列。')
    const width = Math.max(...rows.map((row) => row.length))
    if (header && rows[0].length !== width)
      throw new Error('表头缺少列，请检查分隔符和每行的列数。')
    if (args.columns !== undefined) {
      if (
        !Array.isArray(args.columns) ||
        args.columns.length !== width ||
        args.columns.some((c) => typeof c !== 'string' || c.length > 160)
      )
        throw new Error('columns 请为每一列提供一个字段名，忽略的列用空字符串。')
      columns = args.columns as string[]
    }
    if (isWords) return wordTable(p, lang, target, args, rows, header, width, columns)
    const fields = (target === 'sentences' ? sentenceFields : phraseFields)(
      p.settings.glossLanguages,
      lang
    )
    const keys = fields.map((f) => f.key)
    columns ??= guessColumns(header ? rows[0] : null, fields, width)
    if (columns.some((c) => c && !keys.includes(c)) || !columns.includes('text'))
      throw new Error('需要原文列 text。可用字段为 ' + keys.join('、') + '。')
    const records = rowsToRecords(header ? rows.slice(1) : rows, columns, header ? rows[0] : null)
    if (target === 'sentences') importSentenceRecords(scratch, lang.id, records)
    else importPhraseRecords(scratch, lang.id, records)
  }
  if (
    format === 'json' &&
    !(target === 'sentences' ? importSentencesJson : importPhrasesJson)(scratch, lang.id, text)
  )
    throw new Error('JSON 格式与导入目标不符，请使用千语集导出的语料或短语 JSON。')
  const sentences = scratch.sentences.slice(0, scratch.sentences.length - p.sentences.length)
  const phrases = scratch.phrasebook.slice(0, scratch.phrasebook.length - p.phrasebook.length)
  const ids = [...sentences, ...phrases].map((x) => x.id)
  const sample = [
    ...sentences.slice(0, PREVIEW_LIMIT).map(sentenceRecord),
    ...phrases.slice(0, PREVIEW_LIMIT).map(phraseRecord)
  ].map((r) =>
    Object.fromEntries(
      Object.entries(r)
        .slice(0, 15)
        .map(([k, v]) => [short(k, 80), short(v)])
    )
  )
  return {
    created: ids.length,
    skipped: inputCount - ids.length,
    ids,
    columns,
    sample,
    apply: (project) => {
      if (sentences.length) project.sentences.unshift(...sentences)
      if (phrases.length) project.phrasebook.unshift(...phrases)
    }
  }
}

const properties = {
  target: targetField,
  languageId: languageField,
  format: {
    type: 'string',
    enum: formats,
    description:
      '默认 csv。词条、语素、例句、短语可用 csv、tsv、lines。例句和短语也支持千语集导出的 json，文档仅支持 json。'
  },
  text: {
    type: 'string',
    maxLength: MAX_TEXT,
    description:
      '直接传入内容，最多 256000 个字符，表格或 JSON 最多 500 条。文档可用 name、content 对象的 JSON 数组。'
  },
  documents: {
    type: 'array',
    minItems: 1,
    maxItems: 40,
    items: schema(
      {
        name: {
          type: 'string',
          maxLength: 180,
          description: '不含路径的文件名，扩展名为 md、markdown、htm 或 html。'
        },
        content: { type: 'string', description: 'Markdown 或静态 HTML 正文。' }
      },
      ['name', 'content']
    ),
    description: '也可直接传入 1 到 40 篇文档，合计最多 256000 个字符。HTML 仅保留安全正文。'
  },
  hasHeader: { type: 'boolean', description: '首行是表头，csv 和 tsv 默认是，lines 默认否。' },
  columns: {
    type: 'array',
    items: { type: 'string' },
    maxItems: MAX_COLUMNS,
    description:
      '每列一个字段，空串表示忽略。省略时自动识别。词条和语素用 lemma、definition:en、pos、gloss、morphemeType、tags、notes、protoForm:来源语言、feature:维度、form:槽、stem:名、custom:名、relation:关系、pronunciation:正字法、scriptForm:文字等。例句和短语用 text、tr:en、tags、source、notes、extra、category、variants 等对应字段。'
  },
  splitSenses: { type: 'boolean', description: '词条按分号拆分义项，默认是。' },
  splitProtoArrow: { type: 'boolean', description: '把词头中的 > 左侧作为原始形，默认否。' },
  automaticIpa: { type: 'boolean', description: '词条按正字法自动生成发音，默认否。' },
  overwriteExisting: {
    type: 'boolean',
    description: '词条仅在词头和指定词类唯一匹配时合并非空字段，默认否。歧义项另建并报告。'
  }
}

function preview(args: Args, ctx: McpContext): Args {
  const project = ctx.project()
  const target = choice(args.target, targets, 'target')
  const lang = languageOf(project, ctx, args)
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(properties, key)) throw new Error('无法识别导入参数 ' + key + '。')
    if (
      target !== 'lexemes' &&
      target !== 'morphemes' &&
      ['overwriteExisting', 'automaticIpa', 'splitProtoArrow', 'splitSenses'].includes(key)
    )
      throw new Error(key + ' 仅用于词表导入。')
  }
  const result = prepare(project, lang, target, args)
  const previewsForProject = previews.get(project) ?? new Map<string, Pending>()
  const now = Date.now()
  for (const [id, pending] of previewsForProject)
    if (pending.expires <= now) previewsForProject.delete(id)
  const { sample, columns, created, skipped, updated = 0, details } = result
  const previewId = created || updated ? newId() : null
  if (previewId) {
    while (previewsForProject.size >= 4)
      previewsForProject.delete(previewsForProject.keys().next().value!)
    previewsForProject.set(previewId, {
      target,
      languageId: lang.id,
      updatedAt: project.meta.updatedAt,
      revision: ctx.revision?.() ?? project.meta.updatedAt,
      expires: now + 600000,
      input: JSON.stringify(args),
      confirmation: JSON.stringify({ created, updated, skipped, sample: sample.slice(0, 3) }),
      created,
      updated
    })
    previews.set(project, previewsForProject)
  }
  return {
    target,
    languageId: lang.id,
    previewId,
    created,
    updated,
    skipped,
    columns,
    sample,
    details
  }
}

/** 写入前的确认框展示真实预览摘要，不能由调用方用别的内容替代。 */
export function importReview(
  project: Project | null,
  args: Args
): Record<string, unknown> | undefined {
  if (!project || typeof args.previewId !== 'string') return
  const item = previews.get(project)?.get(args.previewId)
  if (
    !item ||
    item.updatedAt !== project.meta.updatedAt ||
    item.expires <= Date.now() ||
    item.languageId !== args.languageId ||
    item.target !== args.target
  )
    return
  return { target: item.target, languageId: item.languageId, ...JSON.parse(item.confirmation) }
}
export function importConfirmation(project: Project | null, args: Args): string {
  const review = importReview(project, args)
  return short(JSON.stringify(review ?? args), review ? 1200 : 600)
}

export function importTools(): McpToolDef[] {
  return [
    {
      name: 'preview_import',
      description:
        '试导入词条、语素、例句、短语或文档，返回列映射、最多 8 条样例和统计，不改工程。核对后用 import_data 提交。同一工程保留最近 4 份预览，有效期 10 分钟。',
      inputSchema: schema(properties, ['target']),
      run: preview
    },
    {
      name: 'import_data',
      write: true,
      description:
        '提交一份已核对的 preview_import 预览。仅作用于预览时的工程和语言，数据变化或重复提交时请重新预览。',
      inputSchema: schema(
        {
          target: targetField,
          previewId: { type: 'string', description: 'preview_import 返回的一次性预览 id。' },
          languageId: { type: 'string', description: '预览返回的语言 id。' }
        },
        ['previewId', 'target', 'languageId']
      ),
      run: (args, ctx) => {
        const p = ctx.project()
        const pending = previews.get(p)
        const id = args.previewId
        if (
          typeof id !== 'string' ||
          Object.keys(args).some((key) => !['previewId', 'target', 'languageId'].includes(key))
        )
          throw new Error('请只提供预览返回的 previewId、target 和 languageId。')
        const item = pending?.get(id)
        if (
          !item ||
          item.expires <= Date.now() ||
          item.updatedAt !== p.meta.updatedAt ||
          item.revision !== (ctx.revision?.() ?? p.meta.updatedAt) ||
          item.languageId !== args.languageId ||
          item.target !== args.target
        )
          throw new Error('找不到对应的有效预览，请重新调用 preview_import。')
        const lang = p.languages.find((l) => l.id === item.languageId)
        if (!lang) throw new Error('目标语言已失效，请重新预览。')
        const result = prepare(p, lang, item.target, JSON.parse(item.input))
        if (result.created !== item.created || (result.updated ?? 0) !== item.updated)
          throw new Error('工程数据已变化，请重新预览。')
        ctx.edit((project) => {
          if (project !== p) throw new Error('工程已切换，请重新预览。')
          result.apply(project)
        })
        previews.delete(p)
        return {
          target: item.target,
          languageId: lang.id,
          created: result.created,
          updated: result.updated ?? 0,
          skipped: result.skipped,
          ids: result.ids
        }
      }
    }
  ]
}
