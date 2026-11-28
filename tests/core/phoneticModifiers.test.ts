import { describe, expect, it } from 'vitest'
import { allSymbols, LATIN_EXTRA, SYMBOLS, TONES } from '$lib/ipa/data'
import { modifierBase, PHONETIC_MODIFIERS } from '$lib/ipa/phoneticModifiers'

describe('字符面板的语音上标与下标', () => {
  it('保留26个独立小写上标和Unicode小型大写修饰字母', () => {
    expect(PHONETIC_MODIFIERS[0].items.map(modifierBase).join('')).toBe(
      'abcdefghijklmnopqrstuvwxyz'
    )
    expect(PHONETIC_MODIFIERS[1].items).toContain('𐞀')
    expect(PHONETIC_MODIFIERS[1].items).toHaveLength(15)
    expect(LATIN_EXTRA.at(-1)?.items).toContain('ₓ')
    const glyphs = PHONETIC_MODIFIERS.flatMap((group) => group.items)
    expect(new Set(glyphs).size).toBe(glyphs.length)
  })
  it('可按基字查找增补平面符号，数字及运算符保留真实编码', () => {
    expect(allSymbols().find((entry) => entry.en === 'Superscript q')?.s).toBe('𐞥')
    expect(SYMBOLS.some((s) => s.s === '₉')).toBe(true)
    expect(SYMBOLS.some((s) => s.s === '₋')).toBe(true)
    expect(TONES.some((s) => s.s === '⁹')).toBe(true)
  })
})
