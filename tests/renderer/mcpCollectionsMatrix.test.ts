/** 逐个集合走公开 MCP 接口。夹具只放在内存里，父记录和测试目标分开。 */
import { describe, expect, it, vi } from 'vitest'
import { createLexeme, createProject, createScript } from '$lib/core/factory'
import type { Project } from '$lib/core/model'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { collections, locate, type Collection } from '$lib/mcp/collections'
import { recordTools } from '$lib/mcp/recordTools'
import type { McpContext } from '$lib/mcp/tools'

type Data = Record<string, unknown>
const tools = new Map(recordTools().map((t) => [t.name, t]))

function fixture() {
  const project = createProject({
    name: 'Matrix',
    template: 'blank',
    appVersion: 'test',
    uiLocale: 'en'
  })
  const language = project.languages[0]
  const script = createScript('Owner')
  language.scripts.push(script)
  const word = createLexeme(language.id, 'owner')
  project.lexemes.push(word)
  project.categories.push({ id: 'category-owner', name: { en: 'Owner' }, values: [] })
  project.paradigms.push({
    id: 'paradigm-owner',
    name: { en: 'Owner' },
    variants: [],
    dimensionIds: [],
    disabledSlots: [],
    generators: {},
    inheritsFrom: null
  })
  const owners: Record<string, string> = {
    languages: language.id,
    scripts: script.id,
    lexemes: word.id,
    categories: project.categories[0].id,
    paradigms: project.paradigms[0].id
  }
  let revision = 0
  const edit = vi.fn((fn: (p: Project) => void) => {
    fn(project)
    revision++
  })
  const ctx: McpContext = {
    project: () => project,
    currentLanguageId: () => language.id,
    revision: () => String(revision),
    edit
  }
  // 与 IPC 一样把读取结果立即复制出来，避免把后来发生的改动当成上次查询所得。
  const call = (name: string, args: Data = {}): Data => {
    const tool = tools.get(name)
    if (!tool) throw Error('Missing MCP tool ' + name)
    return JSON.parse(JSON.stringify(tool.run(args, ctx))) as Data
  }
  const scope = (c: Collection): Data => ({
    collection: c.name,
    ...(c.owner ? { ownerId: owners[c.owner] } : {})
  })
  return { project, edit, call, scope }
}

// 只给创建所需的最小字段。这里与集合工厂分开写，才能检查工厂的默认值能否通过模型校验。
function values(name: string, second = false): Data {
  const label = second ? 'test-two' : 'test-one'
  switch (name) {
    case 'phonemes':
      return { symbol: second ? 't' : 'p' }
    case 'digraphs':
      return { from: second ? 'tt' : 'pp', to: second ? 't' : 'p' }
    case 'clusterSplits':
      return { cluster: second ? 'kt' : 'pt', after: 1 }
    case 'glyphs':
      return { char: second ? 'B' : 'A' }
    case 'posList':
    case 'categories':
    case 'categoryValues':
    case 'customFields':
    case 'paradigms':
      return { name: { en: label } }
    case 'morphemes':
      return { form: label }
    case 'lexemes':
      return { lemma: label }
    case 'senses':
      return { definition: { en: label } }
    case 'images':
      return {
        dataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NkYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg=='
      }
    case 'sentences':
    case 'phrasebook':
      return { text: label }
    case 'docs':
      return { title: label }
    case 'abbreviations':
      return { abbr: second ? 'QA2' : 'QA1' }
    default:
      return { name: label }
  }
}
function change(name: string): Data {
  switch (name) {
    case 'digraphs':
      return { to: 'k' }
    case 'abbreviations':
      return { name: { en: 'Updated' } }
    case 'images':
      return { caption: 'Updated' }
    case 'clusterSplits':
      return { after: 0 }
    case 'glyphs':
      return { char: 'C' }
    case 'phonemes':
      return { symbol: 'k' }
    case 'senses':
      return { definition: { en: 'Updated' } }
    case 'posList':
    case 'categories':
    case 'categoryValues':
    case 'customFields':
    case 'paradigms':
      return { name: { en: 'Updated' } }
    case 'morphemes':
      return { form: 'updated' }
    case 'lexemes':
      return { lemma: 'updated' }
    case 'sentences':
    case 'phrasebook':
      return { text: 'updated' }
    case 'docs':
      return { title: 'Updated' }
    default:
      return { name: 'Updated' }
  }
}

