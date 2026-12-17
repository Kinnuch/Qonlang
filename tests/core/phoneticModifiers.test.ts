import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import wawoff2 from 'wawoff2'
import { allSymbols, LATIN_EXTRA, SYMBOLS, TONES } from '$lib/ipa/data'
import { modifierBase, PHONETIC_MODIFIERS } from '$lib/ipa/phoneticModifiers'
import { parseFont } from '$lib/script/fontParse'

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
  it('大写上标 S 保留 U+A7F1，内置后备字体只补齐这一组上标', async () => {
    const capitals = PHONETIC_MODIFIERS.find((g) => g.en === 'Superscript capital')!.items
    expect(capitals.find((s) => modifierBase(s) === 'S')).toBe('\uA7F1')
    const file = new URL(
      '../../src/renderer/src/assets/fonts/modifier-capitals.woff2',
      import.meta.url
    )
    const data = await wawoff2.decompress(readFileSync(file))
    const font = parseFont(Uint8Array.from(data).buffer)
    expect(new Set(font.glyphs.map((g) => g.char))).toEqual(new Set(capitals))
  })
  it('可按基字查找增补平面符号，数字及运算符保留真实编码', () => {
    expect(allSymbols().find((entry) => entry.en === 'Superscript q')?.s).toBe('𐞥')
    expect(SYMBOLS.some((s) => s.s === '₉')).toBe(true)
    expect(SYMBOLS.some((s) => s.s === '₋')).toBe(true)
    expect(TONES.some((s) => s.s === '⁹')).toBe(true)
  })
})
