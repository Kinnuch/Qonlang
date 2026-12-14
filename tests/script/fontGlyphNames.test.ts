import { describe, expect, it } from 'vitest'
import { Font, Glyph as FontGlyph, Path } from 'opentype.js'
import type { Glyph } from '$lib/core/model'
import { parseFont } from '$lib/script/fontParse'
import { planFontImport } from '$lib/script/fontImport'
import { fontGlyphNames, placeGlyphNames } from '$lib/script/fontGlyphNames'

const font = new Font({
  familyName: 'Glyph name fixture',
  styleName: 'Regular',
  unitsPerEm: 1000,
  ascender: 800,
  descender: -200,
  glyphs: ['.notdef', 'sun', 'moon', 'star'].map(
    (name, index) =>
      new FontGlyph({
        name,
        unicode: index === 0 ? 0 : 0xe001 + index,
        advanceWidth: 500,
        path: new Path()
      })
  )
}).toArrayBuffer()
const parsed = parseFont(font)
const names = fontGlyphNames(parsed, font)
const { glyphs } = planFontImport(parsed, { glyphs: [] }, 'fixture')
const existing: Glyph = {
  id: 'edited',
  char: '☼',
  value: 'sun, day',
  name: 'moon',
  category: 'glyph',
  notes: 'kept'
}

describe('placing names from fonts', () => {
  it('reads native CFF glyph names and keeps the import plan immutable', () => {
    expect([...names.values()]).toEqual(['sun', 'moon', 'star'])
    const original = JSON.stringify(glyphs)
    const result = placeGlyphNames(glyphs, names, [], 'value')
    expect(result.glyphs.map((g) => g.value)).toEqual(['sun', 'moon', 'star'])
    expect(result.glyphs.map((g) => g.name)).toEqual(['', '', ''])
    expect(JSON.stringify(glyphs)).toBe(original)
  })
  it('skips collisions with an existing reading, name, or a different incoming glyph', () => {
    const result = placeGlyphNames(glyphs, names, [existing], 'value')
    expect(result.conflicts).toBe(1)
    expect(result.glyphs[0].value).toBe('')
    expect(placeGlyphNames(glyphs, names, [existing], 'name').glyphs[1].name).toBe('')
    const repeated = new Map(names).set(2, 'sun')
    expect(placeGlyphNames(glyphs, repeated, [], 'value').conflicts).toBe(2)
    expect(existing.notes).toBe('kept')
  })
  it('does not reinsert a conflicting glyph name via the Latin default reading', () => {
    const entry = { ...glyphs[0], value: 'a, A' }
    const userGlyph = { ...existing, value: 'a' }
    const result = placeGlyphNames(
      [entry],
      new Map([[entry.fontSource.glyphIndex, 'a']]),
      [userGlyph],
      'value'
    )
    expect(result.glyphs[0].value).toBe('A')
    expect(result.conflicts).toBe(1)
  })
  it('uses notes or category on request and excludes existing rows and generated IDs', () => {
    const rows = glyphs.map((g, i) => ({ ...g, skip: i === 0 }))
    expect(placeGlyphNames(rows, names, [], 'notes').glyphs[1].notes).toBe('moon')
    expect(placeGlyphNames(rows, names, [], 'category').glyphs[2].category).toBe('star')
    expect(placeGlyphNames(rows, names, [], 'ignore').glyphs[1].name).toBe('')
    expect(placeGlyphNames(rows, names, [], 'name').count).toBe(2)
    expect(placeGlyphNames(rows, new Map(), [], 'name').count).toBe(0)
  })
})