describe('MCP 集合清单', () => {
  it('列出的 34 个集合与声明一一对应，标识、父级和必填字段正确', () => {
    const { call, edit } = fixture()
    const listed = call('list_collections').collections as Data[]
    expect(collections).toHaveLength(34)
    expect(new Set(collections.map((c) => c.name)).size).toBe(34)
    expect(listed.map((row) => row.collection)).toEqual(collections.map((c) => c.name))
    for (const c of collections) {
      const meta = {
        collection: c.name,
        owner: c.owner ?? null,
        idField: c.identity,
        requiredOnCreate: c.required
      }
      expect(listed.find((x) => x.collection === c.name)).toMatchObject(meta)
      expect(call('describe_collection', { collection: c.name })).toMatchObject({
        ...meta,
        model: c.model,
        schema: { type: 'object' }
      })
      expect(Object.keys(values(c.name)).sort()).toEqual([...c.required].sort())
    }
    expect(edit).not.toHaveBeenCalled()
  })
})

describe.each(collections)('MCP 集合 $name', (c) => {
  it('预览、新建、读取、更新、排序、删除并核对父级内的记录数', () => {
    const { project, call, scope, edit } = fixture()
    const base = scope(c)
    const data = values(c.name)
    const before = JSON.stringify(project)
    const initial = call('list_records', base).total as number
    const preview = call('preview_changes', { operations: [{ ...base, action: 'create', data }] })
    expect(preview).toMatchObject({
      applied: false,
      changes: [{ collection: c.name, action: 'create' }]
    })
    expect(edit).not.toHaveBeenCalled()
    expect(JSON.stringify(project)).toBe(before)
    const created = call('create_record', {
      ...base,
      data,
      revision: preview.revision,
      projectId: preview.projectId
    })
    expect(created.id).toEqual(expect.any(String))
    if (c.identity !== 'id') expect(created.id).toBe(data[c.identity])
    const ref = { ...base, id: created.id }
    expect(call('get_record', ref)).toMatchObject({
      ...ref,
      record: { ...data, [c.identity]: created.id },
      complete: true,
      index: initial
    })
    const listed = call('list_records', { ...base, offset: initial, limit: 1 })
    expect(listed).toMatchObject({
      total: initial + 1,
      results: [{ id: created.id }],
      nextOffset: null
    })
    expect(call('record_references', ref)).toMatchObject({ id: created.id, count: 0 })
    const patch = change(c.name)
    const ops = [
      { ...ref, action: 'update', data: patch },
      { ...ref, action: 'reorder', index: 0 },
      { ...ref, action: 'delete' }
    ]
    const saved = JSON.stringify(project)
    expect(call('preview_changes', { operations: ops })).toMatchObject({
      applied: false,
      changes: ops.map((x) => ({ action: x.action, id: created.id }))
    })
    expect(JSON.stringify(project)).toBe(saved)
    expect(edit).toHaveBeenCalledTimes(1)
    const updated = call('update_record', { ...ref, data: patch })
    expect(updated).toMatchObject({ id: created.id, changed: Object.keys(patch) })
    expect(call('get_record', ref).record).toMatchObject({ ...patch, [c.identity]: created.id })
    const inserted = call('apply_changes', {
      operations: [{ ...base, action: 'create', data: values(c.name, true), index: 0 }]
    })
    expect(inserted).toMatchObject({ applied: true, changes: [{ collection: c.name, index: 0 }] })
    const second = (inserted.changes as Data[])[0].id
    expect(second).not.toBe(created.id)
    expect(call('get_record', ref).index).toBe(initial + 1)
    call('reorder_record', { ...ref, index: 0 })
    expect(call('list_records', { ...base, limit: 1 })).toMatchObject({
      total: initial + 2,
      nextOffset: 1,
      results: [{ id: created.id }]
    })
    expect(call('get_record', ref)).toMatchObject({ index: 0, record: patch })
    call('delete_record', ref)
    expect(() => call('get_record', ref)).toThrow()
    expect(call('get_record', { ...base, id: second }).record).toMatchObject(values(c.name, true))
    call('delete_record', { ...base, id: second })
    expect(call('list_records', base).total).toBe(initial)
    expect(edit).toHaveBeenCalledTimes(6)
  })

  it('无效字段、错误父级和过期版本都不会写入，批次末尾失败时恢复已执行的操作', () => {
    const { project, edit, call, scope } = fixture()
    const base = scope(c)
    const data = values(c.name)
    const { id } = call('create_record', { ...base, data })
    const ref = { ...base, id }
    const before = JSON.stringify(project)
    const patch = change(c.name)
    const invalid = { [Object.keys(patch)[0]]: ['invalid'] }
    const operations = [
      { ...ref, action: 'update', data: patch },
      { ...base, action: 'create', data: values(c.name, true), as: 'new' },
      { ...ref, action: 'delete' },
      { ...base, id: { $ref: 'new' }, action: 'update', data: invalid }
    ]
    for (const tool of ['preview_changes', 'apply_changes']) {
      expect(() => call(tool, { operations })).toThrow(/第 4 项/)
      expect(JSON.stringify(project)).toBe(before)
    }
    expect(() => call('update_record', { ...ref, data: invalid })).toThrow()
    expect(() => call('update_record', { ...ref, data: patch, revision: 'stale' })).toThrow()
    expect(() =>
      call('create_record', { collection: c.name, ownerId: 'wrong-owner', data })
    ).toThrow()
    if (c.owner) expect(() => call('create_record', { collection: c.name, data })).toThrow()
    expect(() => call('reorder_record', { ...ref, index: 999 })).toThrow()
    expect(() => call('delete_record', { ...ref, projectId: 'different-project' })).toThrow()
    expect(call('get_record', ref).record).toMatchObject(data)
    expect(JSON.stringify(project)).toBe(before)
    expect(edit).toHaveBeenCalledTimes(1)
  })
})

