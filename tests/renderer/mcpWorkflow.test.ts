/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from 'vitest'
import {
  createDoc,
  createLanguage,
  createLexeme,
  createMorpheme,
  createPhrase,
  createProject,
  createSentence
} from '$lib/core/factory'
import type { Project } from '$lib/core/model'
import { formatDocEmbed } from '$lib/core/docEmbeds'
import { workflowTools } from '$lib/mcp/workflowTools'
import type { McpContext } from '$lib/mcp/tools'

const tools = workflowTools()

function fixture(): {
  project: Project
  ctx: McpContext
  call: (name: string, args?: Record<string, unknown>) => any
  a: string
  b: string
  id: string
  phraseId: string
  lexemeId: string
  peerId: string
  docId: string
} {
  const project = createProject({
    name: '工作流测试',
    template: 'blank',
    appVersion: 'test',
    uiLocale: 'zh'
  })
  const a = createLanguage({ name: '甲', abbr: 'A' }).id
  project.languages[0].id = a
  project.languages.push(createLanguage({ name: '乙', abbr: 'B' }))
  const b = project.languages[1].id
  project.settings.defaultLanguageId = a
  const word = createLexeme(a, 'omi')
  const peer = createLexeme(a, 'op')
  word.senses[0].definition = { zh: '门' }
  peer.senses[0].definition = { zh: '水' }
  project.lexemes = [word, peer, createLexeme(b, 'omi')]
  project.morphemes = [createMorpheme(a), createMorpheme(b)]
  project.morphemes[0].form = 'mi'
  const s = createSentence(a)
  s.text = 'omi omi op'
  s.source = '原稿'
  s.translation = { zh: '原文的译文' }
  project.sentences = [s]
  const phrase = createPhrase(a, '问候')
  phrase.text = 'omi'
  phrase.variants = [{ text: 'op', note: '变体' }]
  project.phrasebook = [phrase]
  const d = createDoc(a, '本页')
  d.markdown = '# 标题\n\nomi 🌱 omi'
  project.docs = [d]
  const ctx: McpContext = {
    project: () => project,
    currentLanguageId: () => a,
    edit: vi.fn((fn: (p: Project) => void) => fn(project))
  }
  const call = (name: string, args: Record<string, unknown> = {}): any => {
    const t = tools.find((t) => t.name === name)
    if (!t) throw new Error('没有工具 ' + name)
    return t.run(args, ctx)
  }
  return {
    project,
    ctx,
    call,
    a,
    b,
    id: s.id,
    phraseId: phrase.id,
    lexemeId: word.id,
    peerId: peer.id,
    docId: d.id
  }
}

describe('工作流工具的边界', () => {
  it('名称唯一，字段有说明，所有工具先检查打开的项目', () => {
    const { ctx } = fixture()
    ctx.project = () => {
      throw new Error('无项目')
    }
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length)
    for (const t of tools) {
      expect(t.description).toBeTruthy()
      for (const f of Object.values(
        t.inputSchema.properties as Record<string, { description: string }>
      ))
        expect(f.description).toBeTruthy()
      expect(() => t.run({}, ctx)).toThrow('无项目')
    }
    expect(
      tools
        .filter((t) => t.write)
        .map((t) => t.name)
        .sort()
    ).toEqual(
      [
        'confirm_text_analysis',
        'edit_document_note',
        'edit_document_range',
        'insert_document_anchor',
        'insert_document_reference',
        'reanalyze_texts',
        'set_entry_relation',
        'set_entry_sources',
        'set_sense_example',
        'set_token_analysis'
      ].sort()
    )
  })
  it('嵌套参数、分页和重复 ID 在提交前校验', () => {
    const { ctx, id, call, lexemeId } = fixture()
    expect(() =>
      call('set_entry_sources', { lexemeId, sources: [{ kind: 'external', form: 'x', extra: 3 }] })
    ).toThrow(/extra/)
    expect(() => call('search_corpus', { limit: 51 })).toThrow(/limit/)
    expect(() => call('get_text_analysis', { id, candidateOffset: 1.5 })).toThrow(/candidateOffset/)
    expect(() => call('confirm_text_analysis', { ids: [id], confirmed: 'true' })).toThrow(
      /confirmed/
    )
    expect(() => call('reanalyze_texts', { ids: [id, id] })).toThrow(/重复/)
    expect(() => call('reanalyze_texts', { ids: [id, 'bad'] })).toThrow(/语料/)
    expect(ctx.edit).not.toHaveBeenCalled()
  })
})

