import type { Glyph, GlyphKerningPair, Project, Script } from '$lib/core/model'
import { scriptCacheStamp } from './render'

/** 只整理已经生成的自造文字；换行、连接控制符、原拼写与分词数据都不动。 */
export function scriptSpacing(project: Pick<Project, 'settings'>, output: string): string {
  return project.settings.scriptShowSpaces === false
    ? output.replace(/[\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, '')
    : output
}

// 字距按字号缩放，换行符不作为前、后一个字参与排版。
export const GLYPH_GAP_MIN = -1
export const GLYPH_GAP_MAX = 3
export const READING_HEIGHT_MIN = 0.5
export const READING_HEIGHT_MAX = 5

type ScriptSpacing = Pick<Script, 'letterSpacing' | 'kerningPairs' | 'kerningGroups'> & {
  glyphs?: Glyph[]
}

export function validGlyphGap(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= GLYPH_GAP_MIN &&
    value <= GLYPH_GAP_MAX
  )
}

export function projectReadingHeight(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= READING_HEIGHT_MIN &&
    value <= READING_HEIGHT_MAX
    ? value
    : undefined
}

const chr = (s: string): string => 'c:' + s.normalize('NFC')
const grp = (s: string): string => 'g:' + s
export const kerningRuleKey = (p: GlyphKerningPair): string =>
  JSON.stringify([!!p.leftGroup, p.left, !!p.rightGroup, p.right])