describe('MCP 跨集合事务与工程格式', () => {
  it('34 项关系通过批次别名连接，失败不改变任何集合，成功只提交一次，存档读回仍能逐项定位', () => {
    const { call, project, edit } = fixture()
    const ops = collections.map((c) => ({
      action: 'create',
      collection: c.name,
      as: c.name,
      ...(c.owner ? { ownerId: { $ref: c.owner } } : {}),
      data: {
        ...values(c.name),
        ...(['lexemes', 'morphemes', 'sentences', 'phrasebook', 'docs'].includes(c.name)
          ? { languageId: { $ref: 'languages' } }
          : {})
      }
    }))
    const before = JSON.stringify(project)
    const preview = call('preview_changes', { operations: ops })
    expect(preview.changes).toHaveLength(34)
    const broken = [
      ...ops,
      {
        action: 'update',
        collection: 'lexemes',
        id: { $ref: 'lexemes' },
        data: { posId: 'missing-pos' }
      }
    ]
    for (const name of ['preview_changes', 'apply_changes'])
      expect(() => call(name, { operations: broken })).toThrow(/missing-pos/)
    expect(JSON.stringify(project)).toBe(before)
    expect(edit).not.toHaveBeenCalled()
    const applied = call('apply_changes', { revision: preview.revision, operations: ops })
    expect(edit).toHaveBeenCalledTimes(1)
    const ids = new Map(
      (applied.changes as Data[]).map((x) => [String(x.collection), String(x.id)])
    )
    const reopened = parseProject(serializeProject(project), { requireCollections: true })
    for (const c of collections) {
      const hit = locate(reopened, c, ids.get(c.name)!, c.owner ? ids.get(c.owner) : undefined)
      expect(hit.row, c.name).toMatchObject(values(c.name))
      if (c.owner) expect(hit.owner?.id).toBe(ids.get(c.owner))
    }
    expect(reopened.docs[0].languageId).toBe(ids.get('languages'))
    expect(reopened.lexemes.at(-1)?.languageId).toBe(ids.get('languages'))
  })

  it('不接受保存后将被工程解析器丢弃的语音特征名', () => {
    const { project, call, edit } = fixture()
    const args = {
      collection: 'features',
      ownerId: project.languages[0].id,
      data: { name: 'invalid name' }
    }
    expect(() => call('create_record', args)).toThrow()
    expect(() =>
      call('update_record', {
        collection: 'languages',
        id: args.ownerId,
        data: { features: [{ name: 'invalid name', sign: '+', members: [] }] }
      })
    ).toThrow()
    expect(edit).not.toHaveBeenCalled()
  })
  it.each(['abbreviations', 'digraphs'])('%s 不应生成无法用返回键再次定位的记录', (name) => {
    const { call, scope, edit } = fixture()
    const c = collections.find((item) => item.name === name)!
    const key = scope(c)
    for (const id of [' padded ', 'x'.repeat(4097), 'a\0b']) {
      const data = { ...values(name), [c.identity]: id }
      expect(() => call('create_record', { ...key, data })).toThrow(/标识/)
    }
    expect(edit).not.toHaveBeenCalled()
  })
})
