import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createLexeme, createScript, createSense, createSentence } from '$lib/core/factory'
import { projectToCsv } from '$lib/core/projectCsv'
import { parseProject } from '$lib/core/serialize'
import { projectStateHarness, type StateHarness } from '../helpers/projectStateHarness'
import type { ProjectState } from '$lib/state/project.svelte'

let api: StateHarness, states: ProjectState[]
const target = { path: '/own-qa/project.laim.json', handleKey: null, name: 'project.laim.json' }
function fixture() {
  const p = api.createProject({
    name: 'History integration',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.1.5'
  })
  const word = createLexeme(p.languages[0].id, 'before')
  p.lexemes.push(word)
  const state = new api.ProjectState()
  state.load(p, target)
  states.push(state)
  return { state, p: state.project!, word: state.project!.lexemes[0] }
}
beforeAll(async () => {
  api = await projectStateHarness()
})
beforeEach(() => {
  vi.useFakeTimers()
  states = []
  api.platform.saveProject = vi.fn(async (savedTarget) => savedTarget ?? target)
  api.platform.saveSnapshot = vi.fn(async () => {})
  api.platform.addRecent = vi.fn(async () => {})
  api.platform.setDirty = vi.fn()
  api.diskControl.run = null
  api.ui.choose = vi.fn(async () => 'cancel')
  api.ui.messages.length = 0
})
afterEach(() => {
  states.forEach((state) => state.close())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('actual Svelte project state incremental history', () => {
  it('replays public project collection deletions and nested glyph, class and document edits exactly', () => {
    const source = parseProject(readFileSync('examples/Aelith.laim.json', 'utf8'))
    const state = new api.ProjectState()
    state.load(source, target)
    states.push(state)
    const p = state.project!,
      before = JSON.stringify(p)
    p.lexemes.splice(0, 2)
    p.morphemes.reverse()
    const language = p.languages.find((l) => l.classes.length)!
    language.classes[0].members.push('qa-unit')
    p.ruleSets[0].text += '\n; QA'
    p.paradigms.splice(0, 1)
    p.docs[0].markdown += '\nQA'
    p.phrasebook.reverse()
    p.languages[0].scripts.push(createScript('QA drawing'))
    const script = p.languages[0].scripts.at(-1)!
    script.glyphs.push({
      id: 'qa-glyph',
      char: 'x',
      name: '',
      value: 'x',
      category: '',
      notes: '',
      drawing: {
        advance: 900,
        strokes: [
          {
            width: 40,
            points: [
              [0, 0],
              [100, 100]
            ]
          }
        ]
      }
    })
    script.glyphs[0].drawing!.strokes[0].points.splice(1, 0, [50, 30])
    state.touch()
    vi.advanceTimersByTime(401)
    const after = JSON.stringify(p)
    state.undo()
    expect(JSON.stringify(p)).toBe(before)
    state.redo()
    expect(JSON.stringify(p)).toBe(after)
  })
  it('retains Svelte reactive dictionaries with literal prototype-like and integer keys', () => {
    const { state, word } = fixture()
    word.features = JSON.parse('{"toString":"initial","constructor":"initial"}')
    state.touch()
    vi.advanceTimersByTime(401)
    Reflect.set(word.features, 'toString', 'literal')
    Reflect.set(word.features, 'constructor', 'custom')
    word.features['2'] = 'two'
    word.features['1'] = 'one'
    state.touch()
    vi.advanceTimersByTime(401)
    const keys = Object.keys(word.features)
    expect(keys).toEqual(['1', '2', 'toString', 'constructor'])
    state.undo()
    expect(word.features).toEqual({ toString: 'initial', constructor: 'initial' })
    state.redo()
    expect(Object.keys(word.features)).toEqual(keys)
    expect(JSON.parse(JSON.stringify(word.features))).toEqual({
      '1': 'one',
      '2': 'two',
      toString: 'literal',
      constructor: 'custom'
    })
  })
  it('invalidates the root session view while retaining unchanged reactive children during undo', () => {
    const { state, p, word } = fixture(),
      projectIdentity = p
    const first = word.senses[0],
      second = createSense()
    word.lemma = 'edited'
    word.senses.push(second)
    word.senses.reverse()
    word.features.test = 'feature'
    p.sentences.push(createSentence(word.languageId))
    state.touch()
    vi.advanceTimersByTime(401)
    expect(state.canUndo).toBe(true)
    state.undo()
    expect(state.project).not.toBe(projectIdentity)
    expect(state.project!.lexemes[0]).toBe(word)
    expect(word.lemma).toBe('before')
    expect(word.senses).toHaveLength(1)
    expect(word.senses[0]).toBe(first)
    expect(Object.keys(word.features)).toEqual([])
    expect(p.sentences).toHaveLength(0)
    state.redo()
    expect(word.lemma).toBe('edited')
    expect(word.senses[1]).toBe(first)
    expect(word.features.test).toBe('feature')
    expect(p.sentences).toHaveLength(1)
  })
  it('records repeated deletion and restoration of a Svelte-backed field including literal keys', () => {
    const { state, word } = fixture()
    word.features.alpha = 'A'
    word.features.beta = 'B'
    state.touch()
    vi.advanceTimersByTime(401)
    delete word.features.alpha
    state.touch()
    vi.advanceTimersByTime(401)
    state.undo()
    expect(Object.keys(word.features)).toEqual(['alpha', 'beta'])
    expect(word.features.alpha).toBe('A')
    state.redo()
    expect(Object.keys(word.features)).toEqual(['beta'])
    word.features.alpha = 'new'
    state.touch()
    vi.advanceTimersByTime(401)
    state.undo()
    expect('alpha' in word.features).toBe(false)
    state.redo()
    expect(word.features.alpha).toBe('new')
  })
  it('preserves holes, length and whole-array replacement through actual Svelte proxies', () => {
    const { state, word } = fixture(),
      first = word.senses[0]
    word.senses.push(createSense(), createSense())
    state.touch()
    vi.advanceTimersByTime(401)
    word.senses.length = 0
    state.touch()
    vi.advanceTimersByTime(401)
    state.undo()
    expect(word.senses).toHaveLength(3)
    expect(word.senses[0]).toBe(first)
    state.redo()
    expect(word.senses).toHaveLength(0)
    state.undo()
    word.senses = [word.senses[2], word.senses[0]]
    state.touch()
    vi.advanceTimersByTime(401)
    state.undo()
    expect(word.senses).toHaveLength(3)
    expect(word.senses[0]).toBe(first)
  })
  it('groups rapid touches, bounds 60 steps and forks redo after an independent edit', () => {
    const { state, word } = fixture()
    for (let n = 1; n <= 65; n++) {
      word.lemma = String(n)
      state.touch()
      vi.advanceTimersByTime(401)
    }
    for (let n = 0; n < 60; n++) state.undo()
    expect(word.lemma).toBe('5')
    expect(state.canUndo).toBe(false)
    expect(state.canRedo).toBe(true)
    word.lemma = 'branch-a'
    state.touch()
    word.lemma = 'branch-b'
    state.touch()
    state.redo()
    expect(word.lemma).toBe('branch-b')
    expect(state.canRedo).toBe(false)
    state.undo()
    expect(word.lemma).toBe('5')
  })
  it('cancels pending and idle callbacks when loading or closing a different project', () => {
    const callbacks: IdleRequestCallback[] = []
    vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
      callbacks.push(cb)
      return callbacks.length
    })
    const { state, word } = fixture()
    word.lemma = 'pending'
    state.touch()
    vi.advanceTimersByTime(401)
    const other = api.createProject({
      name: 'Other',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.5'
    })
    state.load(other, target)
    callbacks[0]({} as IdleDeadline)
    expect(state.canUndo).toBe(false)
    expect(state.project!.meta.name).toBe('Other')
    state.close()
    expect(state.project).toBeNull()
    expect(state.canRedo).toBe(false)
  })
  it('rolls back incomplete changes on crash, then permits undoing a recent completed step', () => {
    const { state, word } = fixture()
    word.lemma = 'one'
    state.touch()
    vi.advanceTimersByTime(401)
    word.lemma = 'half'
    word.senses.push(createSense())
    state.touch()
    expect(state.recoverFromCrash()).toBe(true)
    expect(word.lemma).toBe('one')
    expect(word.senses).toHaveLength(1)
    expect(state.recoverFromCrash()).toBe(true)
    expect(word.lemma).toBe('before')
    expect(state.recoverFromCrash()).toBe(false)
  })
  it('preserves an edit made while disk preparation is pending and saves the next revision', async () => {
    const { state, word } = fixture()
    let finish!: (text: string) => void,
      captured = ''
    api.diskControl.run = (text) => {
      captured = text
      return new Promise((resolve) => {
        finish = resolve
      })
    }
    word.lemma = 'saved-version'
    state.touch()
    const saving = state.save()
    word.lemma = 'later-version'
    state.touch()
    finish(captured)
    expect(await saving).toBe(false)
    expect(state.dirty).toBe(true)
    const calls = vi.mocked(api.platform.saveProject).mock.calls
    expect(parseProject(calls[0][1]).lexemes[0].lemma).toBe('saved-version')
    api.diskControl.run = null
    expect(await state.save()).toBe(true)
    expect(state.dirty).toBe(false)
    state.undo()
    expect(word.lemma).toBe('saved-version')
  })
  it('saves the latest revision when a second manual save is requested during the first write', async () => {
    const { state, word } = fixture()
    let release!: () => void
    api.diskControl.run = (text) =>
      new Promise<string>((resolve) => {
        release = () => resolve(text)
      })
    word.lemma = 'first'
    state.touch()
    const first = state.save()
    word.lemma = 'second'
    state.touch()
    const second = state.save()
    api.diskControl.run = null
    release()
    expect(await first).toBe(false)
    expect(await second).toBe(true)
    expect(
      vi
        .mocked(api.platform.saveProject)
        .mock.calls.map((call) => parseProject(call[1]).lexemes[0].lemma)
    ).toEqual(['first', 'second'])
    expect(state.dirty).toBe(false)
  })
  it('detects bound writes without touch even if another snapshot already committed their patches', async () => {
    const { state, word } = fixture()
    let finish!: (text: string) => void,
      captured = ''
    api.diskControl.run = (text) => {
      captured = text
      return new Promise((resolve) => {
        finish = resolve
      })
    }
    word.lemma = 'first'
    state.touch()
    const saving = state.save()
    word.lemma = 'later without touch'
    await state.snapshot()
    finish(captured)
    expect(await saving).toBe(false)
    expect(state.dirty).toBe(true)
    expect(
      parseProject(vi.mocked(api.platform.saveProject).mock.calls[0][1]).lexemes[0].lemma
    ).toBe('first')
    expect(word.lemma).toBe('later without touch')
  })
  it.each(['snapshot-clear', 'recent-write'] as const)(
    'retains dirty state for late untouched bindings during %s',
    async (phase) => {
      const { state, word } = fixture()
      let finish!: () => void
      const gate = () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
      if (phase === 'snapshot-clear')
        api.platform.saveSnapshot = vi.fn(async (text) => {
          if (text === null) await gate()
        })
      else api.platform.addRecent = vi.fn(gate)
      word.lemma = 'first'
      state.touch()
      const saving = state.save()
      for (let i = 0; i < 8; i++) await Promise.resolve()
      word.lemma = 'late binding'
      finish()
      expect(await saving).toBe(false)
      expect(state.dirty).toBe(true)
      expect(word.lemma).toBe('late binding')
    }
  )
  it('keeps a new project target clean from an old project save completion', async () => {
    const { state, word } = fixture()
    let finish!: (destination: typeof target) => void
    api.platform.saveProject = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    word.lemma = 'old'
    state.touch()
    const saving = state.save()
    await Promise.resolve()
    await Promise.resolve()
    const next = api.createProject({
      name: 'Next',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.5'
    })
    state.load(next, null)
    finish(target)
    expect(await saving).toBe(false)
    expect(state.target).toBeNull()
    expect(state.project!.meta.name).toBe('Next')
    expect(state.canUndo).toBe(false)
  })
  it('does not overwrite a replacement project after an old save conflict choice', async () => {
    const { state, word } = fixture()
    api.platform.saveProject = vi.fn(async () => 'conflict')
    let choose!: (choice: string) => void
    api.ui.choose = vi.fn(
      () =>
        new Promise((resolve) => {
          choose = resolve
        })
    )
    word.lemma = 'old'
    state.touch()
    const saving = state.save()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    state.load(
      api.createProject({ name: 'Next', template: 'blank', uiLocale: 'en', appVersion: '1.1.5' }),
      null
    )
    choose('overwrite')
    expect(await saving).toBe(false)
    expect(api.platform.saveProject).toHaveBeenCalledTimes(1)
    expect(state.project!.meta.name).toBe('Next')
  })
  it('saves complete normal JSON and recovery snapshots only at explicit boundaries', async () => {
    const { state, word, p } = fixture()
    const stringify = vi.spyOn(JSON, 'stringify')
    word.lemma = 'recorded'
    state.touch()
    vi.advanceTimersByTime(401)
    expect(stringify).not.toHaveBeenCalled()
    state.undo()
    state.redo()
    expect(stringify).not.toHaveBeenCalled()
    await state.snapshot()
    const snapshot = vi.mocked(api.platform.saveSnapshot).mock.calls[0][0]!
    expect(parseProject(snapshot).lexemes[0].lemma).toBe('recorded')
    expect(await state.save(false, { auto: true })).toBe(true)
    const saved = vi.mocked(api.platform.saveProject).mock.calls[0][1]
    expect(parseProject(saved).lexemes[0].lemma).toBe('recorded')
    expect(parseProject(saved).meta.id).toBe(p.meta.id)
    stringify.mockRestore()
    expect(state.restoreSnapshot(snapshot)).toBe(true)
    expect(state.target).toBeNull()
    expect(state.dirty).toBe(true)
    expect(state.canUndo).toBe(false)
  })
  it('keeps examples and readonly save behavior, and gives monotonic revision signals', async () => {
    const { state, p } = fixture()
    const initial = state.revision
    state.openExample(p)
    expect(state.revision).toBeGreaterThan(initial)
    state.project!.meta.description = 'example edit'
    state.touch()
    vi.advanceTimersByTime(401)
    expect(state.dirty).toBe(false)
    expect(await state.save()).toBe(false)
    expect(await state.save(true)).toBe(true)
    p.meta.readOnly = true
    state.load(p, target)
    state.touch()
    expect(state.dirty).toBe(false)
    expect(state.canUndo).toBe(false)
    expect(await state.save()).toBe(false)
    const beforeClose = state.revision
    state.close()
    expect(state.revision).toBeGreaterThan(beforeClose)
  })
  it('opens full-project CSV without a target and preserves history in an existing target', async () => {
    const { state, p, word } = fixture()
    word.senses[0].definition.en = 'CSV-style imported edit'
    state.touch()
    vi.advanceTimersByTime(401)
    expect(state.target?.path).toBe(target.path)
    state.undo()
    expect(word.senses[0].definition.en).toBeUndefined()
    api.platform.openProject = vi.fn(async () => ({ target, content: projectToCsv(p) }))
    expect(await state.open()).toBe(true)
    expect(state.target).toBeNull()
    expect(state.dirty).toBe(true)
    expect(state.canUndo).toBe(false)
  })
})
