/** 只用内存里的空白项目。每次重建工具表，和 MCP 桥接层的调用方式相同。 */
import { describe, expect, it, vi } from 'vitest'
import { createLanguage, createLexeme, createProject, createSentence } from '$lib/core/factory'
import type { Project } from '$lib/core/model'
import { exchangeTools } from '$lib/mcp/exchangeTools'
import { importConfirmation } from '$lib/mcp/exchangeImport'
import type { McpContext } from '$lib/mcp/tools'

type Args = Record<string, unknown>
function fixture() {
  const p = createProject({ name: 'test', template: 'blank', appVersion: 'test', uiLocale: 'en' })
  const a = createLanguage({ name: 'Alpha', abbr: 'aa' })
  const b = createLanguage({ name: 'Beta', abbr: 'bb' })
  p.languages = [a, b]
  p.settings.glossLanguages = ['en', 'zh']
  const edit = vi.fn((callback: (project: Project) => void) => callback(p))
  const ctx: McpContext = { project: () => p, currentLanguageId: () => a.id, edit }
  const call = (name: string, args: Args): Args =>
    exchangeTools()
      .find((t) => t.name === name)!
      .run(args, ctx) as Args
  const preview = (args: Args): Args => call('preview_import', args)
  const commit = ({ previewId, target, languageId }: Args): Args =>
    call('import_data', { previewId, target, languageId })
  return { p, a, b, edit, ctx, call, preview, commit }
}

