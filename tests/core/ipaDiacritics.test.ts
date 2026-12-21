import { describe, expect, it } from 'vitest'
import { allSymbols, codepoints, DIACRITICS, searchSymbols } from '$lib/ipa/data'
import { inferFeatures, reinferFeatures } from '$lib/ipa/features'
import { recognizePhoneme } from '$lib/ipa/phonemeName'

describe('附标与字符面板检索', () => {
  const all = allSymbols()
  const fortis = '\u0348'
  it('字符面板只存真实的附标，不把虚线圈写进工程', () => {
    expect(DIACRITICS.find((x) => x.s === fortis)).toMatchObject({
      combining: true,
      en: 'strong articulation'
    })
    expect(new Set(DIACRITICS.map((x) => x.s)).size).toBe(DIACRITICS.length)
    for (const mark of DIACRITICS.filter((x) => x.combining)) {
      const results = searchSymbols(all, '◌' + mark.s)
      expect(results.map((x) => x.s)).toEqual([mark.s])
      expect(searchSymbols(all, codepoints(mark.s)[0]).map((x) => x.s)).toEqual([mark.s])
    }
  })
  it.each([
    '◌͈',
    '͈',
    '韩语紧音',
    '紧辅音',
    '下方双竖线',
    'Korean fortis',
    'TENSE',
    'strong articulation',
    '경음',
    '된소리',
    'U+0348',
    'u+0348',
    '0348',
    '0x0348'
  ])('支持检索 %s', (text) => {
    expect(searchSymbols(all, text)[0]?.s).toBe(fortis)
  })
  it('保留大小写不同的原字符，名称搜索仍然忽略大小写且去重', () => {
    expect(searchSymbols(all, 'U+A7F1')[0]?.s).toBe('꟱')
    expect(searchSymbols(all, 'U+107A5')[0]?.s).toBe('𐞥')
    expect(searchSymbols(all, 'NASAL').length).toBeGreaterThan(3)
    expect(searchSymbols(all, ' ')).toEqual([])
    expect(searchSymbols(all, 'U+110000')).toEqual([])
    expect(searchSymbols(all, '\u0306')).toHaveLength(1)
  })
  it.each(['p͈', 't͈', 'k͈', 's͈', 't͡ɕ͈', 't͈ɕ͈'])('识别 %s 并保留基音', (symbol) => {
    expect(inferFeatures(symbol)).toMatchObject({
      type: 'consonant',
      strength: 'strong',
      voice: 'voiceless'
    })
    expect(recognizePhoneme(symbol)?.marks[0].s).toBe(fortis)
  })
  it('发音强度与清浊、成音节性独立，重新推断保留手填维度', () => {
    expect(inferFeatures('b͉')).toMatchObject({ strength: 'weak', voice: 'voiced' })
    expect(inferFeatures('ɡ͈̊')).toMatchObject({
      strength: 'strong',
      voice: 'voiceless',
      place: 'velar'
    })
    expect(inferFeatures('n̍')).toMatchObject({ syllabic: 'yes' })
    expect(inferFeatures('ȋ')).toMatchObject({ syllabic: 'no' })
    expect(reinferFeatures('t͈', { strength: 'weak', extra: 'X' })).toMatchObject({
      strength: 'strong',
      extra: 'X'
    })
  })
})
