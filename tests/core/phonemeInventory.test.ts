import { describe, expect, it } from 'vitest'
import { createLanguage } from '$lib/core/factory'
import type { Phoneme } from '$lib/core/model'
import { groupOf, moveInventoryPhoneme } from '$lib/core/phonemeInventory'
import { phonemeKind, phonotacticsFromInventory } from '$lib/engine/phon'

function item(symbol: string, features: Phoneme['features'] = {}): Phoneme {
  return { id: symbol, symbol, features, graphemes: { ortho: 'X' }, notes: 'note' }
}

describe('音位分组与拖动', () => {
  it('自定义音位可以进入空组，保存后仍用于推断配列', () => {
    const lang = createLanguage({ name: 'test', phonemes: [item('★', { custom: 'x' })] })
    const original = lang.phonemes[0]
    expect(groupOf(original)).toBe('other')
    for (const group of ['vowel', 'consonant', 'other'] as const) {
      expect(moveInventoryPhoneme(lang, '★', group)).toBe(true)
      expect(lang.phonemes).toHaveLength(1)
      expect(lang.phonemes[0]).toBe(original)
      const saved = JSON.parse(JSON.stringify(lang)) as typeof lang
      const p = saved.phonemes[0]
      expect(p).toMatchObject(item('★', { custom: 'x' }))
      expect(groupOf(p)).toBe(group)
      expect(phonemeKind(saved, p)).toBe(group === 'other' ? null : group)
      const column = group === 'other' ? 'unknown' : group === 'vowel' ? 'nuclei' : 'onsets'
      expect(phonotacticsFromInventory(saved)[column]).toEqual(['★'])
    }
  })

  it('按 ID 落在指定位置，组内排序不覆盖音节性与手工特征', () => {
    const lang = createLanguage({
      name: 'test',
      phonemes: [item('★'), item('n̩', { type: 'consonant', syllabic: 'yes' }), item('p')]
    })
    expect(moveInventoryPhoneme(lang, '★', 'consonant', 'p')).toBe(true)
    expect(lang.phonemes.map((p) => p.id)).toEqual(['n̩', 'p', '★'])
    expect(moveInventoryPhoneme(lang, 'n̩', 'consonant', '★')).toBe(true)
    expect(lang.phonemes.map((p) => p.id)).toEqual(['p', '★', 'n̩'])
    expect(lang.phonemes[2].features).toEqual({ type: 'consonant', syllabic: 'yes' })
  })

  it('忽略失效、同一项或分组不匹配的落点', () => {
    const lang = createLanguage({ name: 'test', phonemes: [item('★'), item('p')] })
    const before = JSON.stringify(lang)
    expect(moveInventoryPhoneme(lang, 'deleted', 'consonant', 'p')).toBe(false)
    expect(moveInventoryPhoneme(lang, '★', 'vowel', 'deleted')).toBe(false)
    expect(moveInventoryPhoneme(lang, '★', 'vowel', 'p')).toBe(false)
    expect(moveInventoryPhoneme(lang, 'p', 'consonant', 'p')).toBe(false)
    expect(JSON.stringify(lang)).toBe(before)
  })
})
