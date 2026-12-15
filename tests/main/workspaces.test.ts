import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { WorkspaceStore } from '../../src/main/workspaces'
import {
  encodeWorkspaceValue,
  decodeWorkspaceValue,
  workspaceMemory,
  normalizeWorkspaceState,
  type WorkspaceState,
  type WorkspaceView
} from '../../src/shared/workspace'
const temporary: string[] = []
afterEach(async () => {
  for (const path of temporary.splice(0)) {
    expect(resolve(path).startsWith(join(resolve(tmpdir()), 'qonlang-workspace-'))).toBe(true)
    await fs.rm(path, { recursive: true, force: true })
  }
})
const view = (id: string): WorkspaceView => ({
  view: { kind: 'lexeme', id, lang: 'qa-lang' },
  languageId: 'qa-lang',
  search: 'tag==public',
  scroll: 483,
  inspectorOpen: true,
  inspectorScroll: 177,
  editor: { selector: '#lx-notes', start: 3, end: 7, direction: 'backward', top: 80, left: 0 },
  scrolls: [{ key: 'shell-main', top: 32, left: 0 }],
  memory: workspaceMemory('lexicon', {
    selectedId: id,
    colFilters: { pos: new Set(['n', 'v']) },
    sortKey: 'lemma',
    secret: 'not persisted'
  })
})
const state = (projectId = 'qa-project'): WorkspaceState => ({
  version: 1,
  projectId,
  section: 'lexicon',
  views: { lexicon: view('qa-word') }
})
describe('本机工作位置', () => {
  it.each(['corpus', 'phrasebook'] as const)(
    '%s 的中央列表和检视器各自恢复目录与筛选',
    (section) => {
      const memory = {
        folderId: 'main',
        directoryRoot: false,
        selectedId: 'active',
        folderView: true,
        browserFolderId: 'inspector',
        browserRoot: false,
        directoryFilter: 'doc'
      }
      const encoded = workspaceMemory(section, {
        ...memory,
        body: 'secret',
        importTarget: { folderId: 'draft' }
      })
      expect(encoded).toEqual(memory)
      const original = {
        ...state(),
        section,
        views: { [section]: { ...view('active'), memory: encoded } }
      }
      const restored = normalizeWorkspaceState(
        JSON.parse(JSON.stringify(original)),
        original.projectId
      )
      expect(restored?.views[section]?.memory).toEqual(memory)
    }
  )
  it('保留列筛选的Set/Map与编辑选区，不收工程正文或导入临时对象', () => {
    const value = new Map([['pos', new Set(['n', 'v'])]])
    expect(decodeWorkspaceValue(encodeWorkspaceValue(value)!)).toEqual(value)
    expect(
      workspaceMemory('docs', {
        view: 'edit',
        editorPositions: new Map([['doc1', { start: 4, end: 4, top: 20 }]]),
        markdown: 'private-body',
        bench: { words: [] }
      })
    ).toEqual({
      view: 'edit',
      editorPositions: encodeWorkspaceValue(new Map([['doc1', { start: 4, end: 4, top: 20 }]]))
    })
    expect(state().views.lexicon!.memory).not.toHaveProperty('secret')
  })
  it('无效版本/工程不恢复，未知模块和危险键不会污染对象', () => {
    expect(normalizeWorkspaceState({ ...state(), version: 2 }, 'qa-project')).toBeNull()
    expect(normalizeWorkspaceState(state(), 'another')).toBeNull()
    const value = JSON.parse(JSON.stringify(state()))
    value.views.unknown = view('wrong')
    value.views.lexicon.memory.__proto__ = { polluted: true }
    value.views.lexicon.scroll = -100
    value.views.lexicon.editor.end = Infinity
    const restored = normalizeWorkspaceState(value, 'qa-project')!
    expect(restored.views).not.toHaveProperty('unknown')
    expect(restored.views.lexicon!.scroll).toBe(0)
    expect({}).not.toHaveProperty('polluted')
    expect(restored.views.lexicon!.editor!.start).toBe(3)
  })
  it('只读写sidecar，重新实例化后恢复选中/筛选/光标，并合并不同窗口模块', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'qonlang-workspace-'))
    temporary.push(root)
    const file = join(root, 'public.laim.json')
    await fs.writeFile(file, 'synthetic original')
    const identity = { projectId: 'qa-project', path: file, handleKey: null },
      store = new WorkspaceStore(join(root, 'positions'))
    await store.save(identity, state())
    await Promise.all([
      store.save(identity, {
        ...state(),
        section: 'docs',
        views: {
          docs: { ...view('qa-doc'), view: { id: 'qa-doc', kind: 'doc', docView: 'split' } }
        }
      }),
      store.save(identity, {
        ...state(),
        section: 'corpus',
        views: { corpus: view('qa-sentence') }
      })
    ])
    const restored = await new WorkspaceStore(join(root, 'positions')).load(identity)
    expect(Object.keys(restored!.views).sort()).toEqual(['corpus', 'docs', 'lexicon'])
    expect(restored!.views.lexicon!.editor).toEqual(state().views.lexicon!.editor)
    expect(decodeWorkspaceValue(restored!.views.lexicon!.memory.colFilters)).toEqual({
      pos: new Set(['n', 'v'])
    })
    expect(await fs.readFile(file, 'utf8')).toBe('synthetic original')
    const snapshot = await store.load({ ...identity, path: null })
    expect(snapshot!.views.docs!.view!.id).toBe('qa-doc')
  })
  it('同名不同路径不串位置，路径别名归同一键', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'qonlang-workspace-'))
    temporary.push(root)
    const file = join(root, 'one.laim.json'),
      two = join(root, 'two.laim.json')
    await fs.writeFile(file, 'one')
    await fs.writeFile(two, 'two')
    const store = new WorkspaceStore(join(root, 'positions')),
      identity = { projectId: 'qa-project', path: file, handleKey: null }
    await store.save(identity, state())
    expect(await store.load({ ...identity, path: two })).toBeNull()
    expect(
      (await store.load({ ...identity, path: join(root, 'sub', '..', 'one.laim.json') }))?.views
        .lexicon?.view?.id
    ).toBe('qa-word')
  })
  it('保存子窗位置不改变主窗当前模块，随后的读取包含已完成的写入', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'qonlang-workspace-'))
    temporary.push(root)
    const identity = { projectId: 'qa-project', path: null, handleKey: null },
      store = new WorkspaceStore(join(root, 'positions'))
    const save = store.request({ operation: 'save', identity, state: state() })
    const loaded = (await store.request({ operation: 'load', identity })) as WorkspaceState
    await save
    expect(loaded.section).toBe(state().section)
    await store.request({
      operation: 'save',
      identity,
      positionOnly: true,
      state: { ...state(), section: 'corpus', views: { corpus: view('qa-sentence') } }
    })
    const latest = await store.load(identity)
    expect(latest?.section).toBe(loaded.section)
    expect(latest?.views.corpus?.view?.id).toBe('qa-sentence')
  })
})
