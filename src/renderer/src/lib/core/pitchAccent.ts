import type { Language, Lexeme, PitchAccent, PitchPattern, Project } from './model'
import { analyzeWord, syllableText } from '$lib/engine/phon'
import { canonicalG } from '$lib/ipa/equivalence'
import { pronunciationOf, spellToIpa } from './pronounce'

export interface PitchContour {
  units: string[]
  levels: ('H' | 'L')[]
  after: 'H' | 'L'
  /** 下降发生在第几个单位之后，包含词后的落点。 */
  falls: number[]
  pattern: PitchPattern
}

function vowelMoras(unit: string): string[] {
  const length = /ː\p{M}*$/u.exec(unit)
  const bare = length ? unit.slice(0, length.index) : unit
  // 明确复合元音中的基础字母各算一拍；组合附标仍附着原字母，自定义非IPA单位不猜拆法。
  const chars = Array.from(bare),
    pieces: string[] = []
  for (const c of chars) {
    if (/[\p{M}\p{Lm}]/u.test(c) && pieces.length) pieces[pieces.length - 1] += c
    else pieces.push(c)
  }
  const vowels = /^[aeiouyɑɒæɛɜɞɐəɘɤɨɪɯɵœøɔʉʊʌʏɶɚɝ]/u
  const beats = pieces.length > 1 && pieces.every((s) => vowels.test(s)) ? pieces : [bare || unit]
  return length && bare ? [...beats, length[0]] : beats
}

/** 按单位文字预留列宽；长单位使用横向滚动，既不截断也不把标签挤在固定列里。 */
export function pitchLayout(
  units: readonly string[],
  following: string,
  compact = false
): { xs: number[]; width: number } {
  let at = 10
  const xs = [...units, following].map((label) => {
    const letters = Array.from(label).filter((c) => !/[\p{M}\u200d\u200c]/u.test(c)).length
    const width = Math.max(compact ? 30 : 42, letters * 12 + 18)
    const center = at + width / 2
    at += width
    return center
  })
  return { xs, width: at + 10 }
}

export function pitchUnits(
  lang: Language,
  ipa: string,
  unit: PitchPattern['unit'],
  project?: Project
): string[] {
  // 音高轮廓需要实际核；仅为此计算启用分节，不改用户的显示开关或工程数据。
  const work = lang.syllable.enabled
    ? lang
    : { ...lang, syllable: { ...lang.syllable, enabled: true } }
  const syllables = analyzeWord(work, ipa, project).syllables.filter((s) => s.nucleus.length)
  if (unit === 'syllable') return syllables.map(syllableText)
  const allowed = lang.prosody.moraicCodas && new Set(lang.prosody.moraicCodas.map(canonicalG))
  return syllables.flatMap((s) => {
    const beats = s.nucleus.flatMap(vowelMoras)
    if (!beats.length) return []
    beats[0] = s.onset.join('') + beats[0]
    for (const coda of s.coda) {
      if (!allowed || allowed.has(canonicalG(coda))) beats.push(coda)
      else beats[beats.length - 1] += coda
    }
    return beats
  })
}

export function pitchContour(
  lang: Language,
  ipa: string,
  choice?: PitchAccent | null,
  project?: Project
): PitchContour | null {
  if (lang.prosody.type !== 'pitch') return null
  const id = choice?.patternId ?? lang.prosody.defaultPitchPatternId
  const pattern = lang.prosody.pitchPatterns?.find((p) => p.id === id)
  if (!pattern) return null
  const units = pitchUnits(lang, ipa, pattern.unit, project),
    n = units.length
  if (!n) return null
  const fall = Math.max(1, Math.min(n, Math.trunc(choice?.fallAt ?? pattern.fallAt ?? 2)))
  let levels: ('H' | 'L')[], after: 'H' | 'L'
  if (pattern.kind === 'custom') {
    const raw =
      pattern.contours === undefined
        ? (pattern.levels?.filter((v) => v === 'H' || v === 'L') ?? [])
        : pattern.contours.map((row) => (row[0] === 5 ? ('H' as const) : ('L' as const)))
    if (!raw.length) return null
    levels = units.map((_, i) => raw[Math.min(i, raw.length - 1)])
    after = pattern.after ?? levels[n - 1]
  } else {
    levels = units.map((_, i) =>
      pattern.kind === 'head'
        ? i === 0
          ? 'H'
          : 'L'
        : pattern.kind === 'medial'
          ? fall === 1
            ? i === 0
              ? 'H'
              : 'L'
            : i === 0 || i >= fall
              ? 'L'
              : 'H'
          : n === 1 && pattern.kind === 'final'
            ? 'H'
            : i === 0
              ? 'L'
              : 'H'
    )
    after = pattern.kind === 'flat' ? 'H' : 'L'
  }
  const all = [...levels, after],
    falls = levels.flatMap((v, i) => (v === 'H' && all[i + 1] === 'L' ? [i + 1] : []))
  return { units, levels, after, falls, pattern }
}

export function lexemePitch(
  lang: Language,
  lexeme: Lexeme,
  ipa: string,
  project?: Project
): PitchContour | null {
  return pitchContour(lang, ipa, lexeme.pitchAccent, project)
}

export function lexemePitchIpa(lang: Language, lexeme: Lexeme, project?: Project): string {
  const ortho = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
  return ortho
    ? (pronunciationOf(lang, ortho, lexeme, project)?.ipa ?? spellToIpa(lang, ortho, lexeme.lemma))
    : lexeme.lemma
}
