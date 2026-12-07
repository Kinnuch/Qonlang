/**
 * 音节拼合：把转写按「辅音+元音 / 元音+辅音」的字形读音排成一串，
 * 供 CV/VC 音节文字（假名式、线形文字式）使用。
 *
 * 可拼的读音直接从字形表里推出来：读音切成两个音段、一辅一元的就是拼合用的格子，
 * 更长的读音（整词、词根块）优先整块取用。软件不预设任何一门语言的字母。
 */
import type { Glyph, Language, Script } from '$lib/core/model'
import {
  classSyllableTemplate,
  nucleusSet,
  parseTemplate,
  segment,
  syllableSpans,
  type SyllableOptions
} from '$lib/engine/phon'
import { canonicalG, gEquivalent } from '$lib/ipa/equivalence'
import { glyphValues } from './glyphValues'

export interface PackTables {
  /** 切分用的单位表 */
  inventory: string[]
  /** 元音单位 */
  nuclei: Set<string>
  /** 读音 → 是否存在（含长读音） */
  all: Set<string>
  /** 辅音+元音 的读音 */
  cv: Set<string>
  /** 元音+辅音 的读音 */
  vc: Set<string>
  /** 写法 → 字形字母 */
  letterMap: Map<string, string>
  /** 需要标出来的字母（按原写法） */
  marked: Set<string>
  /** 元音 → 书写份数（半长 2、全长 3） */
  lengths: Map<string, number>
  /** 长元音 → 基础元音 */
  base: Map<string, string>
  killer: string
  dummy: string
  leftToRight: boolean
  clusters: Map<string, { reading: string; vowel: string }[]>
  borrowSyllableVowel: boolean
  precluster: Map<string, string>
  noninitial: Map<string, string>
  syllables: SyllableOptions
}

/** 「a=b」「a b c = 2」这类设置行 */
function parseLines(text: string): [string[], string][] {
  const out: [string[], string][] = []
  for (const line of (text ?? '').split('\n')) {
    const t = line.split(';')[0].trim()
    if (!t) continue
    const i = t.indexOf('=')
    if (i < 0) continue
    const left = t
      .slice(0, i)
      .split(/[\s,，]+/)
      .filter(Boolean)
    const right = t.slice(i + 1).trim()
    if (left.length && right) out.push([left, right])
  }
  return out
}

const words = (t: string): string[] => (t ?? '').split(/[\s,，]+/).filter(Boolean)

function mapping(text: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const [keys, value] of parseLines(text))
    for (const name of keys) if (!map.has(canonicalG(name))) map.set(canonicalG(name), value)
  return map
}

export function packTables(lang: Language, script: Script): PackTables {
  const p = script.packing
  const nuclei = new Set(
    [...(p?.vowels?.trim() ? words(p.vowels) : nucleusSet(lang))].map(canonicalG)
  )
  const inventory = p?.letters?.trim() ? words(p.letters) : lang.phonemes.map((x) => x.symbol)
  const all = new Set<string>()
  const cv = new Set<string>()
  const vc = new Set<string>()
  const add = (g: Glyph): void => {
    for (const raw of glyphValues(g)) {
      const v = canonicalG(raw.trim().toLowerCase())
      if (!v) continue
      all.add(v)
      const segs = segment(v, inventory)
      if (segs.length !== 2) continue
      const [a, b] = segs
      if (!nuclei.has(a) && nuclei.has(b)) cv.add(v)
      else if (nuclei.has(a) && !nuclei.has(b)) vc.add(v)
    }
  }
  for (const g of script.glyphs) add(g)

  const letterMap = mapping(p?.letterMap ?? '')
  const clusters: PackTables['clusters'] = new Map()
  for (const raw of words(p?.clusterReadings ?? '')) {
    const reading = canonicalG(raw.toLowerCase())
    if (!all.has(reading)) continue
    const parts = segment(reading, inventory).map(canonicalG)
    if (parts.length !== 3 || nuclei.has(parts[0]) || !nuclei.has(parts[1]) || nuclei.has(parts[2]))
      continue
    const key = parts[0] + '\0' + parts[2]
    const rows = clusters.get(key) ?? []
    rows.push({ reading, vowel: parts[1] })
    clusters.set(key, rows)
  }
  const template = lang.syllable?.strategy === 'template'
  const customTemplate = template ? classSyllableTemplate(lang) : undefined
  const lists = lang.phonotactics.spelling ?? lang.phonotactics
  const syllables: SyllableOptions = {
    nuclei,
    onsets: !template || lang.syllable.useOnsetWhitelist ? new Set(lists.onsets) : undefined,
    codas: template && lang.syllable.useCodaWhitelist ? new Set(lists.codas) : undefined,
    ...(template && {
      ...parseTemplate(lang.syllable.template, customTemplate),
      respectOnsetLimits: true,
      classTemplate: customTemplate,
      clusterSplits: lang.syllable.clusterSplits
    })
  }
  const marked = new Set(words(p?.marked ?? '').map(canonicalG))
  const lengths = new Map<string, number>()
  const base = new Map<string, string>()
  for (const [left, right] of parseLines(p?.lengths ?? '')) {
    const n = Number(right.replace(/[^\d]/g, '')) || 1
    for (const l of left) if (!lengths.has(canonicalG(l))) lengths.set(canonicalG(l), n)
  }
  for (const [left, right] of parseLines(p?.baseVowels ?? ''))
    for (const l of left) if (!base.has(canonicalG(l))) base.set(canonicalG(l), right)
  return {
    inventory,
    nuclei,
    all,
    cv,
    vc,
    letterMap,
    marked,
    lengths,
    base,
    killer: p?.killer?.trim() || '',
    dummy: p?.dummyVowel?.trim() || 'a',
    leftToRight: !!p?.leftToRight,
    clusters,
    borrowSyllableVowel: !!p?.borrowSyllableVowel,
    precluster: mapping(p?.preclusterVowels ?? ''),
    noninitial: mapping(p?.noninitialLetterMap ?? ''),
    syllables
  }
}