describe('MCP 数据交换', () => {
  it('另一窗口编辑后即使更新时间没变化也要重新预览', () => {
    const { ctx, preview, commit, edit } = fixture()
    let revision = '1'
    ctx.revision = () => revision
    const result = preview({ target: 'lexemes', format: 'lines', text: 'a' })
    revision = '2'
    expect(() => commit(result)).toThrow(/预览/)
    expect(edit).not.toHaveBeenCalled()
  })

  it('可在代理工程上提交，确认框展示保存在本地的真实摘要，不能由后续调用替换', () => {
    const { p, ctx, preview, commit } = fixture()
    const proxy = new Proxy(p, {})
    ctx.project = () => proxy
    ctx.edit = (fn) => fn(proxy)
    const result = preview({ target: 'lexemes', text: 'lemma,definition\nabc,verified' })
    const summary = importConfirmation(proxy, { ...result, sample: [{ lemma: 'forged' }] })
    expect(summary).toContain('verified')
    expect(summary).not.toContain('forged')
    expect(summary.length).toBeLessThanOrEqual(1201)
    commit(result)
    expect(p.lexemes[0].lemma).toBe('abc')
  })
  it('同一工程只保留最近四份预览，过期时拒绝提交', () => {
    const { preview, commit, edit } = fixture()
    const now = vi.spyOn(Date, 'now').mockReturnValue(100000)
    try {
      const list = Array.from({ length: 5 }, (_, i) =>
        preview({ target: 'lexemes', format: 'lines', text: 'a' + i })
      )
      expect(() => commit(list[0])).toThrow(/预览/)
      now.mockReturnValue(700001)
      expect(() => commit(list[4])).toThrow(/预览/)
      expect(edit).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
  })

  it('每个工具都要求打开项目，只有提交会写工程', () => {
    const { ctx } = fixture()
    ctx.project = () => {
      throw new Error('未打开工程')
    }
    for (const t of exchangeTools()) expect(() => t.run({}, ctx)).toThrow('未打开工程')
    expect(
      exchangeTools()
        .filter((t) => t.write)
        .map((t) => t.name)
    ).toEqual(['import_data'])
  })

  it('预览不会改旧词、反向关系、词类、特征或方言，提交是一个可撤销步骤', () => {
    const { a, p, edit, preview, commit } = fixture()
    const word = createLexeme(a.id, 'a')
    p.lexemes.push(word)
    const before = JSON.stringify(p)
    const result = preview({
      target: 'lexemes',
      format: 'csv',
      text: 'word,meaning,type,variety,relation,feature,source\nb,"one, two",class,regional,a,round,a',
      columns: [
        'lemma',
        'definition',
        'pos',
        'dialects',
        'relation:synonym',
        'feature:shape',
        'protoForm:' + a.id
      ]
    })
    expect(result).toMatchObject({
      created: 1,
      updated: 0,
      sample: [{ lemma: 'b', definition: ['one, two'], relations: 1, sources: 1 }]
    })
    expect(JSON.stringify(p)).toBe(before)
    expect(edit).not.toHaveBeenCalled()
    const out = commit(result)
    const b = p.lexemes[1]
    expect(out.ids).toEqual([b.id])
    expect(edit).toHaveBeenCalledTimes(1)
    expect(p.lexemes[0].relations).toEqual([{ kind: 'synonym', lexemeId: b.id }])
    expect(b.etymology.sources).toEqual([{ kind: 'lexeme', id: word.id }])
    expect(b.posId).toBe(p.posList.at(-1)?.id)
    expect(b.dialectIds).toEqual([a.dialects[0].id])
    expect(b.features[p.categories.at(-1)!.id]).toBe(p.categories.at(-1)!.values[0].id)
    expect(() => commit(result)).toThrow(/预览/)
  })

  it('合并只能显式启用，保留原 id、未映射的字段和其它语言的同形词', () => {
    const { p, a, b, preview, commit } = fixture()
    const original = createLexeme(a.id, 'abc')
    original.notes = 'keep'
    const other = createLexeme(b.id, 'abc')
    p.lexemes.push(original, other)
    const p1 = preview({
      target: 'lexemes',
      text: 'lemma,definition\nabc,new',
      overwriteExisting: true
    })
    expect(p1).toMatchObject({ created: 0, updated: 1 })
    expect(p.lexemes[0].senses[0].definition).toEqual({})
    commit(p1)
    expect(p.lexemes[0]).toMatchObject({
      id: original.id,
      notes: 'keep',
      senses: [{ definition: { en: 'new' } }]
    })
    expect(p.lexemes[1]).toEqual(other)
    expect(preview({ target: 'lexemes', text: 'lemma,definition\nabc,new' })).toMatchObject({
      created: 1,
      updated: 0
    })
  })

  it('预览不能跨语言、项目或版本使用，也不能替换输入', () => {
    const { p, b, preview, commit, call, edit } = fixture()
    const result = preview({ target: 'morphemes', text: 'form,type,gloss\na,root,X' })
    expect(() => commit({ ...result, languageId: b.id })).toThrow()
    expect(() => fixture().commit(result)).toThrow()
    expect(() =>
      call('import_data', {
        previewId: result.previewId,
        languageId: result.languageId,
        target: result.target,
        text: 'x'
      })
    ).toThrow()
    p.meta.updatedAt = 'change'
    expect(() => commit(result)).toThrow(/预览/)
    expect(edit).not.toHaveBeenCalled()
  })

  it('支持语素表、带多行引号的表格和逐行短语，去重与 UI 相同', () => {
    const { p, preview, commit, call } = fixture()
    commit(
      preview({
        target: 'morphemes',
        format: 'tsv',
        text: 'form\ttype\tgloss\tmeaning_en\n-a\tsuffix\tX\tdescription'
      })
    )
    expect(p.morphemes[0]).toMatchObject({
      form: '-a',
      type: 'suffix',
      gloss: 'X',
      meaning: { en: 'description' }
    })
    const result = preview({
      target: 'sentences',
      text: 'text,translation:en,source\n"b\nc",test,ref\nB C,other,ref'
    })
    expect(result).toMatchObject({ created: 1, skipped: 1 })
    commit(result)
    expect(p.sentences[0]).toMatchObject({
      text: 'b\nc',
      translation: { en: 'test' },
      source: 'ref'
    })
    expect(preview({ target: 'sentences', format: 'lines', text: 'B C' })).toMatchObject({
      previewId: null,
      skipped: 1
    })
    commit(preview({ target: 'phrasebook', format: 'lines', text: 'a, b\na b\nA B' }))
    expect(p.phrasebook.map((x) => x.text)).toEqual(['a, b', 'a b'])
    for (const target of ['sentences', 'phrasebook']) {
      const { text } = call('export_data', { target, format: 'json' })
      const other = fixture()
      other.commit(other.preview({ target, format: 'json', text }))
      expect(other.p.sentences.length + other.p.phrasebook.length).toBe(
        target === 'sentences' ? 1 : 2
      )
    }
  })

  it('文档只接受传入的正文，清理活动内容，整批失败不写入', () => {
    const { p, preview, commit, call } = fixture()
    const doc = { name: 'intro.md', content: '# Hello\nText' }
    for (const name of ['../local.md', 'C:\\local.md', 'https://example.org/x.md', 'other.js'])
      expect(() => preview({ target: 'docs', documents: [doc, { name, content: 'x' }] })).toThrow()
    const result = preview({
      target: 'docs',
      documents: [
        doc,
        {
          name: 'test.html',
          content:
            '<title>Page</title><style>body{color:red}</style><p onclick="bad()">Text</p><img src="https://example.org/x"><script>bad()</script>'
        }
      ]
    })
    expect(p.docs).toHaveLength(0)
    commit(result)
    expect(p.docs.map((d) => d.title)).toEqual(['Hello', 'Page'])
    expect(p.docs[0].importGroup).toBeTruthy()
    expect(p.docs[0].importGroup).toBe(p.docs[1].importGroup)
    expect(p.docs[1].markdown).toBe('<p>Text</p>')
    p.docs[0].sourcePath = 'private/path.md'
    const { text } = call('export_data', { target: 'docs', format: 'json' })
    expect(text).not.toContain('private/path')
    expect(preview({ target: 'docs', format: 'json', text })).toMatchObject({ created: 2 })
  })

  it('拒绝越界、错误列、原型属性、未知格式和其它语言', () => {
    const { preview, edit, call } = fixture()
    const cases: Args[] = [
      { text: 'a'.repeat(256001) },
      { text: 'lemma\n' + 'a\n'.repeat(501) },
      { text: 'meaning\nx' },
      { text: 'lemma,language\na,bb' },
      { text: 'lemma,meaning\na,b', columns: ['lemma', 'form:__proto__'] },
      { text: 'lemma\na', overwriteExisting: 'true' },
      { text: 'lemma\na', path: 'x' },
      { text: 'lemma\na', languageId: 'other' },
      {
        target: 'sentences',
        format: 'json',
        text: '{"format":"qonlang-corpus","sentences":[{"text":"a","translation":{"__proto__":"x"}}]}'
      },
      { target: 'phrasebook', text: 'a,b', columns: ['text', '__proto__'], hasHeader: false }
    ]
    for (const test of cases) expect(() => preview({ target: 'lexemes', ...test })).toThrow()
    expect(() => call('export_data', { target: 'lexemes', format: 'json' })).toThrow()
    expect(() => call('export_data', { target: 'lexemes', format: 'csv', limit: 501 })).toThrow()
    expect(edit).not.toHaveBeenCalled()
  })

  it('导出按记录及文本两层分页，代理对不会在分片边界拆开', () => {
    const { call, p, a, b } = fixture()
    p.lexemes.push(
      createLexeme(a.id, 'a😀b'),
      createLexeme(a.id, 'bc'),
      createLexeme(b.id, 'another')
    )
    const q = { target: 'lexemes', format: 'lines', limit: 1, length: 2 }
    const first = call('export_data', q)
    expect(first).toMatchObject({ text: 'a', total: 2, nextOffset: 1, nextStart: 1 })
    expect(call('export_data', { ...q, start: first.nextStart })).toMatchObject({
      text: '😀',
      nextStart: 3
    })
    expect(call('export_data', { ...q, offset: first.nextOffset })).toMatchObject({
      text: 'bc',
      nextOffset: null,
      nextStart: null
    })
    expect(() => call('export_data', { ...q, ids: [p.lexemes[2].id] })).toThrow()
    for (const format of ['csv', 'tsv', 'html', 'markdown'])
      expect(call('export_data', { target: 'lexemes', format }).text).toContain('a😀b')
  })

  it('按语言查询面板统计与质量提示，按词源寻找跨语言同源词', () => {
    const { call, p, a, b } = fixture()
    const root = createLexeme(a.id, 'k')
    const first = createLexeme(a.id, 'ka')
    const second = createLexeme(b.id, 'ke')
    first.etymology.sources = [{ kind: 'lexeme', id: root.id }]
    second.etymology.sources = [{ kind: 'lexeme', id: root.id }]
    first.relations = [{ kind: 'related', lexemeId: 'absent' }]
    p.lexemes.push(root, first, second, createLexeme(a.id, 'ka'))
    p.sentences.push(createSentence(a.id))
    expect(call('language_stats', { target: 'lexemes', breakdown: 'byInitial' })).toMatchObject({
      summary: { total: 3, duplicateLemmas: 1 },
      items: [{ n: 3 }]
    })
    expect(call('check_data', { kind: 'duplicate', limit: 1 })).toMatchObject({
      total: 2,
      nextOffset: 1,
      counts: { brokenReference: 1, unanalyzed: 1, noDefinition: 3 }
    })
    expect(call('compare_cognates', { lexemeId: first.id })).toMatchObject({
      groups: [{ root: { key: 'l:' + root.id }, total: 2, languageCount: 2 }]
    })
    expect(call('compare_cognates', { lexemeId: first.id, rootKey: 'l:' + root.id })).toMatchObject(
      { items: [{ word: { id: first.id } }, { word: { id: second.id } }] }
    )
    expect(() => call('language_stats', { breakdown: '__proto__' })).toThrow()
  })
})
