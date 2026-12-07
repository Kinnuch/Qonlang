import { describe, expect, it } from 'vitest'
import { createProject, createScript } from '$lib/core/factory'
import { packWord } from '$lib/script/pack'
import { renderScript, traceScript } from '$lib/script/render'
import { SourceText } from '$lib/script/sourceTrace'
import type { ScriptPacking } from '$lib/core/model'

function sample(readings: string[], settings: Partial<ScriptPacking> = {}) {
  const lang = createProject({ name: '', template: 'blank', uiLocale: 'en', appVersion: '1.2.1' })
    .languages[0]
  const script = createScript('sample')
  script.packing = {
    enabled: true,
    letters: 'kh k n m p t l a e i í î o u',
    vowels: 'a e i í î o u',
    letterMap: 'kh=k',
    dummyVowel: 'a',
    killer: '°',
    lengths: '',
    baseVowels: '',
    marked: '',
    ...settings
  }
  script.glyphs = [...readings, '°'].map((value, i) => ({
    id: String(i),
    name: value,
    value,
    char: String.fromCodePoint(0xe000 + i),
    category: 'sign',
    notes: ''
  }))
  function read(text: string) {
    const result = traceScript(lang, script, SourceText.original(text)).result()
    expect(result.text).toBe(renderScript(lang, script, text))
    return result.spans.map((span) => ({
      reading: span.reading,
      source: span.sourceRanges.map((r) => text.slice(r.start, r.end)).join('')
    }))
  }
  return { lang, script, read, spell: (word: string) => packWord(lang, script, word) }
}

describe('optional syllable-packing policies', () => {
  it('finishes a pending VC before a later long reading, retaining exact long readings anchored at the front', () => {
    const { script, spell, read } = sample(['a', 'o', 'ak', 'kam', 'am', 'mota'])
    expect(spell('akamo')).toEqual(['a', 'kam', 'o'])
    script.packing!.leftToRight = true
    expect(spell('akamo')).toEqual(['ak', 'am', 'o'])
    expect(read('akamo').map((r) => r.source)).toEqual(['ak', 'am', 'o'])
    expect(spell('mota')).toEqual(['mota'])
  })

  it('uses permitted CVC readings only within one onset or coda, preferring the syllable nucleus and then list order', () => {
    const { script, lang, spell, read } = sample(['a', 'i', 'u', 'map', 'mip', 'mat', 'mta'], {
      leftToRight: true,
      clusterReadings: 'unknown map mip mat'
    })
    expect(spell('imp')).toEqual(['i', 'mip', '°'])
    expect(spell('ump')).toEqual(['u', 'map', '°'])
    expect(read('amp')).toEqual([
      { reading: 'a', source: 'a' },
      { reading: 'map', source: 'mp' },
      { reading: '°', source: 'mp' }
    ])
    expect(spell('mta')).toEqual(['mta'])
    expect(spell('mti')).toEqual(['mat', '°', 'i'])
    expect(spell('amti')).not.toContain('mat')
    lang.phonotactics.spelling = {
      onsets: ['t'],
      nuclei: [],
      codas: [],
      illegal: [],
      weights: {},
      minSyllables: 1,
      maxSyllables: 4
    }
    expect(spell('amta')).not.toContain('mat')
    delete script.packing!.clusterReadings
    expect(spell('imp')).not.toContain('mip')
  })

  it('borrows for an unresolved consonant pair, preserves a completed VC, and cancels the vowel in a final contextual spelling', () => {
    const { spell, read } = sample(['ne', 'no', 'na', 'al', 'ka', 'he', 'te', 'ho', 'ha', 'ta'], {
      borrowSyllableVowel: true,
      noninitialLetterMap: 'kh=h'
    })
    expect(spell('nekht')).toEqual(['ne', 'he', '°', 'te', '°'])
    expect(read('nokh')).toEqual([
      { reading: 'no', source: 'no' },
      { reading: 'ho', source: 'kh' },
      { reading: '°', source: 'kh' }
    ])
    expect(spell('nalkh')).toEqual(['na', 'al', 'ha', '°'])
    expect(spell('kh')).toEqual(['ka', '°'])
    expect(spell('net')).toEqual(['ne', 'ta', '°'])
  })

  it('uses an earlier literal VC before a competing borrowed cluster; the last consonant can still borrow the nucleus', () => {
    const { spell, read } = sample(['a', 'e', 'el', 'lat', 'te', 'ta', 'ne'], {
      leftToRight: true,
      borrowSyllableVowel: true,
      clusterReadings: 'lat',
      marked: 't'
    })
    expect(spell('aelt')).toEqual(['a', 'el', '°', 'te', '°'])
    expect(read('aelt').map((r) => r.source)).toEqual(['a', 'el', 't', 't', 't'])
    expect(spell('nelt')).toEqual(['ne', 'lat', '°'])
  })

  it('reads an attested alternate vowel glyph only before a same-syllable consonant cluster', () => {
    const { spell, read } = sample(['i', 'im', 'îm', 'pa', 'pi'], {
      leftToRight: true,
      preclusterVowels: 'í=î',
      lengths: 'í = 2',
      baseVowels: 'í=i',
      marked: 'p'
    })
    expect(spell('ímp')).toEqual(['îm', '°', 'pa', '°'])
    expect(read('ímp')[0]).toEqual({ reading: 'îm', source: 'ím' })
    expect(spell('ím')).not.toContain('îm')
    expect(spell('ínt')).not.toContain('în')
  })
})