interface Seg {
  start: number
  end: number
  /** 字形字母（浊音已换成对应的清音） */
  c: string
  /** 原样，匹配长读音时用 */
  raw: string
  vowel: boolean
  /** 元音写几份 */
  len: number
  /** 清音，要靠重复或消音符标出 */
  marked: boolean
}

function toSegs(word: string, t: PackTables): Seg[] {
  const { nuclei, inventory } = t
  let offset = 0
  const segs: Seg[] = []
  for (const raw of segment(word.normalize('NFC').toLowerCase(), inventory)) {
    const start = offset
    offset += raw.length
    const key = canonicalG(raw)
    const b = t.base.get(key) ?? raw
    const isV = nuclei.has(key) || nuclei.has(canonicalG(b))
    if (!isV && !inventory.some((v) => gEquivalent(v, raw))) continue
    const noninitial = segs.length ? t.noninitial.get(key) : undefined
    segs.push({
      start,
      end: offset,
      c: noninitial ?? t.letterMap.get(key) ?? b,
      raw,
      vowel: isV,
      len: t.lengths.get(key) ?? 1,
      marked: !isV && t.marked.has(key)
    })
  }
  return segs
}

/**
 * 把一个词排成读音序列。`isHead` 表示这是中点前的词头，
 * 按不少文字的惯例，词头里的消音符与长元音标记可以省。
 */