interface Index {
  stamp: number
  source: ScriptSpacing['kerningPairs']
  glyphs: ScriptSpacing['glyphs']
  groups: ScriptSpacing['kerningGroups']
  rules: Map<string, Map<string, number>>
  members: Map<string, NonNullable<Glyph['kerningGroups']>>
  aliases: Map<string, string>
}
const cache = new WeakMap<ScriptSpacing, Index>()
function indexFor(s: ScriptSpacing): Index {
  const old = cache.get(s),
    stamp = scriptCacheStamp()
  if (
    old &&
    old.stamp === stamp &&
    old.source === s.kerningPairs &&
    old.glyphs === s.glyphs &&
    old.groups === s.kerningGroups
  )
    return old
  const rules: Index['rules'] = new Map(),
    members: Index['members'] = new Map()
  const groups = new Set((s.kerningGroups ?? []).map((g) => g.id))
  let grouped = false
  for (const p of s.kerningPairs ?? []) {
    if (
      !p ||
      typeof p.left !== 'string' ||
      typeof p.right !== 'string' ||
      !p.left ||
      !p.right ||
      !validGlyphGap(p.adjustment)
    )
      continue
    if ((p.leftGroup && !groups.has(p.left)) || (p.rightGroup && !groups.has(p.right))) continue
    const l = p.leftGroup ? grp(p.left) : chr(p.left),
      r = p.rightGroup ? grp(p.right) : chr(p.right),
      row = rules.get(l) ?? new Map<string, number>()
    row.set(r, p.adjustment)
    rules.set(l, row)
    grouped ||= !!(p.leftGroup || p.rightGroup)
  }
  const aliases = new Map<string, string>()
  if (grouped || s.kerningPairs?.length)
    for (const g of s.glyphs ?? []) {
      if (!g.char) continue
      const main = g.char.normalize('NFC')
      if (grouped && g.kerningGroups && !members.has(main)) members.set(main, g.kerningGroups)
      for (const cp of g.fontSource?.codepoints ?? []) {
        if (!Number.isInteger(cp) || cp < 1 || cp > 0x10ffff) continue
        const alias = String.fromCodePoint(cp).normalize('NFC')
        if (alias !== main && !aliases.has(alias)) aliases.set(alias, main)
        if (grouped && g.kerningGroups && !members.has(alias)) members.set(alias, g.kerningGroups)
      }
    }
  const index = {
    stamp,
    source: s.kerningPairs,
    glyphs: s.glyphs,
    groups: s.kerningGroups,
    rules,
    members,
    aliases
  }
  cache.set(s, index)
  return index
}
export function hasScriptClusterSpacing(s: ScriptSpacing): boolean {
  return (
    (validGlyphGap(s.letterSpacing) && s.letterSpacing !== 0) ||
    (!!s.kerningPairs?.length && indexFor(s).rules.size > 0)
  )
}
export function scriptClusterGap(s: ScriptSpacing, left: string, right: string): number {
  if (!left || !right || /[\r\n\u2028\u2029]/u.test(left + right)) return 0
  const tracking = validGlyphGap(s.letterSpacing) ? s.letterSpacing : 0
  if (!s.kerningPairs?.length) return tracking
  const { rules, members, aliases } = indexFor(s),
    a = left.normalize('NFC'),
    b = right.normalize('NFC')
  const exact = rules.get(chr(a)),
    ga = members.get(a)?.first,
    gb = members.get(b)?.second,
    group = ga ? rules.get(grp(ga)) : undefined
  // 同一字体字形的别名可带入其字距；手工指定的确切字符对仍最优先。
  const aliasA = aliases.get(a),
    aliasB = aliases.get(b),
    aliasRow = aliasA ? rules.get(chr(aliasA)) : undefined
  return (
    tracking +
    (exact?.get(chr(b)) ??
      (aliasB ? exact?.get(chr(aliasB)) : undefined) ??
      aliasRow?.get(chr(b)) ??
      (aliasB ? aliasRow?.get(chr(aliasB)) : undefined) ??
      (gb ? (exact?.get(grp(gb)) ?? aliasRow?.get(grp(gb))) : undefined) ??
      group?.get(chr(b)) ??
      (aliasB ? group?.get(chr(aliasB)) : undefined) ??
      (gb ? group?.get(grp(gb)) : undefined) ??
      0)
  )
}
export function setGlyphKerningGroup(
  s: ScriptSpacing,
  glyph: Glyph,
  side: 'both' | 'first' | 'second',
  id: string
): void {
  if (id && !s.kerningGroups?.some((g) => g.id === id)) return
  const next = { ...glyph.kerningGroups }
  if (side !== 'second') {
    if (id) next.first = id
    else delete next.first
  }
  if (side !== 'first') {
    if (id) next.second = id
    else delete next.second
  }
  if (next.first || next.second) glyph.kerningGroups = next
  else delete glyph.kerningGroups
  cache.delete(s)
}
export function addKerningGroup(s: ScriptSpacing, name: string): string | undefined {
  name = name.trim()
  if (!name) return
  const old = s.kerningGroups?.find((g) => g.name === name)
  if (old) return old.id
  const id = crypto.randomUUID()
  s.kerningGroups = [...(s.kerningGroups ?? []), { id, name }]
  return id
}
export function writeKerningRule(s: ScriptSpacing, rule: GlyphKerningPair, remove = false): void {
  const p = {
    ...rule,
    left: rule.leftGroup ? rule.left : rule.left.trim().normalize('NFC'),
    right: rule.rightGroup ? rule.right : rule.right.trim().normalize('NFC')
  }
  delete p.importedFrom
  if (!p.left || !p.right || !validGlyphGap(p.adjustment)) return
  const rows = s.kerningPairs ?? [],
    key = kerningRuleKey(p),
    i = rows.findIndex((r) => kerningRuleKey(r) === key)
  const next = rows.filter((r) => kerningRuleKey(r) !== key)
  if (!remove) next.splice(i < 0 ? next.length : i, 0, p)
  if (next.length) s.kerningPairs = next
  else delete s.kerningPairs
}
/** 保留旧字符对接口的零值删除语义。新版编辑器可直接写零，覆盖群组值。 */
export function setScriptKerning(
  s: ScriptSpacing,
  left: string,
  right: string,
  adjustment: number
): void {
  if (/\s/u.test(left.trim() + right.trim())) return
  writeKerningRule(s, { left, right, adjustment }, adjustment === 0)
}
