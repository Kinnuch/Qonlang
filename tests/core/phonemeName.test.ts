import { describe, expect, it } from 'vitest'
import { createLanguage, createProject } from '$lib/core/factory'
import {
  parseProject,
  serializeProject,
  projectFromFolder,
  projectToFolder
} from '$lib/core/serialize'
import { originalName, recognizePhoneme } from '$lib/ipa/phonemeName'
import { PULMONIC, VOWELS, symbolInfo } from '$lib/ipa/data'
import { moveInventoryPhoneme } from '$lib/core/phonemeInventory'
import { reinferFeatures } from '$lib/ipa/features'

describe('音位名称', () => {
  it('表内名称优先，并保留原来的 IPA 符号', () => {
    for (const symbol of [...PULMONIC.flat(2), ...VOWELS.flat(2)]) {
      if (!symbol) continue
      const name = recognizePhoneme(symbol)!
      expect(name.base).toEqual(symbolInfo(symbol))
      expect(name.marks).toEqual([])
    }
    expect(originalName(recognizePhoneme('t')!, 'zh')).toBe('清齿龈塞音')
    expect(originalName(recognizePhoneme('dʱ')!, 'zh')).toBe('浊齿龈塞音 · 浊送气')
    expect(originalName(recognizePhoneme('ç')!, 'en')).not.toEqual(
      originalName(recognizePhoneme('c')!, 'en')
    )
  })
  it('识别多合字母和叠加附标，不隐去未知的符号', () => {
    for (const s of ['d͡ʒʱ', 'd͜ʒʱ', 'dʒʱ'])
      expect(recognizePhoneme(s)?.base.en).toContain('affricate')
    expect(recognizePhoneme('aː')?.marks[0].en).toBe('long')
    expect(recognizePhoneme('t̪ʰ')?.marks.map((m) => m.en)).toEqual(['dental', 'aspirated'])
    for (const s of ['', '★', '★ʱ', 't͡', 't★', '\uE001', 'kkk'])
      expect(recognizePhoneme(s)).toBeNull()
  })
  it('同形音位各自保留手填名称，分组、推断、两种工程格式均不改写名称', () => {
    const p = createProject({
      name: 'Names',
      template: 'blank',
      appVersion: '1.3.5',
      uiLocale: 'zh'
    })
    p.languages = ['a', 'b'].map((id, i) =>
      createLanguage({
        name: id,
        phonemes: [
          { id, symbol: '★', features: {}, graphemes: {}, notes: '', customName: i ? 'B' : 'A' }
        ]
      })
    )
    const l = p.languages[0]
    moveInventoryPhoneme(l, 'a', 'vowel')
    l.phonemes[0].features = reinferFeatures('★', l.phonemes[0].features)
    for (const project of [
      parseProject(serializeProject(p)),
      projectFromFolder(projectToFolder(p))
    ]) {
      expect(project.languages.map((x) => x.phonemes[0].customName)).toEqual(['A', 'B'])
      expect(project.languages[0].phonemes[0].features.type).toBe('vowel')
    }
    delete l.phonemes[0].customName
    expect(parseProject(serializeProject(p)).languages[0].phonemes[0]).not.toHaveProperty(
      'customName'
    )
  })
})
