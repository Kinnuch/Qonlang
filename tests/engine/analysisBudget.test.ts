import { describe, it, expect, afterEach } from 'vitest'
import { configureAnalysisBudget, LEGACY_ANALYSIS_LIMITS } from '$lib/core/analysisBudget'
import { segmentWord, type SegmentSource } from '$lib/engine/gloss/segment'
import { createProject, createLexeme, createSentence } from '$lib/core/factory'
import {
  analyzeToken,
  analyzeSentence,
  buildIndex,
  glossIndexFor,
  clearGlossCaches
} from '$lib/engine/gloss'
import type { Paradigm } from '$lib/core/model'
afterEach(() => {
  configureAnalysisBudget(LEGACY_ANALYSIS_LIMITS)
  clearGlossCaches()
})
const source = (count = 1): SegmentSource => ({
  pieces: (sub) =>
    sub === 'a'
      ? Array.from({ length: count }, (_, i) => ({
          form: 'a',
          role: 'stem',
          gloss: 'A',
          lexemeId: 'l' + i,
          morphemeId: null,
          slot: null,
          cost: 1
        }))
      : [],
  learn: { formKey: new Map(), keyCount: new Map(), next: new Map(), chunks: new Map() },
  envFit: () => 0,
  defPieces: () => []
})
const set = (values: Partial<typeof LEGACY_ANALYSIS_LIMITS>) =>
  configureAnalysisBudget({ ...LEGACY_ANALYSIS_LIMITS, ...values })
describe('分析预算实际约束引擎', () => {
  it('束宽、返回候选、块数和最大词长分别实际生效', () => {
    set({ beam: 4, candidates: 24 })
    expect(segmentWord(source(20), 'a', { requireStem: true })).toHaveLength(4)
    set({ beam: 16, candidates: 24 })
    expect(segmentWord(source(20), 'a', { requireStem: true })).toHaveLength(16)
    set({ beam: 16, candidates: 4 })
    expect(segmentWord(source(20), 'a', { requireStem: true })).toHaveLength(4)
    set({ pieces: 2 })
    expect(segmentWord(source(), 'aaa', { requireStem: true })).toHaveLength(0)
    set({ pieces: 4 })
    expect(segmentWord(source(), 'aaa', { requireStem: true })[0].pieces).toHaveLength(3)
    set({ pieces: 32, wordLength: 16 })
    expect(segmentWord(source(), 'a'.repeat(17), { requireStem: true })).toHaveLength(0)
    set({ pieces: 32, wordLength: 32 })
    expect(segmentWord(source(), 'a'.repeat(17), { requireStem: true })[0].pieces).toHaveLength(17)
  })
  it('低预算不挤掉确切同形词、每个义项、已存形式和人工确认', () => {
    const p = createProject({
        name: 'Exact safety',
        template: 'blank',
        appVersion: '1.2.0',
        uiLocale: 'en'
      }),
      language = p.languages[0]
    for (let i = 0; i < 30; i++) {
      const l = createLexeme(language.id, 'same')
      l.id = 'word' + i
      l.senses[0].definition.en = 'sense' + i
      p.lexemes.push(l)
    }
    p.lexemes[0].senses.push({
      ...p.lexemes[0].senses[0],
      id: 'second',
      definition: { en: 'another' }
    })
    p.lexemes[29].forms.custom = { surface: 'stored', derived: false, override: true, trace: [] }
    set({ beam: 4, candidates: 4, wordLength: 16 })
    const idx = buildIndex(p, language.id)
    expect(analyzeToken(idx, 'same', p.settings.morphemeBoundaries)).toHaveLength(31)
    expect(
      analyzeToken(idx, 'stored', p.settings.morphemeBoundaries).some(
        (a) => a.lexemeId === 'word29'
      )
    ).toBe(true)
    const sentence = createSentence(language.id)
    sentence.text = 'same'
    sentence.tokens = [
      {
        surface: 'same',
        confirmed: true,
        chosen: 0,
        analyses: [
          {
            lexemeId: 'word29',
            slot: null,
            morphs: [{ form: 'same', gloss: 'MANUAL', morphemeId: null }]
          }
        ]
      }
    ]
    analyzeSentence(p, sentence)
    expect(sentence.tokens[0].analyses[0].morphs[0].gloss).toBe('MANUAL')
    expect(sentence.tokens[0].confirmed).toBe(true)
  })
  it('虚拟构形预算准确限制生成尝试，改变预算使未改工程的索引失效', () => {
    const p = createProject({
        name: 'Virtual limits',
        template: 'blank',
        appVersion: '1.2.0',
        uiLocale: 'en'
      }),
      language = p.languages[0]
    p.categories = [
      {
        id: 'number',
        name: { en: 'Number' },
        values: [{ id: 'plural', name: { en: 'Plural' }, abbr: 'PL' }]
      }
    ]
    const paradigm: Paradigm = {
      id: 'p',
      name: { en: 'P' },
      variants: [],
      dimensionIds: ['number'],
      disabledSlots: [],
      inheritsFrom: null,
      generators: {
        plural: { kind: 'affix', stem: '', prefix: '', suffix: 's', infix: '', infixAt: '' }
      }
    }
    p.paradigms = [paradigm]
    p.posList = [{ id: 'pos', name: { en: 'Noun' }, abbr: 'N', paradigmId: 'p' }]
    for (let i = 0; i < 1200; i++) {
      const l = createLexeme(language.id, 'word' + i)
      l.posId = 'pos'
      p.lexemes.push(l)
    }
    set({ virtualForms: 1000 })
    const first = glossIndexFor(p, language.id)
    expect(first.virtual.size).toBe(1000)
    set({ virtualForms: 2000 })
    const second = glossIndexFor(p, language.id)
    expect(second).not.toBe(first)
    expect(second.virtual.size).toBe(1200)
    expect(first.virtual.size).toBe(1200)
    expect(analyzeToken(first, 'word1199', []).some((a) => a.lexemeId === p.lexemes[1199].id)).toBe(
      true
    )
  })
})
