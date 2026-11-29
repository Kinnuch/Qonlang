import { describe, expect, it } from 'vitest'
import { createLanguage } from '$lib/core/factory'
import { analyzeWord, languageParseOptions, parseTemplate, checkWord } from '$lib/engine/phon'
import { templateClusterOnset, prepareClusterSplitIndex } from '$lib/engine/phon/clusterSplit'
import { annotate, BOUNDARY, parseRuleText, runRules } from '$lib/engine/sca'
import { spellToIpa } from '$lib/core/pronounce'
import {
  prepareGenerationAnalysis,
  checkGenerationWord,
  setGenerationNotation
} from '$lib/core/wordGeneration'
function fixture() {
  const lang = createLanguage({ name: 'Cluster QA' }),
    ortho = lang.orthographies[0]
  lang.phonemes = [...'qeostirakp', 'ê'].map((symbol) => ({
    id: symbol,
    symbol,
    features: { type: 'aeoiê'.includes(symbol) ? 'vowel' : 'consonant' },
    graphemes: { [ortho.id]: symbol },
    notes: ''
  }))
  lang.syllable = { enabled: true, strategy: 'template', template: '(C)(C)V(C)(C)' }
  return { lang, ortho }
}
const sca = (lang: ReturnType<typeof fixture>['lang'], text: string) =>
  annotate(text, parseRuleText('', languageParseOptions(lang))).text.replaceAll(BOUNDARY, '.')