describe('语料与短语', () => {
  it('未存过分析的记录在读取、重新试算与对照后仍原样保留', () => {
    const { project, ctx, id, phraseId, docId, call, lexemeId } = fixture()
    project.docs[0].markdown += '\n\n' + formatDocEmbed('sentence', id)
    const before = JSON.stringify(project)
    const tokens = call('get_text_analysis', { id, limit: 1 })
    expect(tokens).toMatchObject({ nextOffset: 1, total: 3 })
    expect(tokens.items[0].selected.lexemeId).toBe(lexemeId)
    expect(call('get_text_analysis', { id: phraseId, kind: 'phrase' }).items[0].surface).toBe('omi')
    expect(call('preview_reanalysis', { ids: [id] })).toMatchObject({
      saved: false,
      rows: [{ id, coverage: { total: 3 } }]
    })
    expect(call('compare_sentences', { ids: [id] }).rows[0]).toMatchObject({
      translation: '原文的译文',
      documents: [{ docId, kind: 'link' }]
    })
    expect(JSON.stringify(project)).toBe(before)
    expect(ctx.edit).not.toHaveBeenCalled()
  })
  it('只改第二个同形词，分段绑词条与语素，保留原有候选，可撤销确认', () => {
    const { project, ctx, id, call, lexemeId, peerId } = fixture()
    const args = { id, tokenIndex: 1, expectedSurface: 'omi' }
    const morphs = [
      { form: 'o', gloss: '首', lexemeId: peerId },
      { form: 'mi', gloss: '尾', morphemeId: project.morphemes[0].id, sep: '=' }
    ]
    call('set_token_analysis', { ...args, lexemeId, morphs })
    const s = project.sentences[0]
    expect(s.tokens[0].confirmed).toBe(false)
    expect(s.tokens[1].confirmed).toBe(true)
    const chosen = s.tokens[1].chosen
    expect(chosen).toBeGreaterThan(0)
    expect(s.tokens[1].analyses[chosen]).toMatchObject({ lexemeId, morphs })
    expect(call('search_corpus', { lexemeId: peerId, query: 'gloss=尾 source=原稿' }).total).toBe(1)
    call('reanalyze_texts', { ids: [id] })
    expect(s.tokens[1].analyses[s.tokens[1].chosen].morphs[1].sep).toBe('=')
    call('set_token_analysis', { ...args, candidateIndex: 0, confirmed: false })
    expect(s.tokens[1]).toMatchObject({ chosen: 0, confirmed: false })
    expect(ctx.edit).toHaveBeenCalledTimes(3)
  })
  it('批量确认、取消和强制清除，按变体检索短语并指派义项', () => {
    const { project, call, id, phraseId, lexemeId } = fixture()
    const s = project.sentences[0]
    expect(call('confirm_text_analysis', { ids: [id], confirmed: true }).changed).toBe(3)
    expect(call('search_corpus', { status: 'confirmed' }).items[0].id).toBe(id)
    expect(
      call('confirm_text_analysis', { ids: [id], confirmed: false, tokenIndices: [1] }).changed
    ).toBe(1)
    expect(s.tokens.map((t) => t.confirmed)).toEqual([true, false, true])
    call('reanalyze_texts', { ids: [id], force: true })
    expect(s.tokens.some((t) => t.confirmed)).toBe(false)
    expect(call('search_phrases', { query: 'text==op', category: '问候' }).items[0].id).toBe(
      phraseId
    )
    call('set_token_analysis', {
      id: phraseId,
      kind: 'phrase',
      tokenIndex: 0,
      expectedSurface: 'omi',
      lexemeId,
      senseId: project.lexemes[0].senses[0].id
    })
    expect(project.phrasebook[0].tokens?.[0].confirmed).toBe(true)
  })
  it('拒绝错位、越界、跨语言和不一致的候选参数，无半成品写入', () => {
    const { ctx, call, id, project, lexemeId } = fixture()
    const a = { id, tokenIndex: 0, expectedSurface: 'omi' }
    for (const override of [
      { candidateIndex: 99 },
      { candidateIndex: 0, lexemeId },
      { confirmed: true, expectedSurface: '!' },
      { lexemeId: project.lexemes[2].id },
      { morphs: [{ form: 'x', gloss: '', morphemeId: project.morphemes[1].id }] },
      { lexemeId, senseId: 'none' },
      { morphs: [{ form: 'x', gloss: 'x', sep: '=' }] }
    ]) {
      expect(() => call('set_token_analysis', { ...a, ...override })).toThrow()
    }
    expect(ctx.edit).not.toHaveBeenCalled()
    expect(project.sentences[0].tokens).toEqual([])
  })
})

