import { describe, expect, it, vi } from 'vitest'
import { createProject, createDoc, createPhrase, createSentence } from '$lib/core/factory'
import { createProjectClipboard, pasteProjectClipboard } from '$lib/core/projectFolders'
import type { Project } from '$lib/core/model'
import { directoryTools } from '$lib/mcp/directoryTools'
import type { McpContext } from '$lib/mcp/tools'

type Args = Record<string, unknown>
function fixture() {
  const p = createProject({
    template: 'blank',
    name: 'Directory',
    appVersion: 'test',
    uiLocale: 'en'
  })
  const language = p.languages[0].id
  p.folders = [
    { id: 'a', name: 'Folder', tags: ['featured'] },
    { id: 'child', name: 'Child', parentId: 'a' },
    { id: 'target', name: 'Target' },
    { id: 'occupied', name: 'Folder', parentId: 'target' }
  ]
  const sentence = {
    ...createSentence(language),
    id: 'same',
    text: 'Sentence',
    folderId: 'child',
    translation: { en: 'transcribed' }
  }
  const phrase = { ...createPhrase(language), id: 'same', text: 'Phrase', folderId: 'a' }
  p.sentences.push(sentence)
  p.phrasebook.push(phrase)
  const intro = {
    ...createDoc(language, 'Intro'),
    id: 'source',
    sourcePath: 'intro.md',
    importGroup: 'book',
    folderId: 'a',
    markdown: [
      '[direct](qon-doc:next%3Apage#section%202)',
      '[relative](page.html#heading)',
      '[[qon:sentence:same|example]] [[qon:phrase:same]] [[doc:Page|read]]',
      '[outside](qon-doc:outside#other)',
      '`[[qon:sentence:same]]`',
      '~~~',
      '[code](qon-doc:next%3Apage#section)',
      '~~~'
    ].join('\n')
  }
  const page = {
    ...createDoc(language, 'Page'),
    id: 'next:page',
    format: 'html' as const,
    sourcePath: 'page.html',
    importGroup: 'book',
    folderId: 'child',
    markdown:
      '<a href="qon-doc:source#part">A</a><a data-qon-inline="qon:doc:source|go">B</a><p data-qon-ref="qon:sentence:same">C</p><code>[[qon:phrase:same]]</code>'
  }
  p.docs.push(intro, page, { ...createDoc(null, 'Other'), id: 'outside' })
  let revision = 0
  const edit = vi.fn((fn: (project: Project) => void) => {
    fn(p)
    revision++
  })
  const ctx: McpContext = {
    project: () => p,
    currentLanguageId: () => language,
    revision: () => String(revision),
    edit
  }
  const call = (name: string, args: Args): Args =>
    directoryTools()
      .find((t) => t.name === name)!
      .run(args, ctx) as Args
  const browse = (args: Args = {}): Args => call('browse_directory', args)
  const manage = (args: Args, preview: Args = browse()): Args =>
    call('manage_directory', { ...args, projectId: preview.projectId, revision: preview.revision })
  return { p, language, ctx, edit, browse, manage, call }
}
const selection = {
  action: 'copy',
  items: [
    { kind: 'folder', id: 'a' },
    { kind: 'folder', id: 'child' },
    { kind: 'phrase', id: 'same' }
  ],
  targetFolderId: 'target'
}