describe('template intervocalic cluster boundaries', () => {
  it('splits independent e/o and assigns a two-consonant cluster one to each side', () => {
    const { lang, ortho } = fixture()
    expect(analyzeWord(lang, 'qeostist').text).toBe('qe.os.tist')
    expect(analyzeWord(lang, spellToIpa(lang, ortho, 'qeostist')).text).toBe('qe.os.tist')
    expect(sca(lang, 'qeostist')).toBe('qe.os.tist')
  })
  it('still has two nuclei when eo is explicitly converted into the unit ê', () => {
    for (const source of ['language', 'orthography']) {
      const { lang, ortho } = fixture()
      if (source === 'language') lang.digraphs = [{ from: 'eo', to: 'ê' }]
      else ortho.rulesToIpa = 'eo|ê'
      const ipa = spellToIpa(lang, ortho, 'qeostist')
      expect(ipa).toBe('qêstist')
      expect(analyzeWord(lang, ipa).text).toBe('qês.tist')
      expect(sca(lang, ipa)).toBe('qês.tist')
    }
  })
  it('balances longer clusters by default and obeys the selected exact sequence boundary', () => {
    const { lang } = fixture()
    expect(analyzeWord(lang, 'astra').text).toBe('as.tra')
    lang.syllable.clusterSplits = [{ id: 'str', cluster: 'str', after: 2 }]
    expect(analyzeWord(lang, 'astra').text).toBe('ast.ra')
    expect(sca(lang, 'astra')).toBe('ast.ra')
    lang.syllable.clusterSplits[0].after = 1
    expect(analyzeWord(lang, 'astra').text).toBe('as.tra')
    expect(analyzeWord(lang, 'astrta').text).toBe('ast.rta')
  })
  it('never splits a multi-character consonant or its attached mark into character halves', () => {
    const { lang } = fixture()
    lang.phonemes.push({
      id: 'tr',
      symbol: 'tr',
      features: { type: 'consonant' },
      graphemes: {},
      notes: ''
    })
    expect(analyzeWord(lang, 'atra').text).toBe('a.tra')
    expect(analyzeWord(lang, 'astra').text).toBe('as.tra')
    expect(analyzeWord(lang, 'atʰra').text).toBe('atʰ.ra')
  })
  it('uses the 129th rule and the first legal duplicate without hidden truncation', () => {
    const { lang } = fixture()
    lang.syllable.clusterSplits = [
      ...Array.from({ length: 128 }, (_, i) => ({ id: String(i), cluster: 'other' + i, after: 1 })),
      { id: 'actual', cluster: 'str', after: 2 }
    ]
    expect(analyzeWord(lang, 'astra').text).toBe('ast.ra')
    lang.syllable.clusterSplits.unshift({ id: 'invalid', cluster: 'str', after: 20 })
    expect(analyzeWord(lang, 'astra').text).toBe('ast.ra')
  })
  it('falls back to a valid onset when a custom split violates the enabled onset list', () => {
    const { lang } = fixture()
    lang.syllable.useOnsetWhitelist = true
    lang.phonotactics.onsets = ['tr']
    lang.syllable.clusterSplits = [{ id: 'str', cluster: 'str', after: 2 }]
    expect(analyzeWord(lang, 'astra').text).toBe('as.tra')
  })
  it('allows an independent coda whitelist without changing the old opt-in behavior', () => {
    const { lang } = fixture()
    lang.phonotactics.codas = ['st']
    expect(analyzeWord(lang, 'astra').text).toBe('as.tra')
    lang.syllable.useCodaWhitelist = true
    expect(analyzeWord(lang, 'astra').text).toBe('ast.ra')
    expect(sca(lang, 'astra')).toBe('ast.ra')
  })
  it('preserves an impossible cluster and reports its excess rather than inventing a nucleus', () => {
    const { lang } = fixture(),
      text = 'a' + 't'.repeat(40000) + 'a',
      result = analyzeWord(lang, text)
    expect(result.text.replaceAll('.', '')).toBe(text)
    expect(result.syllables).toHaveLength(2)
    expect(result.syllables[1].onset).toHaveLength(2)
    expect(
      checkWord(
        result.segments,
        result.syllables,
        lang.phonotactics,
        parseTemplate(lang.syllable.template)
      )
    ).toContainEqual({ kind: 'coda', detail: 't'.repeat(39998) })
  })
  it('keeps maximum-onset strategy and stored template preferences separate', () => {
    const { lang } = fixture()
    lang.syllable.clusterSplits = [{ id: 'str', cluster: 'str', after: 2 }]
    lang.syllable.strategy = 'maximal-onset'
    expect(analyzeWord(lang, 'astra').text).toBe('a.stra')
    lang.syllable.strategy = 'template'
    expect(analyzeWord(lang, 'astra').text).toBe('ast.ra')
  })
  it('gives σ and stress rules the same custom boundaries', () => {
    const { lang } = fixture()
    lang.syllable.clusterSplits = [{ id: 'str', cluster: 'str', after: 2 }]
    expect(runRules(parseRuleText('r > x / σ_', languageParseOptions(lang)), 'astra').output).toBe(
      'astxa'
    )
    lang.syllable.clusterSplits = []
    expect(runRules(parseRuleText('r > x / σ_', languageParseOptions(lang)), 'astra').output).toBe(
      'astra'
    )
  })
  it('uses hard active spelling/IPA tables when checking words, even if ordinary analysis whitelists are off', () => {
    const { lang } = fixture()
    setGenerationNotation(lang, 'ipa')
    Object.assign(lang.phonotactics, { onsets: ['r'], codas: ['st'], nuclei: ['a'] })
    const prepared = prepareGenerationAnalysis(lang)
    expect(prepared.analyze('astra').syllables[0].coda.join('')).toBe('st')
    expect(checkGenerationWord(lang, 'astra').violations).toEqual([])
    lang.phonotactics.codas = ['s']
    expect(checkGenerationWord(lang, 'astra').violations).toContainEqual({
      kind: 'coda',
      detail: 'st'
    })
  })
  it('uses a prebuilt rule index without sorting all split positions', () => {
    const index = prepareClusterSplitIndex([{ id: 'str', cluster: 'str', after: 2 }])
    expect(
      templateClusterOnset(['s', 't', 'r'], { maxOnset: 2, maxCoda: 2, clusterSplitIndex: index })
    ).toBe(1)
  })
})
