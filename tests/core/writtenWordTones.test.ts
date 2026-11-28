import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createLexeme, createProject } from '$lib/core/factory'
import { parseProject } from '$lib/core/serialize'
import { pitchUnits } from '$lib/core/pitchAccent'
import { spellToIpa } from '$lib/core/pronounce'
import type { ToneSystem } from '$lib/core/toneModel'
import { writtenWordTones } from '$lib/core/writtenWordTones'
function fixture() {
  const p = createProject({
      name: 'Written tone QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.3'
    }),
    lang = p.languages[0]
  lang.phonemes = [...'aiuekptnmwʷo', 'aː'].map((symbol) => ({
    id: symbol,
    symbol,
    features: { type: /[aiueo]/u.test(symbol) ? 'vowel' : 'consonant' },
    graphemes: {},
    notes: ''
  }))
  lang.prosody.tones = [
    { id: 'fall', name: 'Falling', digits: '51', letter: '˥˩' },
    { id: 'high', name: 'High', digits: '55', letter: '˥' },
    { id: 'low', name: 'Low', digits: '11', letter: '˩' }
  ]
  const system: ToneSystem = {
    enabled: true,
    unit: 'syllable',
    phonemes: [
      { id: 'fall', name: 'Falling', levels: [5, 1] },
      { id: 'high', name: 'High', levels: [5, 5] },
      { id: 'low', name: 'Low', levels: [1, 1] }
    ],
    patterns: [],
    rules: [],
    constraints: []
  }
  const word = (lemma: string) => createLexeme(lang.id, lemma)
  return { p, lang, system, word }
}
describe('tones actually written in IPA or lemma', () => {
  it.each([
    ['kwe51', 'kʷe', 'fall'],
    ['wa55', 'wa', 'high']
  ])('recognizes Tsahun-style %s when IPA has no explicit marker', (lemma, ipa, id) => {
    const { lang, system, word } = fixture()
    expect(writtenWordTones(lang, ipa, word(lemma), system, [ipa])).toEqual([id])
  })
  it('uses the legacy public Tsahun tone IDs without modifying the project', () => {
    const p = parseProject(
        readFileSync(join(__dirname, '../../examples/Tsahun.laim.json'), 'utf8')
      ),
      lang = p.languages.find((l) => l.prosody.tones.some((tone) => tone.digits === '51'))!
    const system: ToneSystem = {
      enabled: true,
      unit: 'syllable',
      phonemes: lang.prosody.tones.map((tone) => ({
        id: tone.id,
        name: tone.name,
        levels: [...tone.digits].map(Number)
      })),
      patterns: [],
      rules: [],
      constraints: []
    }
    const before = JSON.stringify(p),
      ortho = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
    for (const lemma of ['kwe51', 'wa55']) {
      const word = createLexeme(lang.id, lemma),
        ipa = spellToIpa(lang, ortho, lemma),
        units = pitchUnits(lang, ipa, 'syllable', p)
      expect(units).toHaveLength(1)
      expect(writtenWordTones(lang, ipa, word, system, units)).toEqual([
        lang.prosody.tones.find((tone) => tone.digits === lemma.slice(-2))!.id
      ])
    }
    expect(JSON.stringify(p)).toBe(before)
  })
  it('prefers explicit IPA and never fills its unmarked units from the lemma', () => {
    const { lang, system, word } = fixture()
    expect(
      writtenWordTones(lang, 'ka˥pata˥˩', word('ka11pa55ta55'), system, ['ka', 'pa', 'ta'])
    ).toEqual(['high', undefined, 'fall'])
  })
  it('preserves an unmarked middle syllable in orthographic fallback instead of squeezing markers forward', () => {
    const { lang, system, word } = fixture()
    expect(
      writtenWordTones(lang, 'kʷepawa', word('kwe51pawa55'), system, ['kʷe', 'pa', 'wa'])
    ).toEqual(['fall', undefined, 'high'])
  })
  it('matches the longest custom tone letter and keeps unrelated combining marks intact', () => {
    const { lang, system } = fixture()
    lang.prosody.tones.push(
      { id: 'up', name: 'Up', letter: '↑', digits: '' },
      { id: 'double', name: 'Double', letter: '↑↑', digits: '' }
    )
    system.phonemes.push(
      { id: 'up', name: 'Up', levels: [5] },
      { id: 'double', name: 'Double', levels: [3, 5] }
    )
    expect(writtenWordTones(lang, 'ka↑↑pa↑', undefined, system, ['ka', 'pa'])).toEqual([
      'double',
      'up'
    ])
    expect(writtenWordTones(lang, 'kã↑pa', undefined, system, ['kã', 'pa'])).toEqual([
      'up',
      undefined
    ])
  })
  it('recognizes declared combining tone marks in both composed and decomposed input', () => {
    const { lang, system } = fixture()
    lang.prosody.tones.push({ id: 'acute', name: 'Acute', letter: '\u0301', digits: '' })
    system.phonemes.push({ id: 'acute', name: 'Acute', levels: [3] })
    for (const ipa of ['kápatá', 'kápatá'])
      expect(writtenWordTones(lang, ipa, undefined, system, ['ka', 'pa', 'ta'])).toEqual([
        'acute',
        undefined,
        'acute'
      ])
  })
  it('does not consume an ordinary accented letter as a complete tone marker', () => {
    const { lang, system } = fixture()
    lang.prosody.tones.push({ id: 'letter', name: 'Letter', letter: 'á', digits: '' })
    system.phonemes.push({ id: 'letter', name: 'Letter', levels: [3] })
    expect(writtenWordTones(lang, 'kápa', undefined, system, ['ká', 'pa'])).toEqual([
      undefined,
      undefined
    ])
  })
  it('uses a stable ID before names and permits only an unambiguous name fallback', () => {
    const { lang, system, word } = fixture()
    system.phonemes[0].name = 'Renamed'
    expect(writtenWordTones(lang, 'ka51', word('ka55'), system, ['ka'])).toEqual(['fall'])
    system.phonemes[0] = { id: 'new-fall', name: 'Falling', levels: [5, 1] }
    expect(writtenWordTones(lang, 'ka51', undefined, system, ['ka'])).toEqual(['new-fall'])
    system.phonemes.push({ id: 'another-fall', name: 'Falling', levels: [5, 1] })
    expect(writtenWordTones(lang, 'ka51', word('ka55'), system, ['ka'])).toEqual([undefined])
  })
  it('does not invent missing phonemes, infer unmarked tones or use another language’s lemma', () => {
    const { lang, system, word } = fixture()
    system.phonemes = system.phonemes.filter((tone) => tone.id !== 'fall')
    expect(writtenWordTones(lang, 'ka51', word('ka55'), system, ['ka'])).toEqual([undefined])
    expect(writtenWordTones(lang, 'kapa', undefined, system, ['ka', 'pa'])).toEqual([
      undefined,
      undefined
    ])
    const other = word('ka55')
    other.languageId = 'other'
    expect(writtenWordTones(lang, 'ka', other, system, ['ka'])).toEqual([undefined])
  })
  it('does not extract a short digit label from the middle of an unknown numeric run', () => {
    const { lang, system } = fixture()
    expect(writtenWordTones(lang, 'ka155', undefined, system, ['ka'])).toEqual([undefined])
  })
  it('spreads a syllable-final level tone across its moras', () => {
    const { lang, system } = fixture()
    system.unit = 'mora'
    expect(writtenWordTones(lang, 'kaː55', undefined, system, ['ka', 'ː'])).toEqual([
      'high',
      'high'
    ])
  })
  it('maps a whole-syllable contour to uniquely known single levels instead of repeating HL on every mora', () => {
    const { lang, system } = fixture()
    system.unit = 'mora'
    system.phonemes.push(
      { id: 'single-h', name: 'H', levels: [5] },
      { id: 'single-l', name: 'L', levels: [1] }
    )
    expect(writtenWordTones(lang, 'kaː51', undefined, system, ['ka', 'ː'])).toEqual([
      'single-h',
      'single-l'
    ])
  })
  it('keeps the entire contour only on the marked mora when decomposition is not provable', () => {
    const { lang, system } = fixture()
    system.unit = 'mora'
    system.phonemes = system.phonemes.filter((tone) => tone.id === 'fall')
    expect(writtenWordTones(lang, 'kaː51', undefined, system, ['ka', 'ː'])).toEqual([
      undefined,
      'fall'
    ])
    expect(writtenWordTones(lang, 'kaːn51', undefined, system, ['ka', 'ː', 'n'])).toEqual([
      undefined,
      undefined,
      'fall'
    ])
  })
  it('lets an explicit mora marker take precedence over a broader syllable-level suffix', () => {
    const { lang, system } = fixture()
    system.unit = 'mora'
    expect(writtenWordTones(lang, 'ka55ː11', undefined, system, ['ka', 'ː'])).toEqual([
      'high',
      'low'
    ])
  })
  it('leaves contradictory markers and uncertain partial positions unassigned', () => {
    const { lang, system, word } = fixture()
    expect(writtenWordTones(lang, 'ka55˥˩', undefined, system, ['ka'])).toEqual([undefined])
    expect(writtenWordTones(lang, 'abc', word('漢51字'), system, ['ka', 'pa', 'ta'])).toEqual([
      undefined,
      undefined,
      undefined
    ])
  })
  it('does not change the language, legacy word or caller-owned unit array', () => {
    const { p, lang, system, word } = fixture(),
      w = word('kwe51'),
      units = Object.freeze(['kʷe']),
      before = JSON.stringify([p, w, system, units])
    writtenWordTones(lang, 'kʷe', w, system, units)
    expect(JSON.stringify([p, w, system, units])).toBe(before)
    expect(writtenWordTones(lang, '', w, system, [])).toEqual([])
  })
})
