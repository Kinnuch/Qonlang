/** 字体导入只增加 cmap 别名，不移动 GID，也不重新生成 GSUB/GPOS 或字形轮廓。 */
import type { Glyph, Script } from '$lib/core/model'
import { parseFont, type ParsedFont } from './fontParse'
import { assembleSfnt, buildCmap, Bytes } from './fontWriter'
import { glyphValues } from './glyphValues'
import { canonicalG } from '$lib/ipa/equivalence'

export interface FontImportGlyph {
  char: string
  name: string
  value: string
  fontSource: NonNullable<Glyph['fontSource']>
  skip: boolean
}
export interface FontImportPlan {
  glyphs: FontImportGlyph[]
  aliases: [number, number][]
  aliasCount: number
  unencodedCount: number
  merges: {
    keepId: string
    removeIds: string[]
    value: string
    fontSource: NonNullable<Glyph['fontSource']>
    before: [string, string][]
  }[]
  mergeCount: number
}

const visibleCodepoint = (cp: number): boolean => cp > 0x20 && !(cp >= 0x7f && cp <= 0xa0)

export function planFontImport(
  parsed: ParsedFont,
  script: Pick<Script, 'glyphs'> & Partial<Pick<Script, 'rules' | 'packing'>>,
  fingerprint: string,
  usedChars: Iterable<string> = [],
  legacy?: {
    sameSourceBytes: boolean
    category: (glyph: Pick<Glyph, 'char' | 'value'>) => string
    protectedIds?: ReadonlySet<string>
  }
): FontImportPlan {
  const encoded = new Map(parsed.glyphs.map((g) => [g.codepoint, g.glyphIndex]))
  const reserved = new Set(encoded.keys())
  for (const text of usedChars) for (const char of text) reserved.add(char.codePointAt(0)!)
  const existing = new Map(script.glyphs.filter((g) => g.char).map((g) => [g.char, g]))
  const sources = new Map(
    script.glyphs
      .filter((g) => g.fontSource?.fingerprint === fingerprint)
      .map((g) => [g.fontSource!.glyphIndex, g])
  )
  const legacyGroups = new Map<number, Glyph[]>()
  const readingOwners = new Map<string, Set<Glyph>>()
  for (const glyph of script.glyphs) {
    const cp = [...glyph.char].length === 1 ? glyph.char.codePointAt(0) : undefined
    const gid = cp === undefined ? undefined : encoded.get(cp)
    if (gid !== undefined && cp !== undefined && visibleCodepoint(cp)) {
      const rows = legacyGroups.get(gid) ?? []
      rows.push(glyph)
      legacyGroups.set(gid, rows)
    }
    for (const reading of glyphValues(glyph)) {
      const key = canonicalG(reading),
        owners = readingOwners.get(key) ?? new Set<Glyph>()
      owners.add(glyph)
      readingOwners.set(key, owners)
    }
  }
  const merges: FontImportPlan['merges'] = []
  const substantiveRules = (script.rules ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(';'))
  // expandRules 对空串和纯注释也会自动追加字形映射。
  const defaultMapping =
    substantiveRules.length === 0 ||
    (substantiveRules.length === 1 && substantiveRules[0] === '@glyphs')
  const ordinaryKeys = new Set(['id', 'char', 'name', 'value', 'category', 'notes'])
  const legacyMerge = (
    entry: ParsedFont['entries'][number],
    source: NonNullable<Glyph['fontSource']>
  ): Glyph | undefined => {
    if (!legacy?.sameSourceBytes) return
    const rows = legacyGroups.get(entry.glyphIndex) ?? []
    if (rows.length < 2 || new Set(rows.map((row) => row.char)).size !== rows.length) return
    const isDefault = (row: Glyph): boolean => {
      const defaultValue = /^[A-Za-z0-9]$/.test(row.char) ? row.char : ''
      return (
        !row.fontSource &&
        !row.drawing &&
        row.notes === '' &&
        row.name === entry.name &&
        row.value === defaultValue &&
        row.category === legacy.category(row) &&
        !Object.keys(row).some(
          (key) =>
            !ordinaryKeys.has(key) && (row as unknown as Record<string, unknown>)[key] !== undefined
        )
      )
    }
    const edited = rows.filter((row) => !isDefault(row))
    const protectedRows = rows.filter((row) => legacy.protectedIds?.has(row.id))
    if (edited.length > 1 || protectedRows.length > 1) return
    const keep = edited[0] ?? protectedRows[0] ?? rows[0]
    if (keep.fontSource || keep.drawing || protectedRows.some((row) => row !== keep)) return
    if (rows.some((row) => row !== keep && !isDefault(row))) return
    const removing = rows.filter((row) => row !== keep)
    if (removing.some((row) => /^[,，]$/u.test(row.char))) return
    // 空读音行不参与自动映射/音节表；若要迁移实际读音，则只处理可证明没有后续字符规则的默认映射。
    if (
      removing.some((row) => glyphValues(row).length) &&
      (script.packing?.enabled || !defaultMapping)
    )
      return
    const readings = [...new Set(rows.flatMap(glyphValues))]
    if (
      readings.some((reading) =>
        [...(readingOwners.get(canonicalG(reading)) ?? [])].some((owner) => !rows.includes(owner))
      )
    )
      return
    const removed = new Set(rows.filter((row) => row !== keep).map((row) => row.id))
    // 自定义数据若明确指向待移除的ID，就保留该组；不猜测或重写用户的引用。
    const seen = new Set<object>()
    const refers = (value: unknown): boolean => {
      if (typeof value === 'string') return removed.has(value)
      if (!value || typeof value !== 'object' || seen.has(value)) return false
      seen.add(value)
      if (seen.size > 256) return true
      return Object.values(value).some(refers)
    }
    if (Object.entries(keep).some(([key, value]) => !ordinaryKeys.has(key) && refers(value))) return
    const existingReadings = new Set(glyphValues(keep).map(canonicalG))
    const additions = readings.filter((reading) => !existingReadings.has(canonicalG(reading)))
    const value = additions.length
      ? (keep.value.trim() ? keep.value + ', ' : keep.value) + additions.join(', ')
      : keep.value
    merges.push({
      keepId: keep.id,
      removeIds: [...removed],
      value,
      fontSource: { ...source, legacyIds: [...removed] },
      before: rows.map((row) => [row.id, JSON.stringify(row)])
    })
    return keep
  }
  let bmp = 0xf8fe,
    supplementary = 0xf0000
  const nextPrivate = (): number => {
    while (bmp >= 0xe000 && reserved.has(bmp)) bmp--
    if (bmp >= 0xe000) {
      const cp = bmp--
      reserved.add(cp)
      return cp
    }
    while (supplementary <= 0x10fffd) {
      if (supplementary === 0xffffe) supplementary = 0x100000
      const cp = supplementary++
      if (!reserved.has(cp)) {
        reserved.add(cp)
        return cp
      }
    }
    throw new Error('No unused private-use codepoint')
  }
  const glyphs: FontImportGlyph[] = [],
    aliases: [number, number][] = []
  let aliasCount = 0,
    unencodedCount = 0
  for (const entry of parsed.entries) {
    const cps = entry.codepoints.filter(visibleCodepoint)
    if (entry.codepoints.length && !cps.length) continue
    const source = { fingerprint, glyphIndex: entry.glyphIndex, codepoints: entry.codepoints }
    const old =
      legacyMerge(entry, source) ??
      cps.map((cp) => existing.get(String.fromCodePoint(cp))).find(Boolean) ??
      sources.get(entry.glyphIndex)
    let cp = cps[0]
    if (!entry.codepoints.length) {
      const oldChars = [...(old?.char ?? '')]
      const oldCp = oldChars.length === 1 ? oldChars[0].codePointAt(0)! : undefined
      cp =
        oldCp !== undefined && (!encoded.has(oldCp) || encoded.get(oldCp) === entry.glyphIndex)
          ? oldCp
          : nextPrivate()
      aliases.push([cp, entry.glyphIndex])
      unencodedCount++
    } else if (
      old &&
      entry.codepoints.includes(old.char.codePointAt(0)!) &&
      [...old.char].length === 1
    ) {
      cp = old.char.codePointAt(0)!
    }
    aliasCount += Math.max(0, cps.length - 1)
    const char = String.fromCodePoint(cp)
    glyphs.push({
      char,
      name: entry.name || `gid${entry.glyphIndex}`,
      value: cps
        .filter((c) => /^[A-Za-z0-9]$/.test(String.fromCodePoint(c)))
        .map((c) => String.fromCodePoint(c))
        .join(', '),
      fontSource: source,
      skip: !!old && old.char === char
    })
  }
  return {
    glyphs,
    aliases,
    aliasCount,
    unencodedCount,
    merges,
    mergeCount: merges.reduce((n, merge) => n + merge.removeIds.length, 0)
  }
}