describe('MCP 共享目录', () => {
  it('只有管理工具写入，两项都需要打开工程', () => {
    expect(directoryTools().map((t) => [t.name, !!t.write])).toEqual([
      ['browse_directory', false],
      ['manage_directory', true]
    ])
    const { ctx } = fixture()
    ctx.project = () => {
      throw Error('未打开工程')
    }
    for (const t of directoryTools()) expect(() => t.run({}, ctx)).toThrow('未打开工程')
  })
  it('按目录和语言浏览，能按译文、标签、类型过滤及分页', () => {
    const { p, browse, language, edit } = fixture()
    const before = JSON.stringify(p)
    expect(browse()).toMatchObject({
      folderId: '',
      total: 3,
      results: [{ id: 'a' }, { id: 'target' }, { id: 'outside', kind: 'doc' }]
    })
    expect(browse({ query: 'FEATURED' })).toMatchObject({ total: 1, results: [{ id: 'a' }] })
    expect(browse({ folderId: 'child' })).toMatchObject({
      depth: 2,
      path: [{ id: 'a' }, { id: 'child' }],
      total: 2,
      parentId: 'a'
    })
    expect(browse({ recursive: true, kind: 'doc', languageId: language, limit: 1 })).toMatchObject({
      total: 2,
      nextOffset: 1,
      results: [{ id: 'source' }]
    })
    expect(
      browse({ recursive: true, kind: 'doc', languageId: language, limit: 1, offset: 1 })
    ).toMatchObject({ total: 2, nextOffset: null, results: [{ id: 'next:page' }] })
    expect(browse({ folderId: 'a', recursive: true, query: 'TRANSCRIBED' })).toMatchObject({
      total: 1,
      results: [{ kind: 'sentence', name: 'Sentence' }]
    })
    expect(JSON.stringify(p)).toBe(before)
    expect(edit).not.toHaveBeenCalled()
  })
  it('复制子树去重并避让重名，重连同批文档、语料和短语，保留原文与工程剪贴板', () => {
    const { p, browse, manage, edit } = fixture()
    const clip = createProjectClipboard(p, [{ kind: 'doc', id: 'outside' }], 'copy')!
    const before = JSON.stringify(p)
    const preview = browse(selection)
    expect(preview).toMatchObject({
      count: 6,
      applied: false,
      changed: true,
      byKind: { folder: 2, doc: 2, sentence: 1, phrase: 1 },
      renamed: [{ id: 'a', name: 'Folder (2)' }],
      linksUpdated: 8
    })
    expect(JSON.stringify(p)).toBe(before)
    expect(edit).not.toHaveBeenCalled()
    const originals = p.docs.map((d) => d.markdown)
    const out = manage(selection, preview)
    expect(out).toMatchObject({ applied: true, count: 6, linksUpdated: 8, revision: '1' })
    expect(edit).toHaveBeenCalledTimes(1)
    const [folder, child] = p.folders!.slice(4)
    expect(folder).toMatchObject({ name: 'Folder (2)', parentId: 'target' })
    expect(child).toMatchObject({ name: 'Child', parentId: folder.id })
    expect(p.folders!.find((f) => f.id === 'occupied')?.name).toBe('Folder')
    expect(out.items).toMatchObject([
      { resultId: folder.id },
      { resultId: child.id },
      { resultId: p.phrasebook[1].id }
    ])
    const [intro, page] = p.docs.slice(3)
    const sentence = p.sentences[1],
      phrase = p.phrasebook[1]
    expect(sentence.folderId).toBe(child.id)
    expect(phrase.folderId).toBe(folder.id)
    expect(sentence.id).not.toBe(phrase.id)
    expect(intro.importGroup).toBe(page.importGroup)
    expect(intro.importGroup).not.toBe('book')
    expect(intro.markdown).toContain('[direct](qon-doc:' + page.id + '#section%202)')
    expect(intro.markdown).toContain('[relative](qon-doc:' + page.id + '#heading)')
    expect(intro.markdown).toContain('[[qon:sentence:' + sentence.id + '|example]]')
    expect(intro.markdown).toContain('[[qon:phrase:' + phrase.id + ']]')
    expect(intro.markdown).toContain('[[qon:doc:' + page.id + ':')
    expect(intro.markdown).toContain('[outside](qon-doc:outside#other)')
    expect(intro.markdown).toContain('`[[qon:sentence:same]]`')
    expect(intro.markdown).toContain('[code](qon-doc:next%3Apage#section)')
    expect(page.markdown).toContain('href="qon-doc:' + intro.id + '#part"')
    expect(page.markdown).toContain('data-qon-inline="qon:doc:' + intro.id + '|go"')
    expect(page.markdown).toContain('data-qon-ref="qon:sentence:' + sentence.id + '"')
    expect(page.markdown).toContain('<code>[[qon:phrase:same]]</code>')
    expect(p.docs.slice(0, 3).map((d) => d.markdown)).toEqual(originals)
    expect(pasteProjectClipboard(p, clip, 'target').ok).toBe(true)
  })
  it('移动保留稳定 ID 和已有对象，回到根层时去掉 folderId，不为无变化的移动新增撤销步骤', () => {
    const { p, manage, edit } = fixture()
    const original = p.docs[0]
    const op = { ...selection, action: 'move' }
    expect(manage(op)).toMatchObject({
      applied: true,
      linksUpdated: 0,
      items: [{ resultId: 'a' }, { resultId: 'child' }, { resultId: 'same' }]
    })
    expect(p.folders![0]).toMatchObject({ id: 'a', parentId: 'target', name: 'Folder (2)' })
    expect(p.docs[0]).toBe(original)
    expect(p.docs[0].folderId).toBe('a')
    expect(p.sentences[0].folderId).toBe('child')
    expect(manage(op)).toMatchObject({ applied: false, changed: false })
    expect(edit).toHaveBeenCalledTimes(1)
    expect(
      manage({
        action: 'move',
        targetFolderId: '',
        items: [
          { kind: 'sentence', id: 'same' },
          { kind: 'doc', id: 'source' }
        ]
      })
    ).toMatchObject({ applied: true, count: 2 })
    expect(p.sentences[0].folderId).toBeUndefined()
    expect(p.docs[0].folderId).toBeUndefined()
    expect(p.phrasebook[0].folderId).toBe('a')
    expect(edit).toHaveBeenCalledTimes(2)
  })
  it('拒绝循环、错误来源、过期版本、外部路径和只读写入，全部失败时工程不变', () => {
    const { p, browse, manage, call, edit } = fixture()
    const before = JSON.stringify(p)
    for (const op of [
      { ...selection, targetFolderId: 'child' },
      { ...selection, action: 'move', targetFolderId: 'a' },
      { ...selection, items: [...selection.items, { kind: 'doc', id: 'missing' }] },
      { ...selection, targetFolderId: 'missing' },
      { ...selection, items: [{ kind: 'folder', id: '' }] },
      { ...selection, items: Array(101).fill({ kind: 'doc', id: 'source' }) },
      { ...selection, action: 'delete' },
      { ...selection, path: 'C:\\test' }
    ]) {
      expect(() => browse(op)).toThrow()
      expect(() => manage(op)).toThrow()
    }
    expect(() => browse({ folderId: 'missing' })).toThrow()
    expect(() => browse({ limit: 101 })).toThrow()
    expect(() => call('manage_directory', selection)).toThrow()
    expect(() => manage(selection, { ...browse(), revision: 'stale' })).toThrow(/版本/)
    expect(() => manage(selection, { ...browse(), projectId: 'other' })).toThrow(/切换/)
    expect(JSON.stringify(p)).toBe(before)
    p.meta.readOnly = true
    expect(browse(selection)).toMatchObject({ applied: false, count: 6 })
    expect(() => manage(selection)).toThrow(/只读/)
    expect(edit).not.toHaveBeenCalled()
  })
  it('浏览旧工程不会提前迁移，语料和文档目录旧 ID 冲突时仍能精确移动', () => {
    const { p, language, browse, manage } = fixture()
    delete p.folders
    p.corpusFolders = [{ id: 'common', name: 'Corpus', languageId: language }]
    p.docFolders = [{ id: 'common', name: 'Docs' }]
    p.sentences[0].folderId = 'common'
    p.docs[0].folderId = 'common'
    const result = browse({ kind: 'folder' }).results as Args[]
    const folder = result.find((x) => x.name === 'Docs')!.id
    expect(folder).not.toBe('common')
    expect(browse({ folderId: folder })).toMatchObject({
      total: 1,
      results: [{ kind: 'doc', id: 'source' }]
    })
    expect(p.folders).toBeUndefined()
    expect(p.docs[0].folderId).toBe('common')
    manage({ action: 'move', items: [{ kind: 'folder', id: folder }], targetFolderId: 'common' })
    expect(p.docs[0].folderId).toBe(folder)
    expect(p.sentences[0].folderId).toBe('common')
    expect(browse({ folderId: 'common', recursive: true })).toMatchObject({ total: 3 })
  })
})