describe('词条互链', () => {
  it('显式关联和自动反查分开，按义项去重', () => {
    const { project, call, id, lexemeId } = fixture()
    const a = { lexemeId, senseId: project.lexemes[0].senses[0].id, sentenceId: id, linked: true }
    expect(call('set_sense_example', a).changed).toBe(true)
    expect(call('set_sense_example', a).changed).toBe(false)
    const found = call('find_entry_examples', { lexemeId })
    expect(found.items.map((i: any) => i.kind)).toEqual(['sentence', 'phrase', 'doc'])
    expect(found.senses[0].examples).toEqual([id])
    call('set_sense_example', { ...a, linked: false })
    expect(project.lexemes[0].senses[0].examples).toEqual([])
  })
  it('添加同反义关系同步双方，自定义关系仅单向，图谱可 JSON 序列化', () => {
    const { project, call, lexemeId, peerId } = fixture()
    const args = { lexemeId, targetId: peerId, kind: 'antonym', linked: true }
    call('set_entry_relation', args)
    expect(project.lexemes[1].relations).toEqual([{ lexemeId, kind: 'antonym' }])
    expect(call('set_entry_relation', args).changed).toBe(false)
    const graph = JSON.parse(JSON.stringify(call('get_entry_graph', { lexemeId })))
    expect(graph.nodes.length).toBeGreaterThan(1)
    expect(graph.edges.some((e: any) => e.label.value === 'antonym')).toBe(true)
    call('set_entry_relation', { ...args, linked: false })
    call('set_entry_relation', { ...args, kind: '附注' })
    expect(project.lexemes[1].relations).toEqual([])
    expect(project.lexemes[0].relations).toEqual([{ kind: '附注', lexemeId: peerId }])
  })
  it('按顺序保留来源、校验显式间接循环和未知形式键，展开同源词对照', () => {
    const { project, call, lexemeId, peerId } = fixture()
    const sources = [
      { kind: 'lexeme', id: peerId },
      { kind: 'external', form: 'x', language: '甲' }
    ]
    call('set_entry_sources', { lexemeId, sources, type: 'compound' })
    call('set_entry_sources', { lexemeId: project.lexemes[2].id, sources: [sources[0]] })
    const e = call('get_entry_etymology', { lexemeId })
    expect(e.sources.items.map((s: any) => s.resolvedForm)).toEqual(['op', 'x'])
    const g = call('compare_related_entries', { lexemeId }).groups[0]
    expect(call('compare_related_entries', { lexemeId, rootKey: g.root.key }).items).toHaveLength(2)
    expect(() =>
      call('set_entry_sources', { lexemeId: peerId, sources: [{ kind: 'lexeme', id: lexemeId }] })
    ).toThrow(/循环/)
    expect(() =>
      call('set_entry_sources', { lexemeId, sources: [{ ...sources[0], formKey: 'none' }] })
    ).toThrow(/形式键/)
    expect(project.lexemes[0].etymology.sources).toHaveLength(2)
  })
})

