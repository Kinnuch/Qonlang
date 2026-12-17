import { describe, expect, it } from 'vitest'
import { DIACRITICS, MANNERS, PLACES, PULMONIC } from '$lib/ipa/data'
import {
  defaultFeatures,
  diacriticFeatures,
  inferFeatures,
  reinferFeatures
} from '$lib/ipa/features'

describe('IPA chart features with modifiers', () => {
  it('recognizes the voiced aspiration character inserted by the character panel', () => {
    const mark = DIACRITICS.find((d) => d.s === 'ʱ')!.s
    expect(defaultFeatures('d' + mark)).toEqual(defaultFeatures('d'))
    expect(diacriticFeatures('d' + mark)).toEqual({ aspirated: 'yes', breathy: 'yes' })
    expect(inferFeatures('d' + mark)).toEqual({
      type: 'consonant',
      voice: 'voiced',
      place: 'alveolar',
      manner: 'plosive',
      syllabic: 'no',
      aspirated: 'yes',
      breathy: 'yes'
    })
  })

  it('retains the entire IPA row and column for all voiced chart entries with ʱ', () => {
    PULMONIC.forEach((row, mi) =>
      row.forEach(([, symbol], pi) => {
        if (!symbol) return
        expect(inferFeatures(symbol + 'ʱ'), symbol).toMatchObject({
          type: 'consonant',
          voice: 'voiced',
          manner: MANNERS[mi].en,
          place: PLACES[pi].en,
          syllabic: 'no',
          aspirated: 'yes',
          breathy: 'yes'
        })
      })
    )
  })

  it.each(['d͡ʒʱ', 'd͜ʒʱ', 'dʒʱ'])('matches the whole affricate %s', (symbol) => {
    expect(inferFeatures(symbol)).toMatchObject({
      voice: 'voiced',
      manner: 'affricate',
      place: 'postalveolar',
      aspirated: 'yes',
      breathy: 'yes'
    })
  })

  it('combines independent modifiers and honors explicit voicing and place marks', () => {
    expect(inferFeatures('d̪ʲʱː')).toMatchObject({
      place: 'dental',
      manner: 'plosive',
      voice: 'voiced',
      aspirated: 'yes',
      breathy: 'yes',
      palatalized: 'yes',
      long: 'yes'
    })
    expect(inferFeatures('gʷʱ')).toEqual(inferFeatures('ɡʱʷ'))
    expect(inferFeatures('ɖ̥ʱ').voice).toBe('voiceless')
    expect(inferFeatures('t̬ʱ').voice).toBe('voiced')
    expect(inferFeatures('d͡ɮʱ').lateral).toBe('yes')
    expect(inferFeatures('tʰ')).not.toHaveProperty('breathy')
    expect(inferFeatures('d̤')).toEqual({ ...inferFeatures('d'), breathy: 'yes' })
    expect(inferFeatures('ãː')).toEqual(inferFeatures('ãː'))
  })

  it('keeps the distinct IPA letter ç even when combining marks are decomposed', () => {
    expect(inferFeatures('çʰ')).toEqual(inferFeatures('çʰ'))
    expect(inferFeatures('çʰ')).toMatchObject({ manner: 'fricative', place: 'palatal' })
    expect(inferFeatures('cʰ').manner).toBe('plosive')
  })

  it('recognizes the panel’s other spacing diacritics without erasing unknown letters', () => {
    for (const mark of DIACRITICS.filter((d) => !d.combining)) {
      expect(inferFeatures('d' + mark.s), mark.en).toMatchObject({
        type: 'consonant',
        place: 'alveolar',
        manner: 'plosive'
      })
    }
    expect(inferFeatures('kˠˤ')).toMatchObject({ velarized: 'yes', pharyngealized: 'yes' })
    expect(inferFeatures('n̩ˀ')).toMatchObject({ glottalized: 'yes', syllabic: 'yes' })
    expect(inferFeatures('dⁿ').release).toBe('nasal')
    expect(inferFeatures('dˡ').release).toBe('lateral')
    expect(inferFeatures('dɦ')).toEqual({})
    expect(inferFeatures('dᵃʱ')).not.toHaveProperty('type')
    expect(inferFeatures('ʱ')).not.toHaveProperty('type')
  })

  it('refreshes chart dimensions only on explicit request, keeping user-defined dimensions', () => {
    const previous = { ...inferFeatures('tʷ'), category: 'local' }
    expect(reinferFeatures('dʱ', previous)).toEqual({ ...inferFeatures('dʱ'), category: 'local' })
    expect(reinferFeatures('★', previous)).toEqual(previous)
    expect(reinferFeatures('★̬', previous)).toEqual(previous)
    expect(previous).toEqual({ ...inferFeatures('tʷ'), category: 'local' })
  })

  it('never shares mutable feature records between phonemes or with the built-in chart', () => {
    const first = inferFeatures('dʱ')
    first.voice = 'custom'
    first.breathy = 'no'
    expect(inferFeatures('dʱ')).toMatchObject({ voice: 'voiced', breathy: 'yes' })
    expect(defaultFeatures('d').voice).toBe('voiced')
  })
})
