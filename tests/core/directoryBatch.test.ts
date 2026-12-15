import { describe, expect, it } from 'vitest'
import { createDoc, createProject, createPhrase, createSentence } from '$lib/core/factory'
import {
  deleteDirectoryItems,
  directoryMoveTargets,
  directorySelectionCounts,
  moveDirectoryItems
} from '$lib/core/directoryBatch'
import { collectDirectoryExport, directoryFiles, directoryJson } from '$lib/core/directoryExport'
import {
  createProjectClipboard,
  pasteProjectClipboard,
  type ProjectClipboardRef
} from '$lib/core/projectFolders'
import { PatchHistory } from '$lib/core/patchHistory'
import { formatDocEmbed } from '$lib/core/docEmbeds'

const folder = (id: string): ProjectClipboardRef => ({ id, kind: 'folder' })
const mixed: ProjectClipboardRef[] = [
  folder('child'),
  { kind: 'sentence', id: 'same' },
  { kind: 'doc', id: 'same' },
  { kind: 'phrase', id: 'same' }
]
function fixture() {
  const p = createProject({ name: 'QA', uiLocale: 'en', appVersion: '1.3.1', template: 'blank' })
  const lang = p.languages[0].id
  p.folders = [
    { id: 'outer', name: 'Source' },
    { id: 'child', name: 'Child', parentId: 'outer' },
    { id: 'nested', name: 'Next', parentId: 'child' },
    { id: 'leaf', name: 'Leaf', parentId: 'nested' },
    { id: 'target', name: 'Other' },
    { id: 'conflict', name: 'Next', parentId: 'outer' }
  ]
  const sentence = createSentence(lang)
  sentence.id = 'same'
  sentence.folderId = 'outer'
  sentence.text = 'qa-sentence'
  const phrase = createPhrase(lang)
  phrase.id = 'same'
  phrase.folderId = 'outer'
  phrase.text = 'qa-phrase'
  const doc = createDoc(lang, 'One')
  doc.id = 'same'
  doc.folderId = 'outer'
  doc.markdown = '## Text\n\n' + formatDocEmbed('sentence', sentence.id)
  p.sentences = [sentence, { ...sentence, id: 'sub', folderId: 'child', text: '=1+2' }]
  p.phrasebook = [phrase, { ...phrase, id: 'deep', folderId: 'nested', text: 'deeper' }]
  p.docs = [
    doc,
    { ...doc, id: 'otherDoc', title: 'Other', markdown: 'private sibling' },
    {
      ...doc,
      id: 'childDoc',
      folderId: 'child',
      title: '../CON',
      format: 'html',
      markdown: '<p>content</p><script>unsafe()</script>'
    }
  ]
  return p
}
describe('文件夹批量编辑', () => {
  it('按类型区分重复 ID，重复选择只执行一次', () => {
    expect(directorySelectionCounts(fixture(), [...mixed, ...mixed])).toEqual({
      folders: 1,
      records: 3
    })
  })
  it('只列可用目标，拒绝自身、后代、原目录和同名覆盖', () => {
    const p = fixture()
    expect(directoryMoveTargets(p, mixed).map((x) => x.id)).toEqual(['', 'target', 'conflict'])
    p.folders!.push({ id: 'taken', name: 'Child', parentId: 'target' })
    const original = JSON.stringify(p)
    for (const id of ['child', 'nested', 'leaf', 'outer', 'target', 'missing', ''])
      expect(moveDirectoryItems(p, mixed, id)).toBe(false)
    expect(JSON.stringify(p)).toBe(original)
  })
  it('移动目录树与三类独立记录，整批撤销并重做', () => {
    const history = new PatchHistory(fixture()),
      p = history.value,
      original = JSON.stringify(p)
    expect(
      moveDirectoryItems(p, [...mixed, folder('nested'), { kind: 'phrase', id: 'deep' }], 'target')
    ).toBe(true)
    expect(p.folders!.find((f) => f.id === 'child')?.parentId).toBe('target')
    expect(p.folders!.find((f) => f.id === 'nested')?.parentId).toBe('child')
    expect(p.phrasebook.map((x) => x.folderId)).toEqual(['target', 'nested'])
    expect(p.sentences.map((x) => x.folderId)).toEqual(['target', 'child'])
    expect(p.docs.map((x) => x.folderId)).toEqual(['target', 'outer', 'child'])
    const moved = JSON.stringify(p)
    expect(history.commit()).toBe(true)
    expect(history.undo()).toBe(true)
    expect(JSON.stringify(p)).toBe(original)
    expect(history.redo()).toBe(true)
    expect(JSON.stringify(p)).toBe(moved)
  })
  it('根目录与 Default 规则不同', () => {
    const p = fixture()
    expect(moveDirectoryItems(p, mixed, '')).toBe(false)
    expect(moveDirectoryItems(p, mixed, '', true)).toBe(true)
    expect(p.folders!.find((f) => f.id === 'child')?.parentId).toBeUndefined()
    expect(p.sentences[0].folderId).toBeUndefined()
    expect(p.docs[0].folderId).toBeUndefined()
    expect(p.phrasebook[0].folderId).toBeUndefined()
    expect(p.docs[2].folderId).toBe('child')
    expect(moveDirectoryItems(p, [{ kind: 'doc', id: 'childDoc' }], '')).toBe(true)
  })
  it('只删显式选择，未选的记录、子目录提升，冲突按序号分开', () => {
    const history = new PatchHistory(fixture()),
      p = history.value,
      original = JSON.stringify(p)
    expect(deleteDirectoryItems(p, mixed)).toBe(true)
    expect(p.folders!.map((f) => f.id)).not.toContain('child')
    expect(p.folders!.find((f) => f.id === 'nested')).toMatchObject({
      parentId: 'outer',
      name: 'Next (2)'
    })
    expect(p.folders!.find((f) => f.id === 'conflict')?.name).toBe('Next')
    expect(p.sentences.map((x) => [x.id, x.folderId])).toEqual([['sub', 'outer']])
    expect(p.docs.map((x) => [x.id, x.folderId])).toEqual([
      ['otherDoc', 'outer'],
      ['childDoc', 'outer']
    ])
    expect(p.phrasebook.map((x) => [x.id, x.folderId])).toEqual([['deep', 'nested']])
    history.commit()
    expect(history.undo()).toBe(true)
    expect(JSON.stringify(p)).toBe(original)
  })
  it('删除连续父层后，未选内容归入最近的保留目录', () => {
    const p = fixture()
    expect(deleteDirectoryItems(p, [folder('outer'), folder('child'), folder('nested')])).toBe(true)
    expect(p.phrasebook[1].folderId).toBeUndefined()
    expect(p.folders!.find((f) => f.id === 'leaf')?.parentId).toBeUndefined()
  })
  it.each(['readonly', 'stale', 'default', 'ambiguous'])('拒绝 %s 且不部分写入', (mode) => {
    const p = fixture()
    const refs = [...mixed]
    if (mode === 'readonly') p.meta.readOnly = true
    if (mode === 'stale') refs.push({ kind: 'doc', id: 'no-longer-here' })
    if (mode === 'default') refs.push(folder(''))
    if (mode === 'ambiguous') p.docs.push({ ...p.docs[0] })
    const before = JSON.stringify(p)
    expect(moveDirectoryItems(p, refs, 'target')).toBe(false)
    expect(deleteDirectoryItems(p, refs)).toBe(false)
    expect(JSON.stringify(p)).toBe(before)
  })
})
describe('多选导出', () => {
  it('按需复用可回导 JSON，混合选择包含所选子树且不包含未选的兄弟节点', () => {
    const p = fixture(),
      before = JSON.stringify(p)
    for (const [ref, format] of [
      [mixed[1], 'qonlang-corpus'],
      [mixed[3], 'qonlang-phrasebook']
    ] as const)
      expect(JSON.parse(directoryJson(collectDirectoryExport(p, [ref])!)).format).toBe(format)
    const selection = collectDirectoryExport(p, [
      ...mixed,
      folder('nested'),
      { kind: 'phrase', id: 'deep' }
    ])!
    const data = JSON.parse(directoryJson(selection))
    expect(data.format).toBe('qonlang-directory')
    expect(data.folders).toHaveLength(3)
    expect(data.folders[0].parentId).toBeUndefined()
    expect(data.docs).toHaveLength(2)
    expect(data.phrases).toHaveLength(2)
    expect(data.sentences).toHaveLength(2)
    expect(JSON.stringify(data)).not.toContain('private sibling')
    expect(JSON.stringify(p)).toBe(before)
  })
  it('分文件导出净化 HTML、展开引用、保留原文，名称不得逃逸或重名覆盖', () => {
    const p = fixture()
    p.folders![1].name = '../../.\\evil'
    p.docs.push({ ...p.docs[2], id: 'copy' })
    const selected = collectDirectoryExport(p, mixed)!
    const files = directoryFiles(p, selected, 'Qonlang-test', 'missing')
    const keys = Object.keys(files)
    expect(keys.filter((k) => k.endsWith('.html'))).toHaveLength(3)
    expect(
      keys.every(
        (k) => k.startsWith('Qonlang-test/') && !k.split('/').includes('..') && !k.includes('\\')
      )
    ).toBe(true)
    expect(files['Qonlang-test/001-One.html']).toContain('qa-sentence')
    expect(files['Qonlang-test/001-One.md']).toContain('[[qon:sentence:same]]')
    expect(Object.values(files).join('')).not.toMatch(/<script>|private sibling/)
    expect(
      Object.entries(files).find(([k]) => k.includes('/001-') && k.endsWith('/corpus.csv'))?.[1]
    ).toContain("'=1+2")
    expect(
      Object.entries(files).find(([k]) => k.includes('/001-') && k.endsWith('/corpus.json'))?.[1]
    ).toContain('"=1+2"')
    expect(JSON.parse(files['Qonlang-test/index.json']).records).toHaveLength(7)
    expect(() => directoryFiles(p, selected, '../evil', 'missing')).toThrow()
  })
  it('仅导出所选文档使用的共享字体，原 Markdown 和样式独立保留', () => {
    const p = fixture()
    const doc = p.docs[0]
    doc.css = '/* original */\nbody { font-family: "QonDoc-Selected"; color: #456; }'
    p.settings.documentFonts = [
      { family: 'QonDoc-Selected', source: 'data:font/woff2;base64,d09GMgAAAAA=' },
      { family: 'QonDoc-Other', source: 'data:font/woff2;base64,d09GMgAAAAE=' }
    ]
    const selected = collectDirectoryExport(p, [mixed[2]])!
    const data = JSON.parse(directoryJson(selected))
    expect(data.docs[0].css).toBe(doc.css)
    expect(data.documentFonts.map((f: { family: string }) => f.family)).toEqual(['QonDoc-Selected'])
    const files = directoryFiles(p, selected, 'Qonlang-test', 'missing')
    expect(files['Qonlang-test/001-One.css']).toBe(doc.css)
    expect(files['Qonlang-test/001-One.md']).toBe(doc.markdown)
    expect(files['Qonlang-test/001-One.html']).toContain(p.settings.documentFonts[0].source)
    expect(JSON.stringify(files)).not.toContain(p.settings.documentFonts[1].source)
  })
  it('导出不使已经签发的复制/剪切凭证失效', () => {
    const p = fixture()
    const copy = createProjectClipboard(p, [mixed[1]], 'copy')!
    expect(collectDirectoryExport(p, mixed)).toBeTruthy()
    expect(pasteProjectClipboard(p, copy, 'target').ok).toBe(true)
  })
})