describe('文档局部编辑', () => {
  it('定位第二次出现的文字并替换，拦截旧位置和拆开的字符', () => {
    const { ctx, project, call, docId } = fixture()
    const a = call('inspect_document', {
      docId,
      section: 'matches',
      query: 'omi',
      offset: 1,
      limit: 1
    })
    const revision = a.revision
    const input = { docId, revision, ...a.items[0], expectedText: 'omi', replacement: '新' }
    expect(() =>
      call('edit_document_range', { ...input, start: project.docs[0].markdown.indexOf('🌱') + 1 })
    ).toThrow(/范围/)
    const result = call('edit_document_range', input)
    expect(result.revision).not.toBe(revision)
    expect(project.docs[0].markdown).toBe('# 标题\n\nomi 🌱 新')
    expect(() => call('edit_document_range', input)).toThrow(/改变/)
    expect(ctx.edit).toHaveBeenCalledTimes(1)
  })
  it('临时预览清理不可信 HTML，解析命中和缺失的项目引用，不改变正文', () => {
    const { ctx, project, call, docId, lexemeId } = fixture()
    const source =
      '<script>alert(1)</script><p onclick="bad()">' +
      formatDocEmbed('lexeme', lexemeId) +
      ' [[不存在]]</p>'
    const r = call('preview_document', { docId, source, format: 'html' })
    expect(r.html.text).toContain(lexemeId)
    expect(r.html.text).not.toMatch(/script|onclick|alert/)
    expect(r.missing).toBe(1)
    expect(project.docs[0].markdown).not.toBe(source)
    expect(ctx.edit).not.toHaveBeenCalled()
  })
  it.each(['html', 'markdown'] as const)(
    '在 %s 正文插入并解析命名书签、链接、稳定 ID 和注释',
    (format) => {
      const { project, call, docId, lexemeId } = fixture()
      const d = project.docs[0]
      d.format = format
      d.markdown = format === 'html' ? '<p>正文</p>' : '正文'
      const position = format === 'html' ? 5 : 2
      const inspect = (section: string): any => call('inspect_document', { docId, section })
      const state = (): any => ({ docId, revision: inspect('source').revision })
      const target = call('list_document_targets', { docId, kind: 'lexeme', query: 'omi' }).items[0]
      expect(target.id).toBe(lexemeId)
      call('insert_document_anchor', { ...state(), position, action: 'bookmark', key: '原文' })
      expect(inspect('anchors').items[0].key).toBe('原文')
      expect(() =>
        call('insert_document_anchor', { ...state(), position, action: 'bookmark', key: '原文' })
      ).toThrow(/同名/)
      call('insert_document_anchor', {
        ...state(),
        position,
        action: 'link',
        key: '原文',
        label: '回到原文'
      })
      call('insert_document_reference', {
        ...state(),
        position,
        kind: 'lexeme',
        targetId: lexemeId
      })
      expect(inspect('references').items[0].target.id).toBe(lexemeId)
      expect(inspect('paragraphs').items[0].text).toContain('omi')
      const { noteId } = call('edit_document_note', {
        ...state(),
        action: 'add',
        kind: 'sidenote',
        text: '原注',
        position
      })
      call('edit_document_note', { ...state(), action: 'update', noteId, text: '新注' })
      expect(inspect('notes').items[0]).toMatchObject({
        id: noteId,
        text: '新注',
        kind: 'sidenote'
      })
      call('edit_document_note', { ...state(), action: 'remove', noteId })
      expect(inspect('notes').items).toEqual([])
      expect(d.markdown).not.toContain(noteId)
      const foot = call('edit_document_note', { ...state(), action: 'add', text: '页脚', position })
      expect(foot.kind).toBe('footnote')
      expect(call('preview_document', { docId }).html.text).toContain('页脚')
    }
  )
})

// 模拟响应式工程。所有层级都只允许在 edit 回调内写入，传给客户端的结果应可直接复制。
it('全部工作流支持代理工程，试算不写，编辑仅在授权回调内发生', () => {
  const { project, ctx, call, id, lexemeId, peerId, docId } = fixture()
  let editing = false
  let commits = 0
  const cache = new WeakMap<object, object>()
  function protect<T extends object>(target: T): T {
    if (cache.has(target)) return cache.get(target) as T
    const proxy = new Proxy(target, {
      get(o, k, receiver) {
        const v = Reflect.get(o, k, receiver)
        return typeof v === 'object' && v !== null ? protect(v) : v
      },
      set(o, k, value) {
        if (!editing) throw Error('回调外写入 ' + String(k))
        return Reflect.set(o, k, value)
      },
      deleteProperty(o, k) {
        if (!editing) throw Error('回调外删除 ' + String(k))
        return Reflect.deleteProperty(o, k)
      }
    })
    cache.set(target, proxy)
    cache.set(proxy, proxy)
    return proxy
  }
  const proxied = protect(project)
  ctx.project = () => proxied
  ctx.edit = (fn) => {
    editing = true
    try {
      fn(proxied)
      commits++
    } finally {
      editing = false
    }
  }
  const checked = new Set<string>()
  function run(name: string, args: Record<string, unknown>): any {
    checked.add(name)
    const v = call(name, args)
    expect(() => structuredClone(v)).not.toThrow()
    return v
  }
  run('reanalyze_texts', { ids: [id] })
  run('set_token_analysis', { id, tokenIndex: 0, expectedSurface: 'omi', lexemeId })
  run('confirm_text_analysis', { ids: [id], confirmed: true })
  run('set_entry_sources', { lexemeId, sources: [{ kind: 'lexeme', id: peerId }] })
  run('set_entry_relation', { lexemeId, targetId: peerId, kind: 'synonym', linked: true })
  run('set_sense_example', {
    lexemeId,
    senseId: project.lexemes[0].senses[0].id,
    sentenceId: id,
    linked: true
  })
  const stamp = (): string => run('inspect_document', { docId }).revision
  run('edit_document_range', {
    docId,
    revision: stamp(),
    start: 0,
    end: 0,
    replacement: '文档\n\n'
  })
  run('insert_document_anchor', {
    docId,
    revision: stamp(),
    position: 0,
    action: 'bookmark',
    key: 'start'
  })
  run('insert_document_reference', {
    docId,
    revision: stamp(),
    position: 0,
    kind: 'lexeme',
    targetId: lexemeId
  })
  run('edit_document_note', { docId, revision: stamp(), position: 0, action: 'add', text: '注释' })
  const snapshot = JSON.stringify(proxied)
  run('search_corpus', {})
  run('search_phrases', {})
  run('get_text_analysis', { id })
  run('preview_reanalysis', { ids: [id] })
  run('compare_sentences', { ids: [id] })
  run('find_entry_examples', { lexemeId })
  run('get_entry_graph', { lexemeId })
  run('compare_related_entries', { lexemeId })
  run('get_entry_etymology', { lexemeId })
  run('inspect_document', { docId, section: 'references' })
  run('preview_document', { docId })
  run('list_document_targets', { docId, kind: 'doc' })
  expect(checked).toEqual(new Set(tools.map((t) => t.name)))
  expect(JSON.stringify(proxied)).toBe(snapshot)
  expect(commits).toBe(10)
})

