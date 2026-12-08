import { describe, expect, it } from 'vitest'
import { createProject, createScript } from '$lib/core/factory'
import type { Glyph, GlyphMarkPosition } from '$lib/core/model'
import { serializeProject, parseProject } from '$lib/core/serialize'
import { layoutScriptText, scriptTextHtml } from '$lib/script/glyphMarks'
import { encodeGlyphs, decodeGlyphs } from '$lib/script/glyphClipboard'
import { clearScriptCache, renderScript } from '$lib/script/render'

const glyph = (char: string, value: string, position?: GlyphMarkPosition): Glyph => ({
  id: 'glyph-' + char,
  char,
  value,
  category: 'letter',
  name: '',
  notes: '',
  ...(position ? { mark: { position, x: 0.1, y: -0.05 } } : {})
})
function fixture() {
  const script = createScript('Marked writing')
  script.glyphs = [
    glyph('𐀀', 'a'),
    glyph('^', 'x', 'above'),
    glyph('!', 'y', 'below'),
    glyph('^^', 'z', 'overlay'),
    glyph('L', 'l', 'left'),
    glyph('R', 'r', 'right')
  ]
  return script
}

describe('glyph mark layout', () => {
  it('attaches subsequent marks to a base after mapping, keeps their order and exact source offsets', () => {
    const p = createProject({ name: 'Marks', template: 'blank', uiLocale: 'en' }),
      script = fixture()
    script.rules = 'q > z\n@glyphs'
    p.languages[0].scripts = [script]
    const text = renderScript(p.languages[0], script, 'aqylr')
    expect(text).toBe('𐀀^^!LR')
    const parts = layoutScriptText(script, text)!
    expect(parts).toHaveLength(1)
    expect(parts[0].base).toBe('𐀀')
    expect(parts[0].marks.map((m) => [m.text, m.position, m.start])).toEqual([
      ['^^', 'overlay', 2],
      ['!', 'below', 4],
      ['L', 'left', 5],
      ['R', 'right', 6]
    ])
    expect(parts.flatMap((p) => [p.base, ...p.marks.map((m) => m.text)]).join('')).toBe(text)
    const restored = parseProject(serializeProject(p)).languages[0].scripts[0]
    expect(layoutScriptText(restored, text)).toEqual(parts)
    expect(decodeGlyphs(encodeGlyphs(script.glyphs))?.map((g) => g.mark)).toEqual(
      script.glyphs.map((g) => g.mark)
    )
  })
  it('preserves native grapheme clusters, whitespace, and unattached marks', () => {
    const script = fixture()
    expect(layoutScriptText(script, 'plain العربية')).toBeNull()
    expect(layoutScriptText(script, '^\n!')).toBeNull()
    const parts = layoutScriptText(script, 'a\u0301^\n!👩‍🔬!')!
    expect(parts.map((p) => [p.base, p.marks.map((m) => m.text)])).toEqual([
      ['á', ['^']],
      ['\n!', []],
      ['👩‍🔬', ['!']]
    ])
    script.glyphs.push(glyph('\u0301', 'v', 'above'))
    expect(layoutScriptText(script, 'A\u0301')![0].marks[0].text).toBe('\u0301')
  })
  it('keeps spacing between bases, supports safe exported HTML and invalidates edits', () => {
    const sc = fixture()
    sc.kerningPairs = [{ left: '𐀀', right: 'b', adjustment: 0.3 }]
    expect(layoutScriptText(sc, '𐀀!b')![0].gapAfter).toBe(0.3)
    expect(layoutScriptText(sc, 'المغرب')).toBeNull()
    expect(scriptTextHtml(sc, '<img src=x>𐀀^')).toContain('&lt;img src=x&gt;')
    expect(scriptTextHtml(sc, '<img src=x>𐀀^')).not.toContain('<img')
    sc.glyphs[1].mark = { position: 'right', x: 0.45 }
    clearScriptCache()
    expect(layoutScriptText(sc, 'a^')![0].marks[0]).toMatchObject({ position: 'right', x: 0.45 })
    const legacy = createScript('Legacy')
    legacy.glyphs = [{ ...glyph('^', 'x'), category: 'diacritic' }]
    expect(layoutScriptText(legacy, 'a^')).toBeNull()
  })
})
