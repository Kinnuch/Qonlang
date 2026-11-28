import { describe, expect, it } from 'vitest'
import { createLanguage, createLexeme, createProject } from '$lib/core/factory'
import { pitchContour, pitchLayout, pitchUnits, lexemePitchIpa } from '$lib/core/pitchAccent'
import { inferFeatures } from '$lib/ipa/features'
import {
  parseProject,
  serializeProject,
  projectToFolder,
  projectFromFolder
} from '$lib/core/serialize'
import type { PitchPattern } from '$lib/core/model'

function fixture() {
  const lang = createLanguage({ name: 'Pitch QA' })
  lang.phonemes = [...'aiukpntsr', 'ŋ'].map((symbol) => ({
    id: symbol,
    symbol,
    features: inferFeatures(symbol),
    graphemes: {},
    notes: ''
  }))
  lang.prosody.type = 'pitch'
  lang.prosody.pitchPatterns = ['flat', 'head', 'medial', 'final', 'custom'].map((kind) => ({
    id: kind,
    name: kind,
    kind: kind as PitchPattern['kind'],
    unit: 'syllable',
    fallAt: 2,
    levels: ['H', 'L', 'H'],
    after: 'L'
  }))
  return lang
}
describe('pitch contours use real syllables and configurable mora units', () => {
  it('switching prosody type hides pitch without removing saved pattern or word assignment', () => {
    const l = fixture(),
      choice = { patternId: 'final' },
      before = JSON.stringify(l.prosody.pitchPatterns)
    for (const type of ['none', 'stress'] as const) {
      l.prosody.type = type
      expect(pitchContour(l, 'kapa', choice)).toBeNull()
    }
    l.prosody.type = 'pitch'
    expect(pitchContour(l, 'kapa', choice)?.falls).toEqual([2])
    expect(JSON.stringify(l.prosody.pitchPatterns)).toBe(before)
  })
  it.each([
    ['flat', 'LHHH', 'H', []],
    ['head', 'HLLL', 'L', [1]],
    ['medial', 'LHLL', 'L', [2]],
    ['final', 'LHHH', 'L', [4]],
    ['custom', 'HLHH', 'L', [1, 4]]
  ])('%s on four units', (id, levels, after, falls) => {
    const c = pitchContour(fixture(), 'kapataka', { patternId: id as string })!
    expect(c.levels.join('')).toBe(levels)
    expect(c.after).toBe(after)
    expect(c.falls).toEqual(falls)
  })
  it('one-mora flat and final-fall patterns remain visibly different', () => {
    const l = fixture(),
      flat = pitchContour(l, 'ka', { patternId: 'flat' })!,
      final = pitchContour(l, 'ka', { patternId: 'final' })!
    expect([flat.levels.join(''), flat.after, flat.falls]).toEqual(['L', 'H', []])
    expect([final.levels.join(''), final.after, final.falls]).toEqual(['H', 'L', [1]])
  })
  it('word override adjusts medial fall without changing the shared pattern', () => {
    const l = fixture(),
      before = JSON.stringify(l)
    expect(pitchContour(l, 'kapataka', { patternId: 'medial', fallAt: 3 })?.levels.join('')).toBe(
      'LHHL'
    )
    expect(JSON.stringify(l)).toBe(before)
  })
  it('does not depend on the syllabification display switch or invent a nucleus', () => {
    const l = fixture()
    expect(l.syllable.enabled).toBe(false)
    expect(pitchUnits(l, 'puma', 'syllable')).toEqual(['pu', 'ma'])
    expect(pitchContour(l, 'mŋ', { patternId: 'flat' })).toBeNull()
    expect(l.syllable.enabled).toBe(false)
  })
  it.each([
    ['kaːn', ['ka', 'ː', 'n']],
    ['kaˑn', ['kaˑ', 'n']],
    ['kaː̃n', ['ka', 'ː̃', 'n']],
    ['katː', ['ka', 'tː']]
  ])('mora labels retain length, half-length and final segments in %s', (word, expected) => {
    expect(pitchUnits(fixture(), word as string, 'mora')).toEqual(expected)
    expect(pitchUnits(fixture(), word as string, 'mora').join('')).toBe(word)
  })
  it('explicit diphthongs count their vowel components and preserve attached marks', () => {
    const l = fixture()
    l.phonotactics.nuclei = ['a', 'i', 'ai̯']
    expect(pitchUnits(l, 'kai̯', 'syllable')).toEqual(['kai̯'])
    expect(pitchUnits(l, 'kai̯', 'mora')).toEqual(['ka', 'i̯'])
  })
  it('custom non-IPA nuclei are not split or stripped internally', () => {
    const l = fixture()
    l.phonotactics.nuclei = ['QːR']
    expect(pitchUnits(l, 'QːR', 'mora')).toEqual(['QːR'])
  })
  it('a coda whitelist only changes counting and retains all original segments', () => {
    const l = fixture()
    l.prosody.moraicCodas = []
    expect(pitchUnits(l, 'kaːnt', 'mora')).toEqual(['ka', 'ːnt'])
    l.prosody.moraicCodas = ['n']
    expect(pitchUnits(l, 'kant', 'mora')).toEqual(['ka', 'nt'])
  })
  it('custom H/L repeats the final level and supports an explicit postword level', () => {
    const l = fixture(),
      p = l.prosody.pitchPatterns!.find((p) => p.id === 'custom')!
    p.levels = ['H', 'L']
    p.after = 'H'
    const c = pitchContour(l, 'kapataka', { patternId: 'custom' })!
    expect(c.levels).toEqual(['H', 'L', 'L', 'L'])
    expect(c.after).toBe('H')
    expect(c.falls).toEqual([1])
  })
  it('missing/explicit-none assignment does not silently choose a different pattern', () => {
    const l = fixture()
    l.prosody.defaultPitchPatternId = 'flat'
    expect(pitchContour(l, 'ka')?.pattern.id).toBe('flat')
    expect(pitchContour(l, 'ka', { patternId: '' })).toBeNull()
    expect(pitchContour(l, 'ka', { patternId: 'gone' })).toBeNull()
  })
  it('long cluster labels reserve space without truncation', () => {
    const labels = ['strɡnɑˑŋ', 'a', 'k͡pʰaː']
    const layout = pitchLayout(labels, '(+)')
    expect(layout.xs[1] - layout.xs[0]).toBeGreaterThan(70)
    expect(layout.width).toBeGreaterThan(250)
    expect(labels.join('')).toBe('strɡnɑˑŋak͡pʰaː')
  })
  it('uses real orthographic IPA and preserves word assignment after JSON/folder roundtrip', () => {
    const p = createProject({
        name: 'Pitch storage',
        template: 'blank',
        appVersion: '1.1.3-local',
        uiLocale: 'en'
      }),
      l = p.languages[0],
      word = createLexeme(l.id, 'chaka')
    l.prosody = fixture().prosody
    l.prosody.pitchPatterns![3].unit = 'mora'
    word.pitchAccent = { patternId: 'final' }
    l.orthographies[0].rulesToIpa = 'ch > k'
    p.lexemes.push(word)
    expect(lexemePitchIpa(l, word, p)).toBe('kaka')
    const reopened = parseProject(serializeProject(p))
    expect(reopened.lexemes[0].pitchAccent).toEqual(word.pitchAccent)
    expect(reopened.languages[0].prosody.pitchPatterns).toEqual(l.prosody.pitchPatterns)
    const files = projectToFolder(p)
    const folder = projectFromFolder(files)
    expect(folder.lexemes[0].pitchAccent).toEqual(word.pitchAccent)
  })
})
