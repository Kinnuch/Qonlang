import type { Language, Lexeme, Tone } from './model'
import type { TonePhoneme, ToneSystem } from './toneModel'
import { pitchUnits } from './pitchAccent'
import { spellingUnits, classSyllableTemplate } from '$lib/engine/phon'
import { canonicalG } from '$lib/ipa/equivalence'

interface Marker {
  text: string
  id?: string
  levels: number[]
  numeric: boolean
}
interface Mark {
  offset: number
  marker: Marker
}
interface Scanned {
  clean: string
  marks: Mark[]
}
const structural = /[\sˈˌ.·‧\-‿=|‖]/u
const keyOf = (text: string): string =>
  canonicalG(text.normalize('NFD')).replace(/[\sˈˌ.·‧\-‿=|‖]/gu, '')
const nameOf = (text: string): string => text.normalize('NFC').trim().toLowerCase()

function contour(tone: Tone, target?: TonePhoneme): number[] {
  const digits = [...(tone.digits ?? '')].filter((c) => /[1-5]/.test(c)).map(Number)
  if (digits.length) return digits
  const letters = [...(tone.letter ?? '')]
    .filter((c) => '˩˨˧˦˥'.includes(c))
    .map((c) => '˩˨˧˦˥'.indexOf(c) + 1)
  return letters.length ? letters : (target?.levels.filter((n): n is number => n !== null) ?? [])
}

function markersFor(lang: Language, system: ToneSystem): Marker[] {
  const names = new Map<string, TonePhoneme[]>()
  for (const tone of system.phonemes) {
    const name = nameOf(tone.name),
      pool = names.get(name)
    if (pool) pool.push(tone)
    else names.set(name, [tone])
  }
  const ordinary = new Set(
    [
      ...lang.phonemes.flatMap((p) => [p.symbol, ...Object.values(p.graphemes)]),
      ...lang.alphabet
    ].flatMap((text) =>
      [...text.normalize('NFD').toLowerCase()].filter((c) => /[\p{Lu}\p{Ll}\p{Lt}\p{Lo}]/u.test(c))
    )
  )
  const byText = new Map<string, Marker>()
  for (const tone of lang.prosody.tones) {
    const sameId = system.phonemes.find((p) => p.id === tone.id)
    const named = names.get(nameOf(tone.name ?? '')) ?? []
    const target = sameId ?? ((tone.name ?? '').trim() && named.length === 1 ? named[0] : undefined)
    for (const [raw, numeric] of [
      [tone.digits ?? '', true],
      [tone.letter ?? '', false]
    ] as const) {
      const text = raw.normalize('NFD')
      if (!text || /\s/u.test(text)) continue
      // á这类带附标普通字母不能整颗当成调符剥掉；独立附标、Chao调符与未用作字母的自定义符号仍可识别。
      if (
        !numeric &&
        [...text.toLowerCase()].some(
          (c) => /[\p{Lu}\p{Ll}\p{Lt}\p{Lo}]/u.test(c) && ordinary.has(c)
        )
      )
        continue
      const marker: Marker = { text, id: target?.id, levels: contour(tone, target), numeric }
      const previous = byText.get(text)
      if (!previous) byText.set(text, marker)
      else if (previous.id !== marker.id) byText.set(text, { ...previous, id: undefined })
    }
  }
  return [...byText.values()].sort((a, b) => b.text.length - a.text.length)
}

function scan(text: string, markers: readonly Marker[]): Scanned {
  const source = text.normalize('NFD'),
    marks: Mark[] = []
  let clean = '',
    offset = 0
  for (let at = 0; at < source.length;) {
    const marker = markers.find(
      (m) =>
        source.startsWith(m.text, at) &&
        (!m.numeric ||
          (!/\p{N}/u.test(source[at - 1] ?? '') &&
            !/\p{N}/u.test(source[at + m.text.length] ?? '')))
    )
    if (marker) {
      marks.push({ offset, marker })
      at += marker.text.length
      continue
    }
    const c = String.fromCodePoint(source.codePointAt(at)!)
    clean += c
    if (!structural.test(c)) offset += c.length
    at += c.length
  }
  return { clean, marks }
}

function ranges(labels: readonly string[]): { start: number; end: number }[] {
  let offset = 0
  return labels.map((label) => {
    const start = offset
    offset += keyOf(label).length
    return { start, end: offset }
  })
}
const atOffset = (offset: number, spans: readonly { start: number; end: number }[]): number =>
  offset === 0
    ? spans.length
      ? 0
      : -1
    : spans.findIndex((span) => span.start < offset && offset <= span.end)

/**
 * 只读提取书写中的声调。IPA有明确标记时不再从词头补猜；没有时才尝试正写音节位置，
 * 或每个单位恰好一个标记的全覆盖回退。部分标记不能靠压缩数组挪到前面，未标中间单位保持undefined。
 * 拍模式：具体拍上的标记只作用于该拍；音节末平调可覆盖整音节。曲折调只有在各拍与单层声调素
 * 可一一确认时才拆开，否则只放在标记所在拍，绝不把完整HL轮廓重复到每一拍。
 */
