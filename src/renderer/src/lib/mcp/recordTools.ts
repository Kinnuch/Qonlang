import type { McpToolDef, McpContext } from './tools'
import type { Project } from '$lib/core/model'
import {
  type Collection,
  collections,
  collection,
  groups,
  locate,
  labelOf,
  ownerFor
} from './collections'
import { applyChanges, checkVersion, references, syncDraft } from './recordChanges'
import { projectIssues } from './recordChecks'
import {
  clone,
  integer,
  isObj,
  mergeFields,
  object,
  recordSchema,
  safeInput,
  safeKey,
  schema,
  shape,
  strictKeys,
  stringField as str,
  text,
  validateField,
  type Obj
} from './recordSchema'

const kinds = {
  description: '集合名。用 list_collections 查看上级、字段和稳定键。',
  type: 'string',
  enum: collections.map((c) => c.name)
}
const identity = {
  id: str('记录 ID。缩写表使用 abbr，多合字母使用 from。'),
  ownerId: str('子集合所属上级的 ID，例如字形的文字系统 ID。')
}
const guard = {
  projectId: str('可选。只在当前工程 ID 一致时写入。'),
  revision: str('可选。使用最近读取结果中的 revision，防止覆盖别人后续的修改。')
}
const index = { type: 'integer', minimum: 0, description: '目标顺序下标，从 0 开始。' }
const fieldList = (description: string): Obj => ({
  type: 'array',
  items: { type: 'string' },
  description
})
const paging = {
  offset: { type: 'integer', minimum: 0, description: '跳过的记录数，从 0 开始。' },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 100,
    description: '每页记录数，默认 30，最多 100。'
  }
}
const filter = {
  ownerId: identity.ownerId,
  languageId: str('筛选所属语言，使用 ID。'),
  folderId: str('精确筛选目录，空字符串代表 Default。'),
  query: str('按名称、正文、释义、标签或备注搜索，不区分大小写。'),
  where: {
    type: 'object',
    description: '顶层简单字段的等值条件，如 {"favorite":true,"posId":"…"}。'
  },
  ...paging
}
const data = {
  type: 'object',
  description:
    '字段对象，先用 describe_collection 查看模型、默认值及示例。对象递归合并，数组整组替换，ID 和时间自动生成。'
}
const replaceFields = fieldList('完全替换而不合并的对象字段名，例如 forms。')
const unset = fieldList('需要移除的可选字段名，不能移除必填字段。')
const onReferences = {
  type: 'string',
  enum: ['reject', 'detach'],
  description:
    '默认拒绝被引用的删除。detach 可清理词条、语素、例句的结构化引用，文档原文留作失效链接。其它未解除的强关联仍会阻止删除。'
}
const linkId = (field: Obj): Obj => ({
  description: field.description,
  anyOf: [{ type: 'string' }, schema({ $ref: str('本批次上一步操作的别名') }, ['$ref'])]
})
const ops = {
  type: 'array',
  minItems: 1,
  maxItems: 100,
  description: '按顺序执行的记录操作。创建时可用 as 命名，后续可用 {"$ref":"别名"} 引用新 ID。',
  items: schema(
    {
      action: {
        type: 'string',
        enum: ['create', 'update', 'delete', 'reorder'],
        description: '操作种类'
      },
      collection: kinds,
      id: linkId(identity.id),
      ownerId: linkId(identity.ownerId),
      data,
      replaceFields,
      unset,
      onReferences,
      index,
      as: str('新记录在本次批量操作中的临时别名。')
    },
    ['action', 'collection']
  )
}
const revision = (ctx: McpContext): string => ctx.revision?.() ?? ctx.project().meta.updatedAt
const pageInfo = (ctx: McpContext): Obj => ({
  projectId: ctx.project().meta.id,
  revision: revision(ctx)
})
function brief(row: Obj, c: Collection, owner?: Obj): Obj {
  const out: Obj = { id: row[c.identity], name: labelOf(row), ownerId: owner?.id }
  for (const k of [
    'languageId',
    'folderId',
    'abbr',
    'category',
    'type',
    'format',
    'posId',
    'favorite',
    'marked',
    'updatedAt'
  ])
    if (row[k] !== undefined)
      out[k] = typeof row[k] === 'string' ? (row[k] as string).slice(0, 180) : row[k]
  return out
}
function list(ctx: McpContext, args: Obj, c: Collection): Obj {
  const p = ctx.project()
  const offset = integer(args.offset, 0, Number.MAX_SAFE_INTEGER),
    limit = integer(args.limit, 30, 100, 1)
  const q = args.query === undefined ? '' : text(args.query, 'query').toLowerCase()
  for (const key of ['languageId', 'folderId'])
    if (args[key] !== undefined && typeof args[key] !== 'string') throw Error('请输入有效的 ' + key)
  const where = object(args.where === undefined ? {} : args.where, 'where')
  for (const [k, v] of Object.entries(where)) {
    if (!Object.hasOwn(shape(c.model).properties ?? {}, k) || (typeof v === 'object' && v !== null))
      throw Error('where 只支持已有的简单字段：' + k)
  }
  const results: Obj[] = []
  let total = 0
  for (const g of groups(p, c, ownerFor(c, args.ownerId)))
    for (const row of g.rows) {
      if (
        args.languageId !== undefined &&
        (c.name === 'languages' ? row.id : (row.languageId ?? g.languageId)) !== args.languageId
      )
        continue
      if (args.folderId !== undefined && (row.folderId ?? '') !== args.folderId) continue
      if (Object.entries(where).some(([k, v]) => row[k] !== v)) continue
      if (
        q &&
        ![
          labelOf(row),
          row.id,
          row.text,
          row.lemma,
          row.title,
          row.markdown,
          row.notes,
          row.char,
          row.gloss,
          row.value,
          row.abbr,
          row.form,
          row.form2,
          row.category,
          row.source,
          row.name,
          row.tags,
          row.meaning,
          row.senses,
          row.translation,
          row.definition
        ].some(
          (v) =>
            v != null && (typeof v === 'string' ? v : JSON.stringify(v)).toLowerCase().includes(q)
        )
      )
        continue
      if (total++ < offset || results.length >= limit) continue
      results.push(brief(row, c, g.owner))
    }
  return {
    ...pageInfo(ctx),
    collection: c.name,
    total,
    offset,
    results,
    nextOffset: offset + results.length < total ? offset + results.length : null
  }
}
export function boundedRead(value: unknown, offset: unknown, limit: unknown): Obj {
  const raw = typeof value === 'string'
  const body = raw ? value : JSON.stringify(value)
  if (body === undefined) throw Error('字段不存在')
  const from = integer(offset, 0, body.length),
    max = integer(limit, 96000, 96000, 1)
  if (!from && body.length <= max) return { record: value, complete: true }
  if (from > 0 && /[\uDC00-\uDFFF]/.test(body.charAt(from)))
    throw Error('偏移量位于字符内部，请使用 nextOffset')
  let end = Math.min(from + max, body.length)
  if (end < body.length && /[\uDC00-\uDFFF]/.test(body[end])) end--
  if (end === from && end < body.length) throw Error('片段过短，请增大 limit')
  return {
    encoding: raw ? 'text' : 'json',
    chunk: body.slice(from, end),
    offset: from,
    totalLength: body.length,
    nextOffset: end < body.length ? end : null,
    complete: end === body.length
  }
}
const chunkFields = {
  field: str('仅读取这个顶层字段，例如 markdown。留空读取整条。'),
  offset: {
    type: 'integer',
    minimum: 0,
    description: '大字段读取偏移量，按 UTF-16 代码单元计算。'
  },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 96000,
    description: '每片上限，默认 96000。返回 chunk 时按 nextOffset 顺序拼接。'
  }
}
function get(ctx: McpContext, args: Obj, c: Collection): Obj {
  const p = ctx.project(),
    id = text(args.id, 'id')
  const { row, owner, index } = locate(p, c, id, ownerFor(c, args.ownerId))
  const field = args.field !== undefined ? text(args.field, 'field') : undefined
  if (field && !Object.hasOwn(row, field)) throw Error('记录中没有字段 ' + field)
  // 只向客户端返回词条录音的文件名。对录音的局部更新保留原有文件数据。
  const view =
    c.name === 'lexemes' && isObj(row.recording)
      ? { ...row, recording: { name: row.recording.name } }
      : row
  return {
    ...pageInfo(ctx),
    collection: c.name,
    id,
    ownerId: owner?.id,
    index,
    ...boundedRead(field ? view[field] : view, args.offset, args.limit)
  }
}
function describe(p: Project, c: Collection): Obj {
  const example = c.create(p.settings.defaultLanguageId ?? p.languages[0]?.id ?? '')
  for (const k of ['id', 'createdAt', 'updatedAt']) delete example[k]
  return {
    collection: c.name,
    label: c.label,
    owner: c.owner ?? null,
    idField: c.identity,
    requiredOnCreate: c.required,
    defaults: example,
    model: c.model,
    schema: recordSchema(c.model),
    usage:
      'schema 描述存储结构。创建只需提供 requiredOnCreate 和需要修改的字段，子集合另传 ownerId。多语文本用 {"zh":"…","en":"…"}，更新会合并对象并替换整个数组。'
  }
}
function recordTool(mode: string, entry?: [Collection, string, string]): McpToolDef {
  const c = entry?.[0],
    single = entry?.[1] ?? 'record',
    plural = entry?.[2] ?? 'records'
  const label = c?.label ?? '任意集合的记录'
  const name =
    mode === 'list' ? 'list_' + plural : (mode === 'create' && c ? 'add' : mode) + '_' + single
  const info: Record<string, string> = {
    list: '列出' + label + '，可筛选、搜索及分页，返回稳定 ID 和版本号。',
    get:
      '读取' +
      label +
      '的完整内容或指定字段。大结果分片返回。' +
      (!c || c.name === 'lexemes' ? '词条录音只返回文件名。' : ''),
    create: '新增' + label + '，返回新记录 ID。',
    update: '按稳定 ID 局部修改' + label + '，未提供的字段保持原样。',
    delete: '删除' + label + '，默认保护引用。删除目录会保留子目录和记录并移至上级。',
    reorder: '在所属列表中重新排列记录，不更换 ID。'
  }
  const write = !['get', 'list'].includes(mode)
  const properties: Obj = c ? {} : { collection: kinds }
  const required: string[] = c ? [] : ['collection']
  if (mode === 'list') {
    Object.assign(properties, filter)
    if (c && !c.owner) delete properties.ownerId
  } else {
    if (!c || c.owner) properties.ownerId = identity.ownerId
    if (mode !== 'create') {
      properties.id = identity.id
      required.push('id')
    } else if (c?.owner) required.push('ownerId')
    if (mode === 'get') Object.assign(properties, chunkFields)
    if (mode === 'create' || mode === 'update') {
      properties.data = c
        ? {
            ...data,
            description:
              '使用 describe_collection({collection:"' +
              c.name +
              '"}) 查询全部字段。' +
              (c.name === 'docs' ? '正文使用 markdown 字段，格式用 format。' : '')
          }
        : data
      if (mode === 'create') {
        properties.index = index
        required.push('data')
      } else Object.assign(properties, { unset, replaceFields })
    }
    if (mode === 'delete') properties.onReferences = onReferences
    if (mode === 'reorder') {
      properties.index = index
      required.push('index')
    }
    if (write) Object.assign(properties, guard)
  }
  return {
    name,
    description:
      info[mode] +
      (c && write && mode !== 'delete'
        ? ' 集合 ' +
          c.name +
          '，上级 ' +
          (c.owner ?? '工程') +
          '。' +
          (mode === 'create' ? 'data 必填：' + c.required.join('、') + '。' : '')
        : ''),
    inputSchema: schema(properties, required),
    write,
    destructive: mode === 'delete',
    run: (args, ctx) => {
      ctx.project()
      safeInput(args)
      strictKeys(args, Object.keys(properties))
      const selected = c ?? collection(args.collection)
      if (mode === 'list') return list(ctx, args, selected)
      if (mode === 'get') return get(ctx, args, selected)
      const { projectId, revision, ...rest } = args
      const result = applyChanges(
        ctx,
        {
          ...(projectId !== undefined ? { projectId } : {}),
          ...(revision !== undefined ? { revision } : {}),
          operations: [{ ...rest, action: mode, collection: selected.name }]
        },
        true
      )
      return { ...pageInfo(ctx), ...(result.changes as Obj[])[0] }
    }
  }
}
function updateSettings(args: Obj, ctx: McpContext): Obj {
  const p = ctx.project()
  safeInput(args)
  strictKeys(args, ['meta', 'settings', 'unset', 'replaceFields', 'projectId', 'revision'])
  checkVersion(args, p, ctx)
  const meta = object(args.meta ?? {}, 'meta'),
    settings = object(args.settings ?? {}, 'settings')
  strictKeys(meta, ['name', 'author', 'description'], 'meta')
  if (meta.name !== undefined) text(meta.name, 'name')
  const old = p.settings as unknown as Obj
  const next = mergeFields(old, settings)
  for (const k of ['unset', 'replaceFields']) {
    const values = args[k] ?? []
    if (!Array.isArray(values)) throw Error(k + ' 必须为字符串数组')
    for (const name of values) {
      const key = text(name, k)
      safeKey(key)
      if (!Object.hasOwn(shape('ProjectSettings').properties!, key)) throw Error('未知设置 ' + key)
      if (k === 'unset') {
        if (Object.hasOwn(settings, key)) throw Error('不能同时修改和移除 ' + key)
        delete next[key]
      } else {
        if (!Object.hasOwn(settings, key)) throw Error('未提供 ' + key)
        next[key] = settings[key]
      }
    }
  }
  const draft = clone(p)
  Object.assign(draft.meta, meta)
  draft.settings = clone(next) as unknown as Project['settings']
  validateField(shape('ProjectMeta'), draft.meta, 'meta')
  validateField(shape('ProjectSettings'), draft.settings, 'settings', true)
  if (!draft.settings.glossLanguages.length || draft.settings.glossLanguages.some((l) => !l.trim()))
    throw Error('请至少保留一种释义语言')
  if (draft.settings.tokenizer === 'custom') {
    const pattern = text(draft.settings.tokenizerPattern, 'tokenizerPattern')
    if (pattern.length > 256 || new RegExp(pattern, 'u').test(''))
      throw Error('分词表达式过长或能匹配空字符串')
  }
  const size = draft.settings.imageSize
  if ([size.width, size.height].some((n) => n <= 0 || n > 10000)) throw Error('配图尺寸超出范围')
  if (
    draft.settings.documentFonts?.some(
      (f) => !/^data:font\/(?:otf|ttf|woff2?);base64,[a-z0-9+/]+=*$/i.test(f.source)
    )
  )
    throw Error('文档字体需要使用内嵌字体数据')
  const prior = projectIssues(p)
  for (const issue of projectIssues(draft)) if (!prior.has(issue)) throw Error(issue)
  if (!Object.keys(meta).length && !Object.keys(settings).length && !args.unset)
    throw Error('请提供需要修改的字段')
  ctx.edit((live) => {
    syncDraft(live.meta, draft.meta)
    syncDraft(live.settings, draft.settings)
  })
  return {
    ...pageInfo(ctx),
    meta: Object.keys(meta),
    settings: Object.keys(settings),
    unset: args.unset ?? []
  }
}
export function recordTools(): McpToolDef[] {
  const tools: McpToolDef[] = [
    {
      name: 'list_collections',
      description:
        '列出工程中全部可管理的集合、上级、数量、创建必填字段。建议先查看本工具，再用 describe_collection 获取模型。',
      inputSchema: schema({}),
      run: (_, ctx) => {
        const p = ctx.project()
        return {
          ...pageInfo(ctx),
          collections: collections.map((c) => ({
            collection: c.name,
            label: c.label,
            owner: c.owner ?? null,
            idField: c.identity,
            requiredOnCreate: c.required,
            count: groups(p, c).reduce((a, g) => a + g.rows.length, 0)
          }))
        }
      }
    },
    {
      name: 'describe_collection',
      description:
        '读取单个集合的字段、默认值、所需 ID 和完整嵌套 JSON Schema。settings 和 meta 也可查询。',
      inputSchema: schema({ collection: { ...kinds, enum: [...kinds.enum, 'settings', 'meta'] } }, [
        'collection'
      ]),
      run: (args, ctx) => {
        const p = ctx.project()
        if (args.collection === 'settings' || args.collection === 'meta')
          return {
            collection: args.collection,
            schema: recordSchema(
              args.collection === 'settings' ? 'ProjectSettings' : 'ProjectMeta'
            ),
            writable:
              args.collection === 'meta'
                ? ['name', 'author', 'description']
                : Object.keys(shape('ProjectSettings').properties!)
          }
        return describe(p, collection(args.collection))
      }
    },
    {
      name: 'record_references',
      description:
        '按稳定 ID 在当前工程中查找引用位置，删除或迁移前检查。返回最多 100 条路径，名称链接请另查正文。',
      inputSchema: schema({ collection: kinds, ...identity }, ['collection', 'id']),
      run: (a, ctx) => {
        const p = ctx.project(),
          c = collection(a.collection)
        return references(p, c, text(a.id, 'id'), ownerFor(c, a.ownerId))
      }
    },
    {
      name: 'get_project_settings',
      description: '读取项目资料和工程设置，不包含应用令牌和账号。可按字段或偏移量分片。',
      inputSchema: schema(chunkFields),
      run: (a, ctx) => {
        const p = ctx.project(),
          field = a.field === undefined ? '' : text(a.field, 'field')
        strictKeys(a, Object.keys(chunkFields))
        if (field && !Object.hasOwn(p.settings, field)) throw Error('没有设置 ' + field)
        return {
          ...pageInfo(ctx),
          meta: p.meta,
          ...boundedRead(
            field ? (p.settings as unknown as Obj)[field] : p.settings,
            a.offset,
            a.limit
          )
        }
      }
    },
    {
      name: 'update_project_settings',
      write: true,
      description:
        '更新工程名称、作者和说明或工程设置。用 describe_collection 查询 settings。不能修改 ID、只读标记或应用权限。',
      inputSchema: schema({
        meta: { type: 'object', description: '仅 name、author、description' },
        settings: {
          type: 'object',
          description: '需更新的工程设置，支持分词、显示、排序、词库列、字体、模板等。'
        },
        unset,
        replaceFields,
        ...guard
      }),
      run: updateSettings
    },
    ...['preview_changes', 'apply_changes'].map((name, i): McpToolDef => ({
      name,
      description: i
        ? '原子执行最多 100 项记录修改，失败不写入。建议先预演，提交同一 operations 和预演返回的 revision。'
        : '只读预演批量增改删和排序，检查关联，返回摘要和 revision。预演 ID 仅用于本次结果。',
      write: !!i,
      inputSchema: schema({ operations: ops, ...guard }, ['operations']),
      run: (a, ctx) => applyChanges(ctx, a, !!i)
    }))
  ]
  const modes = ['list', 'get', 'create', 'update', 'delete', 'reorder']
  tools.push(...modes.map((k) => recordTool(k)))
  // 高频对象提供简短的直达工具。其余集合与这些入口共用完全相同的事务和校验。
  for (const [key, single, plural] of [
    ['docs', 'document', 'documents'],
    ['languages', 'language', 'languages'],
    ['ruleSets', 'rule_set', 'rule_sets'],
    ['morphemes', 'morpheme', 'morphemes'],
    ['paradigms', 'paradigm', 'paradigms'],
    ['scripts', 'script', 'scripts'],
    ['phrasebook', 'phrase', 'phrases'],
    ['sentences', 'sentence', 'sentences'],
    ['lexemes', 'entry', 'entries']
  ]) {
    for (const mode of modes.slice(0, -1)) {
      if ((key === 'lexemes' && mode !== 'delete') || (key === 'sentences' && mode === 'create'))
        continue
      tools.push(recordTool(mode, [collection(key), single, plural]))
    }
  }
  return tools
}
