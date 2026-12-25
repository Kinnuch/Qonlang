import { describe, it, expect } from 'vitest'
import { createLanguage, createScript, newId } from '$lib/core/factory'
import { projectCharacterIndex, searchProjectCharacters } from '$lib/script/characterSearch'
import type { Glyph } from '$lib/core/model'

function glyph(char: string, name: string, value: string, category = 'letter'): Glyph {
  return { id: newId(), char, name, value, category, notes: '' }
}

function fixture() {
  const lang = createLanguage({ name: 'A' }),
    remote = createLanguage({ name: 'B' })
  const a = createScript('Runic'),
    b = createScript('Alphabet'),
    c = createScript('Other')
  a.glyphs = [
    glyph('ᚨ', 'Ansuz', 'a/ay', 'vowel'),
    glyph('ᚨ', '安', 'ay、ga，á', 'vowel'),
    glyph('ᛟ', 'Othala', 'o', 'vowel'),
    glyph('ᛁ', 'Isaz', 'i', 'vowel'),
    glyph('a\u0301', 'accent', 'dead'),
    glyph('\u0348', 'double bar', '', 'mark'),
    glyph('\uf876', '私用区', 'g02', 'other'),
    glyph('𐞥', 'modifier', '', 'special'),
    glyph('', 'Empty', 'void')
  ]
  b.glyphs = [glyph('\uf876', '提笔', 'ga'), glyph('⽔', '水', 'k01', '象形')]
  c.glyphs = [glyph('\uf876', 'river', 'g03'), glyph('ᛜ', 'water', 'ay')]
  lang.scripts = [a, b]
  remote.scripts = [c]
  const label = (category: string) => (category === 'vowel' ? '元音符号' : category)
  const build = () => projectCharacterIndex([remote, lang], lang.id, label)
  const index = build()
  const search = (q: string) => searchProjectCharacters(index, q)
  return { lang, remote, a, b, c, search, build, label }
}

describe('字符面板 · 工程字形检索', () => {
  it('当前语言优先，完整匹配优先于包含匹配，不同文字可在相同私用码位上有不同字形', () => {
    const { search } = fixture()
    for (const raw of ['\uf876', 'U+F876', '0xf876', 'F876']) {
      expect(search(raw).map((r) => r.script.name)).toEqual(['Runic', 'Alphabet', 'Other'])
    }
    expect(search('  AY ').map((x) => x.language)).toEqual(['A', 'B'])
    expect(search('水')[0]).toMatchObject({ char: '⽔', language: 'A' })
    expect(search('g03')[0]).toMatchObject({ char: '\uf876', language: 'B' })
  })
  it('同套文字重复字符只展示一次，保留名称、多个读音、分类及其译名', () => {
    const { search } = fixture()
    expect(search('AnSuZ')[0]).toMatchObject({
      char: 'ᚨ',
      names: ['Ansuz', '安'],
      readings: ['a', 'ay', 'ga', 'á']
    })
    for (const q of ['安', 'aNs', 'suz', 'ɡa', 'á', 'ᚨ', 'U+16A8']) {
      expect(search(q).filter((row) => row.char === 'ᚨ')).toHaveLength(1)
    }
    for (const q of ['vowel', '元音符号'])
      expect(search(q).map((x) => x.char)).toEqual(['ᚨ', 'ᛟ', 'ᛁ'])
    expect(search('alphabet').map((x) => x.char)).toEqual(['\uf876', '⽔'])
    expect(search('象形')[0].char).toBe('⽔')
  })
  it('组合附标、补充平面和 Unicode 检索不改变原序列，十六进制形状的转写值也能直接搜', () => {
    const { search } = fixture()
    for (const raw of ['◌\u0348', '\u0348', 'U+0348']) expect(search(raw)[0].char).toBe('\u0348')
    expect(search('U+107A5')[0].char).toBe('𐞥')
    expect(search('á').some((x) => x.char === 'a\u0301')).toBe(true)
    expect(search('dead')[0].char).toBe('a\u0301')
    expect(search('U+DEAD')).toEqual([])
    expect(search('U+0061')).toEqual([])
    expect(search('U+0061 U+0301')[0].char).toBe('a\u0301')
  })
  it('过滤无字符记录和空查询，切换项目和更新字形后不误用原来的查询结果', () => {
    const { a, search, build, label, remote } = fixture()
    expect(search('void')).toEqual([])
    expect(search(' \n')).toEqual([])
    expect(search('U+110000')).toEqual([])
    a.glyphs[0].name = 'renamed'
    const fresh = build()
    expect(searchProjectCharacters(fresh, 'ansuz')).toEqual([])
    expect(searchProjectCharacters(fresh, 'renamed')[0].char).toBe('ᚨ')
    expect(
      searchProjectCharacters(projectCharacterIndex([remote], null, label), 'renamed')
    ).toEqual([])
    expect(searchProjectCharacters(projectCharacterIndex([], null, label), 'a')).toEqual([])
  })
})