export function writtenWordTones(
  lang: Language,
  ipa: string,
  word: Lexeme | undefined,
  system: ToneSystem,
  units: readonly string[]
): (string | undefined)[] {
  const result: (string | undefined)[] = Array.from({ length: units.length }, () => undefined)
  if (!units.length || !lang.prosody.tones.length || !system.phonemes.length) return result
  const markers = markersFor(lang, system)
  if (!markers.length) return result
  const ipaScan = scan(ipa, markers),
    unitText = units.map((unit) => keyOf(scan(unit, markers).clean)),
    unitRanges = ranges(unitText)
  const syllables = pitchUnits(lang, ipaScan.clean.normalize('NFC'), 'syllable'),
    syllableRanges = ranges(syllables)
  const unitKey = unitText.join(''),
    syllableKey = syllables.map(keyOf).join('')
  const groups =
    syllableKey === unitKey
      ? syllableRanges.map((syllable) =>
          unitRanges.flatMap((unit, i) =>
            unit.end > unit.start && unit.start >= syllable.start && unit.end <= syllable.end
              ? [i]
              : []
          )
        )
      : system.unit === 'syllable'
        ? units.map((_, i) => [i])
        : []
  const rank = Array(units.length).fill(-1),
    conflicts = new Set<number>()
  const put = (at: number, id: string | undefined, priority: number): void => {
    if (at < 0 || at >= result.length || priority < rank[at]) return
    if (priority > rank[at]) {
      result[at] = id
      rank[at] = priority
      conflicts.delete(at)
      if (!id) conflicts.add(at)
      return
    }
    if (conflicts.has(at) || result[at] !== id) {
      result[at] = undefined
      conflicts.add(at)
    }
  }
  const singleLevel = (level: number): string | undefined => {
    const exact = system.phonemes.filter(
      (tone) => tone.levels.length === 1 && tone.levels[0] === level
    )
    if (exact.length === 1) return exact[0].id
    if (exact.length > 1) return undefined
    const flat = system.phonemes.filter(
      (tone) => tone.levels.length && tone.levels.every((n) => n === level)
    )
    return flat.length === 1 ? flat[0].id : undefined
  }
  const assign = (
    marker: Marker,
    group: readonly number[],
    marked: number,
    whole: boolean
  ): void => {
    if (!group.length || marked < 0) return
    if (!whole || group.length === 1 || system.unit === 'syllable') {
      put(marked, marker.id, 2)
      return
    }
    const levels = marker.levels
    if (levels.length && levels.every((n) => n === levels[0])) {
      for (const at of group) put(at, marker.id, 1)
      return
    }
    if (marker.id && levels.length === group.length) {
      const tones = levels.map(singleLevel)
      if (tones.every(Boolean)) {
        tones.forEach((id, i) => put(group[i], id, 1))
        return
      }
    }
    put(marked, marker.id, 1)
  }
  const direct = (source: Scanned): boolean => {
    if (keyOf(source.clean) !== unitKey) return false
    for (const mark of source.marks) {
      const marked = atOffset(mark.offset, unitRanges),
        si = groups.findIndex((group) => group.includes(marked)),
        group = groups[si] ?? [marked]
      const last = group.at(-1)
      assign(mark.marker, group, marked, last !== undefined && mark.offset >= unitRanges[last].end)
    }
    return true
  }
  if (ipaScan.marks.length) {
    direct(ipaScan)
    return result
  }
  if (!word || word.languageId !== lang.id) return result
  const written = scan(word.lemma, markers)
  if (!written.marks.length || direct(written)) return result
  const spelling = spellingUnits(lang),
    vowelUnits = spelling.units.filter(spelling.isVowel)
  const work: Language = {
    ...lang,
    classes: classSyllableTemplate(lang) ? lang.classes : [],
    digraphs: [],
    phonemes: spelling.units.map((symbol, i) => ({
      id: `written-tone-${i}`,
      symbol,
      notes: '',
      graphemes: {},
      features: { type: spelling.isVowel(symbol) ? 'vowel' : 'consonant' }
    })),
    phonotactics: { ...lang.phonotactics, nuclei: vowelUnits }
  }
  const writtenSyllables = pitchUnits(work, written.clean.normalize('NFC'), 'syllable'),
    sourceRanges = ranges(writtenSyllables)
  if (
    writtenSyllables.length === groups.length &&
    writtenSyllables.map(keyOf).join('') === keyOf(written.clean) &&
    groups.every((group) => group.length)
  ) {
    for (const mark of written.marks) {
      const group = groups[atOffset(mark.offset, sourceRanges)]
      if (group?.length) assign(mark.marker, group, group.at(-1)!, true)
    }
    return result
  }
  // 只有每个单位恰好一个、且每个标记前都有实写内容时，标记数本身才足以确定一一对应。
  if (
    written.marks.length === groups.length &&
    groups.every((group) => group.length) &&
    written.marks.every((mark, i) => mark.offset > (i ? written.marks[i - 1].offset : 0)) &&
    written.marks.at(-1)!.offset === keyOf(written.clean).length
  )
    written.marks.forEach((mark, i) => assign(mark.marker, groups[i], groups[i].at(-1)!, true))
  return result
}