/** 确认时再次核对预览快照。整批先验证后变更，不会部分合并或重建代表对象。 */
export function applyFontImportMerges(
  script: Pick<Script, 'glyphs'>,
  plan: FontImportPlan
): Map<string, string> | null {
  const rows = new Map(script.glyphs.map((g) => [g.id, g]))
  for (const merge of plan.merges)
    for (const [id, before] of merge.before)
      if (!rows.has(id) || JSON.stringify(rows.get(id)) !== before) return null
  const remap = new Map<string, string>()
  for (const merge of plan.merges) {
    const keep = rows.get(merge.keepId)!
    keep.value = merge.value
    keep.fontSource = merge.fontSource
    for (const id of merge.removeIds) remap.set(id, keep.id)
  }
  if (remap.size) script.glyphs = script.glyphs.filter((row) => !remap.has(row.id))
  return remap
}

/** 旧页面位置/引用仍可用原ID定位；数据本身不重写其他模块的引用。 */
export function resolveFontGlyphId(script: Pick<Script, 'glyphs'>, id: string): string | null {
  return (
    script.glyphs.find((g) => g.id === id)?.id ??
    script.glyphs.find((g) => g.fontSource?.legacyIds?.includes(id))?.id ??
    null
  )
}

function sourceTables(data: ArrayBuffer): { flavor: number; tables: Map<string, Uint8Array> } {
  const dv = new DataView(data)
  const base = dv.getUint32(0) === 0x74746366 ? dv.getUint32(12) : 0
  const flavor = dv.getUint32(base)
  if (![0x00010000, 0x4f54544f, 0x74727565].includes(flavor)) throw new Error('Unsupported sfnt')
  const tables = new Map<string, Uint8Array>()
  const count = dv.getUint16(base + 4)
  for (let i = 0; i < count; i++) {
    const rec = base + 12 + i * 16
    const tag = String.fromCharCode(...new Uint8Array(data, rec, 4))
    const start = dv.getUint32(rec + 8),
      length = dv.getUint32(rec + 12)
    if (start + length > data.byteLength) throw new Error('Invalid sfnt table')
    tables.set(tag, new Uint8Array(data.slice(start, start + length)))
  }
  return { flavor, tables }
}

