import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createProject, createLexeme, createDoc } from '$lib/core/factory'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { mcpTools, type McpContext } from '$lib/mcp/tools'
import { boundedRead } from '$lib/mcp/recordTools'
import { buildReview } from '$lib/mcp/review'
import { actionLabel, fieldLabel } from '$lib/mcp/confirmationLabels'
import { collectionLabel } from '$lib/mcp/confirmationCollections'
import { collections } from '$lib/mcp/collections'
import { schema, validateField, shape } from '$lib/mcp/recordSchema'
import zh from '$lib/i18n/zh'
const tools = mcpTools()
const t = (key: string, params?: Record<string, string | number>): string => {
  let value: unknown = zh
  for (const name of key.split('.')) value = (value as Record<string, unknown>)[name]
  return String(value).replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? ''))
}
function setup() {
  const p = createProject({
    name: '示例工程',
    template: 'blank',
    uiLocale: 'zh',
    appVersion: 'test'
  })
  const lang = p.languages[0],
    one = createLexeme(lang.id, '旧词'),
    another = createLexeme(lang.id, '关联词')
  one.notes = '原有说明'
  p.lexemes.push(one, another)
  const edit = vi.fn((fn: Parameters<McpContext['edit']>[0]) => fn(p))
  const workspace = vi.fn()
  const ctx: McpContext = {
    project: () => p,
    edit,
    currentLanguageId: () => lang.id,
    workspace,
    revision: () => String(edit.mock.calls.length)
  }
  const call = (name: string, args: Record<string, unknown> = {}): Record<string, unknown> =>
    tools.find((x) => x.name === name)!.run(args, ctx) as Record<string, unknown>
  return { p, one, another, call, edit, workspace, lang }
}
describe('MCP public contract', () => {
  it('covers the whole tool catalog with names, typed parameters and permissions', () => {
    expect(tools.length).toBe(128)
    expect(tools.filter((x) => x.write).length).toBe(60)
    expect(collections).toHaveLength(34)
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]+$/)
      const input = tool.inputSchema
      for (const k of (input.required as string[]) ?? [])
        expect(Object.hasOwn(input.properties as object, k), tool.name + ' ' + k).toBe(true)
      if (tool.destructive) expect(tool.write, tool.name).toBe(true)
      if (/^(add_|create_|apply_|delete_|set_|update_|reorder_|insert_|edit_)/.test(tool.name))
        expect(tool.write, tool.name).toBe(true)
      if (
        /^(list_|get_|preview_|inspect_|describe_|check_|search_)/.test(tool.name) &&
        tool.name !== 'list_recent_projects'
      )
        expect(!!tool.write, tool.name).toBe(false)
    }
  })
  it('regenerates the same model schema from the TypeScript project model', () => {
    expect(
      execFileSync(process.execPath, ['scripts/generate-mcp-model.mjs', '--check'], {
        encoding: 'utf8'
      })
    ).toContain('MCP model types')
    expect(schema({})).toMatchObject({ additionalProperties: false })
  })
  it.each(['Aelith', 'Tsahun'])(
    'edits a public project without erasing unrelated data (%s)',
    (name) => {
      const p = parseProject(readFileSync('examples/' + name + '.laim.json', 'utf8'))
      const original = serializeProject(p)
      const ctx: McpContext = {
        project: () => p,
        edit: (fn) => fn(p),
        currentLanguageId: () => p.languages[0].id
      }
      const d = tools
        .find((t) => t.name === 'add_document')!
        .run({ data: { title: '试用' } }, ctx) as { id: string }
      expect(p.docs.pop()!.id).toBe(d.id)
      expect(serializeProject(p)).toBe(original)
    }
  )
  it('reads and writes an optional phoneme name without altering the symbol or existing records', () => {
    const { p, lang, call, edit } = setup()
    const scope = { collection: 'phonemes', ownerId: lang.id }
    const description = call('describe_collection', { collection: scope.collection })
    expect(description.schema).toMatchObject({
      properties: { customName: { type: 'string' } },
      required: expect.not.arrayContaining(['customName'])
    })
    expect(description.defaults).not.toHaveProperty('customName')
    const old = call('create_record', { ...scope, data: { symbol: 't' } })
    const data = { symbol: '★', customName: '自定名称 · A' }
    const { id } = call('create_record', { ...scope, data })
    const ref = { ...scope, id }
    expect(call('get_record', ref).record).toMatchObject(data)
    const update = { ...ref, data: { customName: '自定名称 · B' } }
    const [item] = buildReview(p, 'update_record', update, 'zh', t).items
    expect(item.rows).toContainEqual(
      expect.objectContaining({
        label: t('phonology.customName'),
        before: data.customName,
        value: update.data.customName
      })
    )
    call('update_record', update)
    const saved = parseProject(serializeProject(p)).languages[0].phonemes
    expect(saved.find((x) => x.id === id)).toMatchObject({ symbol: data.symbol, ...update.data })
    expect(saved.find((x) => x.id === old.id)).not.toHaveProperty('customName')
    edit.mockClear()
    expect(() => call('update_record', { ...ref, data: { customName: 42 } })).toThrow()
    expect(edit).not.toHaveBeenCalled()
    call('update_record', { ...ref, unset: ['customName'] })
    expect(call('get_record', ref).record).not.toHaveProperty('customName')
    expect(call('get_record', ref).record).toMatchObject({ symbol: data.symbol })
  })
  it('rejects malformed nested fields, identity edits, omitted references and forbidden system fields', () => {
    const { call, edit, one } = setup()
    for (const data of [
      { id: 'overwritten' },
      { updatedAt: 'undefined' },
      { posId: 'missing' },
      { lemma: 12 },
      { forms: { a: { surface: 32 } } },
      { etymology: { sources: [{ kind: 'morpheme' }] } },
      JSON.parse('{"custom":{"__proto__":1}}')
    ]) {
      expect(() => call('update_record', { collection: 'lexemes', id: one.id, data })).toThrow()
    }
    expect(() => call('update_project_settings', { meta: { readOnly: false } })).toThrow()
    expect(() => call('update_project_settings', { settings: { mcpToken: 'ignored' } })).toThrow()
    expect(() =>
      call('apply_changes', {
        operations: [{ action: ['delete'], collection: 'lexemes', id: one.id }]
      })
    ).toThrow()
    expect(edit).not.toHaveBeenCalled()
  })
  it('同一批次内先分析再修改既有词条，后续语料须使用新中间态', () => {
    const { call, p, one, lang } = setup()
    one.senses[0].definition.zh = '测试'
    call('apply_changes', {
      operations: [
        {
          action: 'create',
          collection: 'sentences',
          data: { languageId: lang.id, text: 'before' }
        },
        {
          action: 'update',
          collection: 'lexemes',
          id: one.id,
          data: {
            etymology: {
              ...one.etymology,
              stages: [{ id: 'added-mid', form: 'midform', type: '', notes: '' }]
            }
          }
        },
        {
          action: 'create',
          collection: 'sentences',
          data: { languageId: lang.id, text: 'midform' }
        }
      ]
    })
    expect(p.sentences.at(-1)?.tokens[0].analyses[0]?.lexemeId).toBe(one.id)
  })
  it('保留旧词源接口，搜索和按路径更新均能识别合并后的中间态与对应义项', () => {
    const { call, p, one, another, edit } = setup()
    expect(call('get_entry', { id: one.id })).not.toHaveProperty('alternativeEtymologies')
    const extra = {
      ...one.etymology,
      senseIds: [one.senses[0].id],
      stages: [{ id: 'step-1', form: 'blek', stage: '古代', type: '', notes: '' }],
      sources: [{ kind: 'lexeme' as const, id: another.id }]
    }
    one.senses[0].definition = { zh: '让' }
    const args = { collection: 'lexemes', id: one.id, data: { alternativeEtymologies: [extra] } }
    const review = buildReview(p, 'update_record', args, 'zh', t)
    expect(JSON.stringify(review.items)).toContain('blek')
    expect(JSON.stringify(review.items)).toContain('让')
    call('update_record', args)
    const original = structuredClone(one.etymology)
    expect(call('get_entry', { id: one.id })).toMatchObject({
      etymology: original,
      alternativeEtymologies: [
        {
          senseIds: extra.senseIds,
          stages: [{ form: 'blek', stage: '古代' }],
          sources: [{ id: another.id, form: '关联词' }]
        }
      ]
    })
    for (const query of ['etym=blek', 'blek'])
      expect(call('search_lexicon', { query })).toMatchObject({
        total: 1,
        results: [{ id: one.id }]
      })
    expect(call('get_entry_etymology', { lexemeId: one.id })).toMatchObject({
      pathIndex: 0,
      paths: { total: 2 },
      sources: { total: 0 }
    })
    expect(call('get_entry_etymology', { lexemeId: one.id, pathIndex: 1 })).toMatchObject({
      senseIds: extra.senseIds,
      sources: { items: [{ resolvedForm: '关联词' }] }
    })
    expect(call('get_entry_etymology', { lexemeId: another.id })).toMatchObject({
      derivedEntries: { items: [{ id: one.id }] }
    })
    expect(() =>
      call('set_entry_sources', { lexemeId: another.id, sources: [{ kind: 'lexeme', id: one.id }] })
    ).toThrow(/循环/)
    expect(() =>
      call('set_entry_sources', { lexemeId: one.id, pathIndex: 2, sources: [] })
    ).toThrow(/路径/)
    expect(edit).toHaveBeenCalledTimes(1)
    const update = {
      lexemeId: one.id,
      pathIndex: 1,
      sources: [{ kind: 'external', form: 'proto' }]
    }
    const action = buildReview(p, 'set_entry_sources', update, 'zh', t)
    expect(JSON.stringify(action.items)).toContain('路径 2')
    expect(JSON.stringify(action.items)).toContain('blek')
    call('set_entry_sources', update)
    expect(one.etymology).toEqual(original)
    expect(one.alternativeEtymologies).toMatchObject([{ ...extra, sources: update.sources }])
  })
  it('拒绝旁路里的无效引用、错误义项和间接环，解除引用时保留其他路径信息', () => {
    const { call, one, another, edit } = setup()
    const alt = {
      ...one.etymology,
      notes: '留存',
      sources: [{ kind: 'lexeme' as const, id: another.id }]
    }
    const update = (patch: Record<string, unknown>) =>
      call('update_record', {
        collection: 'lexemes',
        id: one.id,
        data: { alternativeEtymologies: [{ ...alt, ...patch }] }
      })
    for (const patch of [
      { senseIds: ['missing'] },
      { senseIds: [one.senses[0].id, one.senses[0].id] },
      { sources: [{ kind: 'lexeme', id: 'missing' }] },
      { sources: [{ kind: 'lexeme', id: another.id, formKey: 'invalid' }] }
    ])
      expect(() => update(patch)).toThrow()
    expect(edit).not.toHaveBeenCalled()
    update({})
    expect(() =>
      call('update_record', {
        collection: 'lexemes',
        id: another.id,
        data: { etymology: { sources: [{ kind: 'lexeme', id: one.id }] } }
      })
    ).toThrow(/循环/)
    expect(() => call('delete_entry', { id: another.id })).toThrow(/引用/)
    call('delete_entry', { id: another.id, onReferences: 'detach' })
    expect(one.alternativeEtymologies).toMatchObject([{ notes: '留存', sources: [] }])
  })
  it('keeps a linked deletion explicit and disconnects both directions', () => {
    const { call, p, one, another } = setup()
    call('update_record', {
      collection: 'lexemes',
      id: one.id,
      data: { relations: [{ kind: 'synonym', lexemeId: another.id }] }
    })
    expect(another.relations[0].lexemeId).toBe(one.id)
    expect(() => call('delete_entry', { id: one.id })).toThrow(/引用/)
    const review = buildReview(p, 'delete_entry', { id: one.id, onReferences: 'detach' }, 'zh', t)
    expect(review.deleting).toBe(true)
    expect(review.items[0].warning).toContain('引用')
    call('delete_entry', { id: one.id, onReferences: 'detach' })
    expect(another.relations).toHaveLength(0)
    expect(p.lexemes).toEqual([another])
  })
  it('handles Unicode chunk boundaries and version conflicts', () => {
    const { call, p } = setup()
    expect(boundedRead('X😄Y', 0, 2)).toMatchObject({ chunk: 'X', nextOffset: 1 })
    expect(boundedRead('X😄Y', 1, 2)).toMatchObject({ chunk: '😄', nextOffset: 3 })
    expect(() => boundedRead('X😄Y', 2, 1)).toThrow()
    expect(() => call('add_document', { projectId: 'wrong', data: { title: 'wrong' } })).toThrow()
    call('update_project_settings', {
      meta: { name: '修改' },
      settings: { folderView: 'details' },
      revision: '0'
    })
    expect(p.settings.folderView).toBe('details')
    expect(() => call('add_document', { revision: '0', data: { title: 'wrong' } })).toThrow()
  })
  it('does not expose private preferences or arbitrary paths to a workspace command', () => {
    const { call, workspace, p } = setup()
    for (const args of [
      { mcpToken: 'new' },
      { mcpEnabled: false },
      { mcpConfirmWrites: false },
      { disabledPlugins: [] },
      { analysisBudget: {} },
      { defaultProjectDirectory: 'C:/' },
      { documentToolbar: { hidden: ['anything'] } }
    ]) {
      expect(() => call('update_preferences', args)).toThrow()
    }
    expect(() => call('open_project', { path: 'C:/untrusted' })).toThrow()
    expect(() => call('export_project', { path: 'C:/untrusted', format: 'csv' })).toThrow()
    expect(workspace).not.toHaveBeenCalled()
    p.meta.readOnly = true
    for (const tool of tools.filter((x) => x.write && !x.allowReadOnly))
      expect(() =>
        tool.run({}, { project: () => p, edit: () => {}, currentLanguageId: () => null })
      ).toThrow(/只读/)
    call('get_preferences')
    expect(workspace).toHaveBeenCalledWith('get_preferences', {})
  })
  it('accepts valid study lesson, level and display data and rejects invalid values', () => {
    const { call, one, lang, workspace } = setup()
    call('update_study_settings', {
      languageId: lang.id,
      lessons: [{ title: 'A', docId: null }],
      levels: { [one.id]: 2 },
      display: { scriptId: null }
    })
    expect(workspace).toHaveBeenCalledOnce()
    expect(() =>
      call('update_study_settings', { languageId: lang.id, levels: { [one.id]: 0 } })
    ).toThrow()
    expect(() => validateField(shape('StudyLesson'), { id: 3 }, 'lesson')).toThrow()
  })
})
describe('human-readable consent', () => {
  it('resolves names and folder aliases without leaking the request into the review', () => {
    const { p, one } = setup()
    const args = {
      revision: 'version-1',
      projectId: p.meta.id,
      operations: [
        { action: 'create', collection: 'folders', as: 'folder', data: { name: '演示目录' } },
        {
          action: 'create',
          collection: 'docs',
          data: { title: '测试文档', markdown: '## 标题\n\n正文', folderId: { $ref: 'folder' } }
        },
        { action: 'update', collection: 'lexemes', id: one.id, data: { notes: '新说明' } },
        { action: 'delete', collection: 'lexemes', id: one.id }
      ]
    }
    const review = buildReview(p, 'apply_changes', args, 'zh', t)
    const visible = review.items
      .flatMap((x) => [x.action, x.name, ...x.rows.flatMap((r) => [r.label, r.value, r.before])])
      .join(' ')
    expect(visible).toContain('新建文件夹 演示目录')
    expect(visible).toContain('新建文档 测试文档')
    expect(visible).toContain('文件夹 演示目录')
    expect(visible).toContain('新说明 原有说明')
    expect(visible).not.toMatch(
      /projectId|revision|operations|apply_changes|\$ref|\[object Object\]|其他内容/
    )
    expect(visible).not.toContain(one.id)
    expect(review.deleting).toBe(true)
    expect(JSON.parse(review.raw).arguments).toEqual(args)
  })
  it('shows document edits as text and omits technical IDs', () => {
    const { p } = setup()
    const doc = createDoc(null, '语法第一章')
    doc.markdown = '旧内容'
    p.docs.push(doc)
    const [item] = buildReview(
      p,
      'edit_document_range',
      { docId: doc.id, revision: 'test', start: 0, end: 3, replacement: '<p>新内容</p>' },
      'zh',
      t
    ).items
    expect(item.name).toBe('语法第一章')
    expect(item.rows[0]).toMatchObject({ before: '旧内容', value: '新内容' })
    expect(JSON.stringify(item)).not.toContain(doc.id)
  })
  it('translates all write action names and input fields in nine locales', () => {
    for (const locale of ['zh', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar']) {
      expect(fieldLabel('customName', locale)).toBeTruthy()
      for (const c of collections) expect(collectionLabel(c.name, locale).length).toBeGreaterThan(0)
      for (const tool of tools.filter((t) => t.write)) {
        if (
          !/^(add|create|update|delete|reorder)_(document|entry|record|sentence|language|rule_set|morpheme|paradigm|script|phrase)$/.test(
            tool.name
          ) &&
          tool.name !== 'apply_changes'
        )
          expect(actionLabel(tool.name, locale), tool.name + ':' + locale).toBeTruthy()
        for (const key of Object.keys(tool.inputSchema.properties as object))
          expect(fieldLabel(key, locale), tool.name + '.' + key + ':' + locale).toBeTruthy()
      }
    }
  })
})
