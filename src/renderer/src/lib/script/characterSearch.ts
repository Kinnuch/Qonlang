import type { Id, Language, Script } from '$lib/core/model'
import { canonicalG } from '$lib/ipa/equivalence'
import { glyphValues } from './glyphValues'

export interface ProjectCharacter {
  script: Script
  language: string
  char: string
  names: string[]
  readings: string[]
  categories: string[]
}

interface SearchRecord extends ProjectCharacter {
  symbol: string
  terms: string[]
  groups: string[]
}

function key(s: string): string {
  return canonicalG(s.normalize('NFC').toLowerCase())
}

/** 由面板按需建立。不同文字可用不同字体显示同一码位，同套文字中同字的所有读音只占一行。 */
export function projectCharacterIndex(
  languages: readonly Language[],
  current: Id | null,
  categoryLabel: (category: string) => string
): SearchRecord[] {
  const index: SearchRecord[] = []
  // 导入一整套字体时，数千个字形可能共用同一个分类。
  const labels = new Map<string, string>()
  function translated(category: string): string {
    if (!labels.has(category)) labels.set(category, key(categoryLabel(category)))
    return labels.get(category)!
  }
  const first = languages.find((l) => l.id === current)
  const ordered = first ? [first, ...languages.filter((l) => l !== first)] : languages
  for (const language of ordered) {
    for (const script of language.scripts) {
      const glyphs = new Map<string, ProjectCharacter>()
      for (const glyph of script.glyphs) {
        const char = glyph.char
        if (!char) continue
        let entry = glyphs.get(char)
        if (!entry) {
          entry = { script, language: language.name, char, names: [], readings: [], categories: [] }
          glyphs.set(char, entry)
        }
        const name = glyph.name?.trim()
        if (name && !entry.names.includes(name)) entry.names.push(name)
        if (glyph.value)
          for (const value of glyphValues(glyph)) {
            if (!entry.readings.includes(value)) entry.readings.push(value)
          }
        if (glyph.category && !entry.categories.includes(glyph.category))
          entry.categories.push(glyph.category)
      }
      const scriptName = key(script.name)
      for (const entry of glyphs.values()) {
        index.push({
          ...entry,
          symbol: entry.char.normalize('NFC'),
          terms: [...entry.readings, ...entry.names].map(key),
          groups: [scriptName, ...entry.categories.map(key), ...entry.categories.map(translated)]
        })
      }
    }
  }
  return index
}

/** 只归一化检索键。点击时始终插入字形表里原有的字符串，包括组合符号和私用区码位。 */
export function searchProjectCharacters(
  index: readonly SearchRecord[],
  query: string
): ProjectCharacter[] {
  const raw = query.trim().replace(/^◌(?=\p{M})/u, '')
  if (!raw) return []
  // 可以粘贴整串码位查找组合字。裸十六进制也可能是转写值或名称。
  const byCodeOnly = /^(?:u\+|0x)[0-9a-f]{4,6}(?:\s+(?:u\+|0x)[0-9a-f]{4,6})*$/i.test(raw)
  let characters: string | undefined
  if (byCodeOnly || /^[0-9a-f]{4,6}$/i.test(raw)) {
    const points = raw.split(/\s+/).map((s) => parseInt(s.replace(/^(?:u\+|0x)/i, ''), 16))
    if (points.every((n) => n <= 0x10ffff && (n < 0xd800 || n > 0xdfff)))
      characters = points.map((n) => String.fromCodePoint(n)).join('')
  }
  const symbol = raw.normalize('NFC')
  const q = key(raw)
  const ranks: ProjectCharacter[][] = [[], [], [], [], []]
  for (const entry of index) {
    if (entry.char === raw || entry.char === characters) ranks[0].push(entry)
    else if (byCodeOnly) continue
    else if (entry.symbol === symbol || entry.terms.includes(q)) ranks[1].push(entry)
    else if (entry.terms.some((t) => t.startsWith(q))) ranks[2].push(entry)
    else if (entry.terms.some((t) => t.includes(q)) || entry.symbol.includes(symbol))
      ranks[3].push(entry)
    else if (entry.groups.includes(q)) ranks[4].push(entry)
  }
  return ranks.flat()
}