export function packWord(
  lang: Language,
  script: Script,
  word: string,
  isHead = false,
  t: PackTables = packTables(lang, script),
  onReading?: (reading: string, start: number, end: number) => void
): string[] {
  // 括号、引号这类不在单位表里的符号原样保留：e·(ñ)galan 里的括号不是音
  const segs = toSegs(word, t)
  const out: string[] = []
  const emit = (reading: string, first: Seg, last = first): void => {
    out.push(reading)
    onReading?.(reading, first.start, last.end)
  }
  let carried: Seg | null = null
  let written = false
  const carry = (v: Seg, already: boolean): void => {
    carried = v
    written = already
    const n = isHead && out.length === 0 && v.len === 2 ? 1 : v.len
    for (let k = 1; k < n; k++) emit(v.c, v)
  }
  const flush = (): void => {
    if (carried && !written) emit(carried.c, carried)
    carried = null
    written = false
  }
  const needSyllables = t.clusters.size || t.borrowSyllableVowel || t.precluster.size
  const spans = needSyllables
    ? syllableSpans(
        segs.map((s) => canonicalG(s.raw)),
        (raw) => t.nuclei.has(raw) || t.nuclei.has(canonicalG(t.base.get(raw) ?? raw)),
        t.syllables
      )
    : []
  let spanIndex = 0
  let borrowThrough = -1
  let i = 0
  while (i < segs.length) {
    while (spanIndex < spans.length && i >= spans[spanIndex].end) spanIndex++
    const sp = spans[spanIndex]
    const s = segs[i],
      next = segs[i + 1]
    const hasNucleus = sp && sp.nucleusStart < sp.nucleusEnd
    // 只认当前显式分段的起首和结尾。元音间按最大起首推算的辅音串不授权合写。
    const edgeEnd = hasNucleus
      ? i < sp.nucleusStart && sp.start === 0
        ? sp.nucleusStart
        : i >= sp.nucleusEnd && sp.end === segs.length
          ? sp.end
          : i
      : i
    const pair = i + 1 < edgeEnd && !s.vowel && !next.vowel
    const nucleus = hasNucleus
      ? segs[i < sp.nucleusStart ? sp.nucleusStart : sp.nucleusEnd - 1].c
      : ''
    const choices =
      pair && t.killer ? t.clusters.get(canonicalG(s.raw) + '\0' + canonicalG(next.raw)) : undefined
    const vcOk = carried ? t.vc.has(canonicalG((carried as Seg).c + s.c)) : false
    const literalVC = carried && t.vc.has(canonicalG((carried as Seg).raw + s.raw))
    const pendingLiteral = t.leftToRight && !written && !!literalVC && vcOk
    const pendingVC = t.leftToRight && !written && vcOk && (pendingLiteral || !choices?.length)
    const alternate =
      hasNucleus && s.vowel && i + 2 < sp.end && !next.vowel && !segs[i + 2].vowel
        ? t.precluster.get(canonicalG(s.raw))
        : undefined
    // 长读音（整词或词根块）优先，按原拼写从长到短试
    let matched = ''
    let matchLen = 0
    for (let n = Math.min(8, segs.length - i); !pendingVC && n >= 2; n--) {
      const chunk = segs
        .slice(i, i + n)
        .map((x) => x.raw)
        .join('')
      const exact = canonicalG(chunk)
      if (t.all.has(exact) && !t.cv.has(exact) && !t.vc.has(exact)) {
        matched = chunk
        matchLen = n
        break
      }
      if (alternate && !t.all.has(exact)) {
        const reading = alternate + chunk.slice(s.raw.length)
        if (t.all.has(canonicalG(reading))) {
          matched = reading
          matchLen = n
          break
        }
      }
    }
    if (matched) {
      flush()
      emit(matched, segs[i], segs[i + matchLen - 1])
      i += matchLen
      continue
    }
    if (choices?.length && !pendingLiteral) {
      flush()
      const choice = choices.find((c) => c.vowel === canonicalG(nucleus)) ?? choices[0]
      emit(choice.reading, s, next)
      emit(t.killer, s, next)
      i += 2
      continue
    }
    if (s.vowel) {
      flush()
      carry(s, false)
      i += 1
      continue
    }
    if (carried && vcOk && !(written && next?.vowel && !s.marked)) {
      // 原拼写能从尚未落笔的元音写成 VC，优先写这一格；余下的复辅音尾仍可借本节元音。
      if (pendingLiteral && pair && t.borrowSyllableVowel) borrowThrough = edgeEnd - 1
      // 手上有元音：拼 VC，元音因此写第二次
      emit((carried as Seg).c + s.c, carried, s)
      carried = null
      written = false
      if (s.marked) {
        // 清音要跨两格出现；后面还有元音就顺势写 CV
        if (next?.vowel) {
          emit(s.c + next.c, s, next)
          carry(next, true)
          i += 2
          continue
        }
        if ((!next || gEquivalent(next.c, s.c)) && t.killer) emit(t.killer, s)
      }
      i += 1
      continue
    }
    flush()
    const lastKiller = out[out.length - 1] === t.killer
    if (s.marked && !lastKiller && t.killer && !(out.length === 0 && isHead)) emit(t.killer, s)
    if (next?.vowel) {
      emit(s.c + next.c, s, next)
      carry(next, true)
      i += 2
    } else if (t.killer) {
      // 两个尚未写出的同节首／尾辅音才共用借音。VC 已写了第一个辅音时，余下的仍按单辅音处理。
      if (pair && t.borrowSyllableVowel) borrowThrough = edgeEnd - 1
      const nextToNucleus = sp && i === sp.nucleusEnd && t.noninitial.has(canonicalG(s.raw))
      const syllableReading = s.c + nucleus
      const canBorrow = t.borrowSyllableVowel && (i <= borrowThrough || nextToNucleus)
      emit(
        canBorrow && nucleus && t.cv.has(canonicalG(syllableReading))
          ? syllableReading
          : s.c + t.dummy,
        s
      )
      emit(t.killer, s)
      i += 1
    } else {
      // 没设消音符：不借元音，直接写辅音本身，免得凭空多出一个元音
      emit(s.c, s)
      i += 1
    }
  }
  flush()
  return out
}

export const PACK_ORDER = 'a8KEBrQpbq88Nj'