/** 保留其他编码和变体选择符子表，仅替换四个标准 Unicode 记录。 */
function cmapWithAliases(original: Uint8Array, pairs: [number, number][]): Uint8Array {
  const unicode = buildCmap(pairs)
  const records: { platform: number; encoding: number; data: Uint8Array }[] = []
  const append = (bytes: Uint8Array, replace: boolean): void => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const count = dv.getUint16(2)
    const offsets = Array.from({ length: count }, (_, i) => dv.getUint32(8 + i * 8))
    for (let i = 0; i < count; i++) {
      const platform = dv.getUint16(4 + i * 8),
        encoding = dv.getUint16(6 + i * 8)
      if (
        replace &&
        ((platform === 0 && [3, 4].includes(encoding)) ||
          (platform === 3 && [1, 10].includes(encoding)))
      )
        continue
      const start = offsets[i]
      const end = Math.min(...offsets.filter((off) => off > start), bytes.length)
      if (start < 4 + count * 8 || end < start) throw new Error('Invalid cmap')
      records.push({ platform, encoding, data: bytes.slice(start, end) })
    }
  }
  append(original, true)
  append(unicode, false)
  records.sort((a, b) => a.platform - b.platform || a.encoding - b.encoding)
  const out = new Bytes().u16(0).u16(records.length)
  let offset = 4 + records.length * 8
  for (const r of records) {
    out.u16(r.platform).u16(r.encoding).u32(offset)
    offset += r.data.length
  }
  for (const r of records) out.bytes(r.data)
  return out.out()
}

export function aliasFontGlyphs(
  data: ArrayBuffer,
  aliases: readonly [number, number][]
): ArrayBuffer {
  if (!aliases.length && new DataView(data).getUint32(0) !== 0x74746366) return data
  const parsed = parseFont(data),
    { flavor, tables } = sourceTables(data)
  // 不认识的 Unicode 编码不能靠重建 cmap 猜测，否则可能丢掉原有字符。
  if (aliases.length) {
    const cmap = tables.get('cmap')!
    const dv = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength)
    let recognized = false
    for (let i = 0; i < dv.getUint16(2); i++) {
      const platform = dv.getUint16(4 + i * 8)
      const format = dv.getUint16(dv.getUint32(8 + i * 8))
      if (platform === 0 || platform === 3) recognized = true
      if ((platform === 0 || platform === 3) && ![4, 12, 14].includes(format))
        throw new Error('Unsupported Unicode cmap for glyph aliases')
    }
    if (!recognized && dv.getUint16(2) > 0)
      throw new Error('No supported Unicode cmap for glyph aliases')
  }
  const map = new Map(parsed.glyphs.map((g) => [g.codepoint, g.glyphIndex]))
  for (const [cp, gid] of aliases) {
    if (
      !Number.isInteger(cp) ||
      cp < 0 ||
      cp > 0x10ffff ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      !Number.isInteger(gid) ||
      gid <= 0 ||
      gid >= parsed.numGlyphs ||
      (map.has(cp) && map.get(cp) !== gid)
    )
      throw new Error('Invalid glyph alias')
    map.set(cp, gid)
  }
  if (aliases.length)
    tables.set(
      'cmap',
      cmapWithAliases(
        tables.get('cmap')!,
        [...map.entries()].sort((a, b) => a[0] - b[0])
      )
    )
  tables.delete('DSIG')
  return assembleSfnt(flavor, [...tables])
}

export async function fontFingerprint(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
