import { describe, it, expect } from 'vitest'
import {
  MANNERS,
  PLACES,
  PULMONIC,
  consonantCellPossible,
  emptyConsonantSymbol,
  symbolInfo
} from '$lib/ipa/data'
import { inferFeatures } from '$lib/ipa/features'
const at = (name: string) => MANNERS.findIndex((m) => m.en === name)
describe('IPA consonant cells distinguish missing symbols from impossible articulation', () => {
  it('all manner rows align with place cells', () => {
    expect(MANNERS.length).toBe(PULMONIC.length)
    expect(PULMONIC.every((r) => r.length === PLACES.length)).toBe(true)
  })
  it.each([
    ['nasal', 0, false, 'm̥'],
    ['nasal', 7, false, 'ŋ̥'],
    ['plosive', 2, false, 't̪'],
    ['plosive', 2, true, 'd̪']
  ])('supplies a declared diacritic for %s %s %s', (m, p, v, s) => {
    const symbol = emptyConsonantSymbol(at(m as string), p as number, v as boolean)
    expect(symbol).toBe(s)
    expect(inferFeatures(symbol)).toMatchObject({
      type: 'consonant',
      voice: v ? 'voiced' : 'voiceless',
      place: PLACES[p as number].en,
      manner: m,
      syllabic: 'no'
    })
  })
  it('officially shaded nasal/glottal and voiced glottal plosive slots are not add buttons', () => {
    expect(consonantCellPossible(at('nasal'), 10, false)).toBe(false)
    expect(consonantCellPossible(at('nasal'), 9, true)).toBe(false)
    expect(consonantCellPossible(at('plosive'), 10, true)).toBe(false)
    expect(consonantCellPossible(at('trill'), 7, false)).toBe(false)
  })
  it('unfilled possible cells remain available for an explicit custom symbol', () => {
    expect(consonantCellPossible(at('trill'), 6, false)).toBe(true)
    expect(emptyConsonantSymbol(at('trill'), 6, false)).toBe('')
  })
  it.each([
    ['t͡ɬ', 'voiceless'],
    ['d͡ɮ', 'voiced'],
    ['tɬ', 'voiceless'],
    ['dɮ', 'voiced']
  ])('recognizes lateral affricate %s', (s, voice) => {
    expect(inferFeatures(s)).toMatchObject({
      type: 'consonant',
      place: 'alveolar',
      manner: 'lateral affricate',
      voice,
      lateral: 'yes',
      syllabic: 'no'
    })
    if (s.includes('͡')) expect(symbolInfo(s)?.en).toContain('lateral affricate')
  })
  it('alternative above voicelessness mark also keeps a nasal consonantal', () =>
    expect(inferFeatures('ŋ̊')).toMatchObject({
      type: 'consonant',
      voice: 'voiceless',
      syllabic: 'no'
    }))
})
