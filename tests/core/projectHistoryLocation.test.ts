import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLexeme, createSentence } from '$lib/core/factory'
import { projectStateHarness, type StateHarness } from '../helpers/projectStateHarness'
import type { ProjectState } from '$lib/state/project.svelte'
import type { HistoryLocation } from '$lib/ui/historyLocation'
import { createScript } from '$lib/core/factory'
import { writeTtf } from '$lib/script/fontWriter'
import { parseFont } from '$lib/script/fontParse'
import { applyFontImportMerges, planFontImport } from '$lib/script/fontImport'

let api: StateHarness, states: ProjectState[]
const position = (section: 'lexicon' | 'corpus', id: string | null): HistoryLocation => ({
  section,
  languageId: 'language',
  view: { kind: section === 'lexicon' ? 'lexeme' : 'sentence', id, lang: 'language' },
  scroll: 250,
  search: '',
  inspectorOpen: true,
  inspectorScroll: 480,
  field: {
    selector: '[data-sense-id="specific-sense"] textarea',
    group: '[data-sense-id="specific-sense"]'
  }
})
beforeAll(async () => {
  api = await projectStateHarness()
})
beforeEach(() => {
  vi.useFakeTimers()
  states = []
  api.ui.restores = []
  api.ui.historyLocation = null
})
afterEach(() => {
  states.forEach((state) => state.close())
  vi.useRealTimers()
})
function setup() {
  const p = api.createProject({
    name: 'Public history QA',
    template: 'blank',
    appVersion: 'test',
    uiLocale: 'en'
  })
  const l = p.languages[0]
  l.id = 'language'
  p.settings.defaultLanguageId = l.id
  p.lexemes = [createLexeme(l.id, 'before')]
  p.sentences = [createSentence(l.id)]
  const state = new api.ProjectState()
  state.load(p, null)
  states.push(state)
  return { state, p: state.project! }
}

describe('真实 ProjectState 全局撤销定位', () => {
  it('确认重导把字体与旧重复卡的变化隔成一笔Undo，代表ID稳定', async () => {
    const { state, p } = setup(),
      script = createScript('Legacy'),
      font = writeTtf({
        familyName: 'Legacy',
        ascender: 800,
        descender: -200,
        glyphs: [{ codepoints: [65, 97], advance: 600, contours: [] }]
      })
    script.font.dataUrl = 'original-font'
    script.glyphs = ['A', 'a'].map((char, i) => ({
      id: 'legacy-' + i,
      char,
      value: char,
      name: '',
      category: 'letter',
      notes: ''
    }))
    p.languages[0].scripts.push(script)
    state.touch()
    await vi.advanceTimersByTimeAsync(450)
    const live = p.languages[0].scripts[0],
      before = JSON.stringify(live)
    p.lexemes[0].lemma = 'Edit before import'
    state.touch()
    const preview = planFontImport(parseFont(font), live, 'same', [], {
      sameSourceBytes: true,
      category: () => 'letter'
    })
    state.transaction(() => {
      applyFontImportMerges(live, preview)
      live.font.dataUrl = 'aliased-font'
      state.touch()
    })
    state.undo(false)
    expect(JSON.stringify(live)).toBe(before)
    expect(p.lexemes[0].lemma).toBe('Edit before import')
    state.redo()
    expect(live.glyphs.map((g) => g.id)).toEqual(['legacy-0'])
    expect(live.font.dataUrl).toBe('aliased-font')
    state.undo(false)
    state.undo(false)
    expect(p.lexemes[0].lemma).toBe('before')
  })
  it('离开词库后Undo/Redo仍关联编辑时的具体义项及滚动', async () => {
    const { state, p } = setup()
    api.ui.historyLocation = position('lexicon', p.lexemes[0].id)
    p.lexemes[0].senses[0].definition.en = 'changed'
    state.touch()
    await vi.advanceTimersByTimeAsync(450)
    api.ui.historyLocation = position('corpus', p.sentences[0].id)
    state.undo()
    expect(api.ui.restores.at(-1)).toMatchObject({
      section: 'lexicon',
      scroll: 250,
      inspectorScroll: 480,
      field: { selector: '[data-sense-id="specific-sense"] textarea' }
    })
    expect(p.lexemes[0].senses[0].definition.en).toBeUndefined()
    state.redo()
    expect(p.lexemes[0].senses[0].definition.en).toBe('changed')
    expect(api.ui.restores.at(-1)?.section).toBe('lexicon')
  })
  it('400ms内跨页编辑分成两步，不会同时撤掉词库和语料', async () => {
    const { state, p } = setup()
    api.ui.historyLocation = position('lexicon', p.lexemes[0].id)
    p.lexemes[0].lemma = 'word edit'
    state.touch()
    await Promise.resolve()
    api.ui.historyLocation = position('corpus', p.sentences[0].id)
    p.sentences[0].text = 'sentence edit'
    state.touch()
    await Promise.resolve()
    state.undo()
    expect(p.sentences[0].text).toBe('')
    expect(p.lexemes[0].lemma).toBe('word edit')
    expect(api.ui.restores.at(-1)?.section).toBe('corpus')
    state.undo()
    expect(p.lexemes[0].lemma).toBe('before')
    expect(api.ui.restores.at(-1)?.section).toBe('lexicon')
  })
  it('新增与删除分别保存前后有效选择；恢复或换项目清空定位', async () => {
    const { state, p } = setup()
    const old = p.lexemes[0].id
    api.ui.historyLocation = position('lexicon', old)
    const added = createLexeme('language', 'new')
    p.lexemes.push(added)
    api.ui.historyLocation = position('lexicon', added.id)
    state.touch()
    await Promise.resolve()
    state.undo()
    expect(api.ui.restores.at(-1)?.view?.id).toBe(old)
    state.redo()
    expect(api.ui.restores.at(-1)?.view?.id).toBe(added.id)
    api.ui.historyLocation = position('lexicon', added.id)
    p.lexemes.splice(1, 1)
    api.ui.historyLocation = position('lexicon', null)
    state.touch()
    await Promise.resolve()
    state.undo()
    expect(api.ui.restores.at(-1)?.view?.id).toBe(added.id)
    state.redo()
    expect(api.ui.restores.at(-1)?.view?.id).toBeNull()
    state.load(
      api.createProject({ name: 'Other', template: 'blank', appVersion: 'test', uiLocale: 'en' }),
      null
    )
    state.undo()
    expect(api.ui.restores).toEqual([])
  })
  it('崩溃回退不触发全局定位', () => {
    const { state, p } = setup()
    api.ui.historyLocation = position('lexicon', p.lexemes[0].id)
    p.lexemes[0].lemma = 'broken'
    state.touch()
    expect(state.recoverFromCrash()).toBe(true)
    expect(api.ui.restores).toEqual([])
  })
})
