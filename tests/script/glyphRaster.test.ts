import { describe, expect, it } from 'vitest'
import { parse } from 'opentype.js'
import { createScript } from '$lib/core/factory'
import { glyphRaster, drawingFromGlyphRaster } from '$lib/script/glyphRaster'
import { buildScriptFont, drawingFromFont } from '$lib/script/fontBuild'
import { toWoff } from '$lib/script/fontWriter'
import { contourArea } from '$lib/script/glyphGeometry'

function raster(
  rows: string[],
  ink: number[] = [5, 0, 0, 255],
  paper: number[] = [255, 255, 255, 255]
) {
  const pixels = Uint8ClampedArray.from(
    rows.flatMap((row) => [...row].flatMap((c) => (c === '#' ? ink : paper)))
  )
  return glyphRaster(rows[0].length, rows.length, pixels)
}
const ring = ['.......', '.####..', '.#..#..', '.####..', '.......']

describe('raster image glyph import', () => {
  it('uses border colour and transparency to capture pale ink, low-contrast coloured ink and paper scans', () => {
    for (const [ink, paper] of [
      [
        [255, 255, 255, 255],
        [145, 11, 42, 0]
      ],
      [
        [255, 225, 8, 255],
        [248, 248, 247, 255]
      ],
      [
        [225, 213, 204, 255],
        [215, 204, 197, 255]
      ],
      [
        [248, 248, 248, 255],
        [5, 10, 15, 255]
      ]
    ]) {
      const src = raster(ring, ink, paper),
        glyph = drawingFromGlyphRaster(src, src.threshold)
      expect(glyph?.contours?.map((c) => Math.sign(contourArea(c))).sort()).toEqual([-1, 1])
      expect(glyph?.contours?.map((c) => c.cmds.length)).toEqual([5, 5])
    }
  })
  it('keeps diagonally touching components separate and reports empty images without creating a glyph', () => {
    const src = raster(['.....', '.#...', '..#..', '.....'])
    expect(drawingFromGlyphRaster(src, src.threshold)?.contours).toHaveLength(2)
    const white = raster(['....', '....'])
    expect(drawingFromGlyphRaster(white, white.threshold)).toBeNull()
    const clear = raster(['###', '###'], [0, 0, 0, 0])
    expect(drawingFromGlyphRaster(clear, clear.threshold)).toBeNull()
  })
  it('inverts tightly cropped figures while transparent pixels always remain empty', () => {
    const cropped = raster(['#####', '#...#', '#...#', '#####'])
    expect(drawingFromGlyphRaster(cropped, cropped.threshold, true)?.contours).toHaveLength(2)
    const empty = raster(['###', '###'], [255, 255, 255, 0])
    expect(drawingFromGlyphRaster(empty, empty.threshold, true)).toBeNull()
  })
  it('reopens from project JSON and exports a PUA glyph with a real hole as TTF and WOFF', async () => {
    const src = raster(ring),
      drawing = drawingFromGlyphRaster(src, src.threshold)!
    const script = createScript('Raster QA')
    script.glyphs.push({
      id: 'img',
      name: 'test',
      char: '\uE110',
      value: 'x',
      notes: '',
      category: 'letter',
      drawing
    })
    const ttf = buildScriptFont(JSON.parse(JSON.stringify(script)))
    for (const data of [ttf, await toWoff(ttf)]) {
      const glyph = parse(data).charToGlyph('\uE110')
      expect(glyph.index).toBeGreaterThan(0)
      expect(glyph.advanceWidth).toBe(drawing.advance)
      expect(glyph.path.commands.filter((c) => c.type === 'Z')).toHaveLength(2)
      const restored = drawingFromFont(data, '\uE110')!
      expect(restored.contours?.map((c) => Math.sign(contourArea(c))).sort()).toEqual([-1, 1])
    }
  })
  it('bounds high-frequency content and keeps aspect ratios for non-square images', () => {
    const src = raster(
      Array.from({ length: 160 }, (_, y) =>
        Array.from({ length: 160 }, (_, x) =>
          x > 2 && y > 2 && x < 157 && y < 157 && (x + y) % 2 === 0 ? '#' : '.'
        ).join('')
      )
    )
    const drawing = drawingFromGlyphRaster(src, src.threshold)
    expect(drawing?.contours?.reduce((sum, c) => sum + c.cmds.length, 0) ?? 0).toBeLessThanOrEqual(
      4096
    )
    const bar = raster(['........', '.######.', '........'])
    expect(drawingFromGlyphRaster(bar, bar.threshold)?.advance).toBe(980)
  })
})

it('keeps a border-filling SVG frame and a solid viewport-sized rectangle', () => {
  const rgba = new Uint8ClampedArray(16 * 16 * 4)
  for (let i = 0; i < 16 * 16; i++) rgba[i * 4 + 3] = 255
  const block = glyphRaster(16, 16, rgba, true)
  expect(drawingFromGlyphRaster(block, block.threshold)?.contours).toHaveLength(1)
  for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) rgba[(y * 16 + x) * 4 + 3] = 0
  const ring = glyphRaster(16, 16, rgba, true)
  expect(drawingFromGlyphRaster(ring, ring.threshold)?.contours).toHaveLength(2)
})
