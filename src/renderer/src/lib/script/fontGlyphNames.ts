import { parse } from 'opentype.js'
import type { Glyph } from '$lib/core/model'
import { canonicalG } from '$lib/ipa/equivalence'
import { glyphValues } from './glyphValues'
import type { FontImportGlyph } from './fontImport'
import type { ParsedFont } from './fontParse'

export type GlyphNameField = 'name' | 'value' | 'notes' | 'category' | 'ignore'
export type MappedGlyph = FontImportGlyph & { notes?: string; category?: string }
interface NamePlacement {
  glyphs: MappedGlyph[]
  count: number
  conflicts: number
  example?: MappedGlyph
}

/** post 3.0 的 OpenType 字体也可能在 CFF 的 charset 表中保留名称。 */
export function fontGlyphNames(parsed: ParsedFont, sfnt: ArrayBuffer): Map<number, string> {
  const names = new Map<number, string>()
  function add(gid: number, name?: string | null): void {
    const text = name?.trim()
    if (
      !text ||
      /^(?:\.notdef|\.null|nonmarkingreturn|gid\d+)$/i.test(text) ||
      /\p{Cc}/u.test(text)
    )
      return
    names.set(gid, text)
  }
  for (const glyph of parsed.entries) add(glyph.glyphIndex, glyph.name)
  if (new DataView(sfnt).getUint32(0) === 0x4f54544f && names.size < parsed.entries.length) {
    try {
      const font = parse(sfnt)
      for (const glyph of parsed.entries) {
        const gid = glyph.glyphIndex
        if (!names.has(gid)) add(gid, font.glyphs.get(gid)?.name)
      }
    } catch {
      // 某些字体只有平台能渲染；仍可按 cmap 导入。
    }
  }
  return names
}

/** 只为新建的字形分配名称。预览与提交共用结果，原有卡片及同批其他字形的读音优先。 */
export function placeGlyphNames(
  items: readonly FontImportGlyph[],
  names: ReadonlyMap<number, string>,
  existing: readonly Glyph[],
  field: GlyphNameField
): NamePlacement {
  const key = (s: string): string => canonicalG(s.trim().normalize('NFC'))
  const knownNames = new Set(existing.map((g) => key(g.name)))
  const knownReadings = new Set(existing.flatMap(glyphValues).map(key))
  const defaults = new Map<string, number>()
  const duplicates = new Map<string, number>()
  const hasValue = field === 'value'
  for (const g of items) {
    if (g.skip) continue
    const gid = g.fontSource.glyphIndex
    for (const reading of glyphValues(g)) defaults.set(key(reading), gid)
    const text = names.get(gid)
    if (text) duplicates.set(key(text), (duplicates.get(key(text)) ?? 0) + 1)
  }
  let count = 0,
    conflicts = 0
  let example: MappedGlyph | undefined
  const glyphs = items.map((g): MappedGlyph => {
    const gid = g.fontSource.glyphIndex,
      text = names.get(gid)
    if (g.skip || !text) return g
    count++
    const item: MappedGlyph = { ...g, name: '' }
    if (field === 'ignore') return item
    const value = key(text)
    const duplicate = (duplicates.get(value) ?? 0) > 1
    const collision = hasValue
      ? duplicate ||
        knownReadings.has(value) ||
        (defaults.has(value) && defaults.get(value) !== gid) ||
        glyphValues({ value: text }).length !== 1
      : field === 'name' && (duplicate || knownNames.has(value))
    if (collision) {
      // 同一名称也可能正好是自动推断的拉丁字母读音，冲突时不能从默认值再写回去。
      if (hasValue)
        item.value = glyphValues(g)
          .filter((reading) => !knownReadings.has(key(reading)))
          .join(', ')
      conflicts++
      return item
    }
    item[field] = text
    example ??= item
    return item
  })
  return { glyphs, count, conflicts, example }
}
