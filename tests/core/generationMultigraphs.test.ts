import { describe, expect, it } from 'vitest'
import { createLexeme, createProject } from '$lib/core/factory'
import {
  generateCandidates,
  generationLists,
  prepareGenerationAnalysis,
  checkGenerationWord,
  setGenerationNotation
} from '$lib/core/wordGeneration'
function fixture() {
  const project = createProject({
      name: 'Multigraph generation',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.3'
    }),
    lang = project.languages[0],
    ortho = lang.orthographies[0]
  lang.phonemes = [...'qsteoiê'].map((symbol) => ({
    id: symbol,
    symbol,
    features: { type: 'qst'.includes(symbol) ? 'consonant' : 'vowel' },
    graphemes: { [ortho.id]: symbol },
    notes: ''
  }))
  setGenerationNotation(lang, 'spelling')
  Object.assign(generationLists(lang), {
    onsets: ['q', 'st'],
    nuclei: ['e', 'o', 'ê', 'i'],
    codas: ['s', 't', 'st'],
    minSyllables: 1,
    maxSyllables: 2
  })
  return { project, lang, ortho }
}
const options = { count: 20, minSyllables: 1, maxSyllables: 1, learn: false, seed: 42 }
describe('complete-word multigraph generation', () => {
  it('folds the full contextual word and counts a multigraph crossing component boundaries once', () => {
    const { lang, ortho } = fixture()
    ortho.rulesToIpa = 'eo|ê'
    const prepared = prepareGenerationAnalysis(lang),
      before = JSON.stringify(lang)
    expect(prepared.display('qeostist')).toBe('qêstist')
    expect(prepared.analyze('qeostist').segments).toEqual(['q', 'ê', 's', 't', 'i', 's', 't'])
    expect(prepared.analyze('qeostist').syllables).toHaveLength(2)
    expect(checkGenerationWord(lang, 'qeostist').violations).toEqual([])
    expect(JSON.stringify(lang)).toBe(before)
  })
  it('uses parser priority for global/local declarations and longer sources in context', () => {
    const { lang, ortho } = fixture()
    lang.digraphs = [{ from: 'eo', to: 'ê' }]
    ortho.rulesToIpa = 'eo|x\neos|ø'
    expect(prepareGenerationAnalysis(lang).display('qeostist')).toBe('qøtist')
    expect(prepareGenerationAnalysis(lang).display('qeotist')).toBe('qêtist')
  })
  it('returns the actual folded spelling and IPA when a coda joins the preceding nucleus', () => {
    const { project, lang, ortho } = fixture()
    ortho.rulesToIpa = 'eo|ê'
    Object.assign(generationLists(lang), {
      onsets: ['q'],
      nuclei: ['e', 'ê'],
      codas: ['o'],
      weights: { ê: 0 }
    })
    const words = generateCandidates(project, lang, options)
    expect(words.some((word) => word.spelt === 'qê')).toBe(true)
    expect(words.every((word) => !word.spelt?.includes('eo'))).toBe(true)
    expect(words.find((word) => word.spelt === 'qê')?.ipa).toBe('qê')
  })
  it('excludes existing raw or folded spellings without changing existing entries', () => {
    for (const existing of ['qeo', 'qê']) {
      const { project, lang, ortho } = fixture()
      ortho.rulesToIpa = 'eo|ê'
      Object.assign(generationLists(lang), {
        onsets: ['q'],
        nuclei: ['e', 'ê'],
        codas: ['o'],
        weights: { ê: 0 }
      })
      project.lexemes.push(createLexeme(lang.id, existing))
      const before = JSON.stringify(project)
      expect(generateCandidates(project, lang, options).some((word) => word.spelt === 'qê')).toBe(
        false
      )
      expect(JSON.stringify(project)).toBe(before)
    }
  })
  it('does not reapply a non-idempotent declaration to the already converted result', () => {
    const { project, lang, ortho } = fixture()
    ortho.rulesToIpa = 'a|aa'
    lang.phonemes = ['a', 'aa'].map((symbol) => ({
      id: symbol,
      symbol,
      features: { type: 'vowel' },
      graphemes: {},
      notes: ''
    }))
    Object.assign(generationLists(lang), { onsets: [], nuclei: ['a'], codas: [], weights: {} })
    expect(generateCandidates(project, lang, options)).toEqual([
      { spelt: 'aa', ipa: 'aa', like: [] }
    ])
  })
  it('keeps private-use aliases internal instead of exposing them as generated spelling', () => {
    const { lang, ortho } = fixture()
    ortho.rulesToIpa = 'th|\uE000\neo|ê'
    expect(prepareGenerationAnalysis(lang).display('theoq')).toBe('thêq')
    expect(prepareGenerationAnalysis(lang).display('theoq')).not.toMatch(/\p{Co}/u)
  })
  it('applies the same complete-word aliases in IPA mode without requiring a spelling', () => {
    const { project, lang, ortho } = fixture()
    ortho.rulesToIpa = 'eo|ê'
    setGenerationNotation(lang, 'ipa')
    Object.assign(lang.phonotactics, {
      onsets: ['q'],
      nuclei: ['e', 'ê'],
      codas: ['o'],
      weights: { ê: 0 },
      minSyllables: 1,
      maxSyllables: 1
    })
    const words = generateCandidates(project, lang, options)
    expect(words.some((word) => word.ipa === 'qê' && word.spelt === null)).toBe(true)
    expect(words.every((word) => !word.ipa.includes('eo'))).toBe(true)
  })
  it('learns complete folded units while retaining original reference labels and records', () => {
    const { project, lang, ortho } = fixture()
    ortho.rulesToIpa = 'eo|ê'
    for (const symbol of ['k', 'n', 'm', 'r', 'l', 'p', 'b'])
      lang.phonemes.push({
        id: symbol,
        symbol,
        features: { type: 'consonant' },
        graphemes: { [ortho.id]: symbol },
        notes: ''
      })
    for (const onset of ['q', 'k', 't', 's', 'n', 'm', 'r', 'l'])
      project.lexemes.push(createLexeme(lang.id, onset + 'eos'))
    Object.assign(generationLists(lang), {
      onsets: ['q', 'k', 't', 's', 'n', 'm', 'r', 'l', 'p', 'b'],
      nuclei: ['e', 'o', 'i', 'eo'],
      codas: ['s', 't']
    })
    const before = JSON.stringify(project),
      words = generateCandidates(project, lang, { ...options, learn: true })
    expect(words.length).toBeGreaterThan(0)
    expect(words.some((word) => word.like.length > 0)).toBe(true)
    expect(words.every((word) => !word.spelt?.includes('eo'))).toBe(true)
    expect(JSON.stringify(project)).toBe(before)
  })
})