it('构形组合超限时拒绝试算和写入，仍可查看已存的分析、源码和不涉及构形的目标', () => {
  const { project, call, ctx, id, docId } = fixture()
  call('reanalyze_texts', { ids: [id] })
  project.categories = Array.from({ length: 6 }, (_, i) => ({
    id: 'dim' + i,
    name: { zh: '维度' + i },
    values: Array.from({ length: 10 }, (_, j) => ({
      id: 'v' + i + '-' + j,
      abbr: String(j),
      name: { zh: String(j) }
    }))
  }))
  project.paradigms = [
    {
      id: 'oversized',
      name: { zh: '测试' },
      dimensionIds: project.categories.map((c) => c.id),
      variants: [],
      disabledSlots: [],
      generators: {},
      inheritsFrom: null
    }
  ]
  expect(call('get_text_analysis', { id }).total).toBe(3)
  expect(call('inspect_document', { docId }).text).toBe(project.docs[0].markdown)
  expect(call('list_document_targets', { docId, kind: 'lexeme' }).total).toBe(3)
  expect(() => call('list_document_targets', { docId, kind: 'paradigm' })).toThrow(/维度组合/)
  expect(() =>
    call('preview_document', {
      docId,
      source: formatDocEmbed('paradigm', 'oversized', { sub: 'slot' })
    })
  ).toThrow(/维度组合/)
  expect(() => call('preview_reanalysis', { ids: [id] })).toThrow(/维度组合/)
  expect(() => call('reanalyze_texts', { ids: [id] })).toThrow(/维度组合/)
  expect(ctx.edit).toHaveBeenCalledTimes(1)
})

it('部分取消确认不保存本来没有分析的其他语料', () => {
  const { call, project, id, a } = fixture()
  const another = createSentence(a)
  another.text = 'omi'
  project.sentences.push(another)
  call('confirm_text_analysis', { ids: [id], confirmed: true })
  call('confirm_text_analysis', { ids: [id, another.id], confirmed: false })
  expect(another.tokens).toEqual([])
})

it('编辑或移除 CRLF 文档中的脚注定义，保持其余换行不变', () => {
  const { call, project, docId } = fixture()
  const d = project.docs[0]
  d.markdown = '正文[^n]\r\n\r\n[^n]: 注释\r\n\r\n结尾。'
  const rev = (): string => call('inspect_document', { docId }).revision
  call('edit_document_note', {
    docId,
    revision: rev(),
    noteId: 'n',
    action: 'update',
    text: '改注'
  })
  expect(d.markdown).toBe('正文[^n]\r\n\r\n[^n]: 改注\r\n\r\n结尾。')
  call('edit_document_note', { docId, revision: rev(), noteId: 'n', action: 'remove' })
  expect(d.markdown).toBe('正文\r\n\r\n\r\n\r\n结尾。')
  call('edit_document_note', { docId, revision: rev(), action: 'add', text: '新注', position: 2 })
  expect(d.markdown).toContain('结尾。\r\n\r\n[^1]: 新注')
})

it('不在同页链接会改变自身目标地址或 ID 重复时写入', () => {
  const { call, ctx, project, docId } = fixture()
  const d = project.docs[0]
  d.markdown = '# Test'
  const { revision } = call('inspect_document', { docId })
  expect(() =>
    call('insert_document_anchor', { docId, revision, action: 'link', key: 'test', position: 6 })
  ).toThrow(/地址/)
  project.docs.push({ ...d })
  expect(() =>
    call('edit_document_range', { docId, revision, start: 0, end: 2, replacement: '' })
  ).toThrow(/唯一/)
  expect(ctx.edit).not.toHaveBeenCalled()
})
