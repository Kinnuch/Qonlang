/** 完全合成的公开夹具：两个 Unicode 共用一字形；liga 和 salt 各指向一个无编码字形。 */
import { Bytes, assembleSfnt, writeTtf } from '$lib/script/fontWriter'
import { sfntTables } from '$lib/script/fontPatch'
import { rectContour } from '$lib/script/glyphGeometry'

export function layoutFont(): ArrayBuffer {
  const font = writeTtf({
    familyName: 'Qonlang Public Layout Probe',
    ascender: 800,
    descender: -200,
    timestamp: 0,
    glyphs: [
      {
        codepoints: [0x66],
        advance: 600,
        contours: [rectContour(100, 0, 250, 700), rectContour(100, 500, 500, 650)]
      },
      {
        codepoints: [0x69],
        advance: 300,
        contours: [rectContour(75, 0, 225, 500), rectContour(75, 600, 225, 750)]
      },
      { codepoints: [0x61, 0x41], advance: 600, contours: [rectContour(60, 0, 540, 600)] },
      {
        codepoints: [],
        advance: 950,
        contours: [
          rectContour(70, 0, 230, 750),
          rectContour(70, 550, 880, 710),
          rectContour(710, 0, 880, 500)
        ]
      },
      {
        codepoints: [],
        advance: 800,
        contours: [rectContour(40, 0, 760, 250), rectContour(300, 250, 500, 750)]
      },
      { codepoints: [0x62], advance: 600, contours: [rectContour(60, 0, 540, 600)] },
      { codepoints: [0x20], advance: 250, contours: [] }
    ]
  })
  const script = new Bytes()
    .u16(1)
    .tag('DFLT')
    .u16(8)
    .u16(4)
    .u16(0)
    .u16(0)
    .u16(0xffff)
    .u16(2)
    .u16(0)
    .u16(1)
    .out()
  const features = new Bytes()
    .u16(2)
    .tag('liga')
    .u16(14)
    .tag('salt')
    .u16(20)
    .u16(0)
    .u16(1)
    .u16(0)
    .u16(0)
    .u16(1)
    .u16(1)
    .out()
  const ligaSub = new Bytes()
    .u16(1)
    .u16(18)
    .u16(1)
    .u16(8)
    .u16(1)
    .u16(4)
    .u16(4)
    .u16(2)
    .u16(2)
    .u16(1)
    .u16(1)
    .u16(1)
    .out()
  const altSub = new Bytes().u16(1).u16(12).u16(1).u16(8).u16(1).u16(5).u16(1).u16(1).u16(3).out()
  const ligaLookup = new Bytes().u16(4).u16(0).u16(1).u16(8).bytes(ligaSub).out()
  const altLookup = new Bytes().u16(3).u16(0).u16(1).u16(8).bytes(altSub).out()
  const lookups = new Bytes()
    .u16(2)
    .u16(6)
    .u16(6 + ligaLookup.length)
    .bytes(ligaLookup)
    .bytes(altLookup)
    .out()
  const gsub = new Bytes()
    .u32(0x00010000)
    .u16(10)
    .u16(10 + script.length)
    .u16(10 + script.length + features.length)
    .bytes(script)
    .bytes(features)
    .bytes(lookups)
    .out()
  const tables = sfntTables(font)!
  tables.set('GSUB', gsub)
  const names = ['.notdef', 'f', 'i', 'a', 'f_i', 'a.alt', 'b', 'space']
  const post = new Bytes().u32(0x00020000).bytes(new Uint8Array(28)).u16(names.length)
  names.forEach((_, i) => post.u16(258 + i))
  names.forEach((name) => {
    post.u8(name.length)
    for (const char of name) post.u8(char.charCodeAt(0))
  })
  tables.set('post', post.out())
  return assembleSfnt(0x00010000, [...tables])
}
