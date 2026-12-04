import type { Id, Language, Orthography } from './model'
import { hasOrthographyRules, orthographyRunner, orthoProgram, spellToIpa } from './pronounce'
import { matchCase } from '$lib/engine/gloss/rewrite'
import { prepareLiteralMapping, spellingVariants } from './phonemeSpelling'

export function primaryOrthography(language: Language): Orthography | undefined {
  return language.orthographies.find((item) => item.isPrimary) ?? language.orthographies[0]
}

/** 原文正字法 → 共同音系 → 目标正字法。旧工程没有规则表时仍使用音位登记的写法。 */
export function spellingConverter(
  language: Language | undefined,
  sourceId?: Id,
  reverse = false,
  hasExact?: (word: string) => boolean
): (word: string) => string {
  if (!language || !sourceId || language.orthographies.length < 2) return (word) => word
  const primary = primaryOrthography(language)
  const selected = language.orthographies.find((item) => item.id === sourceId)
  if (!primary || !selected || primary === selected) return (word) => word
  const from = reverse ? primary : selected
  const to = reverse ? selected : primary
  const automaticStress =
    !!orthoProgram(language, from)?.hasStress || !!orthoProgram(language, to, 'fromIpa')?.hasStress
  const toIpa = hasOrthographyRules(from)
    ? orthographyRunner(language, from, 'toIpa', { trace: false })
    : null
  const fromIpa = hasOrthographyRules(to, 'fromIpa')
    ? orthographyRunner(language, to, 'fromIpa', { trace: false })
    : null
  const spell = fromIpa
    ? null
    : prepareLiteralMapping(
        language.phonemes.flatMap((phoneme) => {
          const [written] = spellingVariants(phoneme.graphemes[to.id] ?? '')
          return written && phoneme.symbol ? [{ from: phoneme.symbol, to: written }] : []
        })
      )
  return (word) => {
    const ipa = toIpa ? toIpa(word).output : spellToIpa(language, from, word)
    const result = fromIpa ? fromIpa(ipa).output : spell!(ipa)
    const written =
      from.caseInsensitive !== false && to.caseInsensitive !== false
        ? matchCase(word, result)
        : result
    // 分词时保留真实登记的带重音写法。只去掉规则自动加入、原文未写的韵律记号。
    return hasExact &&
      automaticStress &&
      /[ˈˌ]/u.test(written) &&
      !/[ˈˌ]/u.test(word) &&
      !hasExact(written)
      ? written.replace(/[ˈˌ]/gu, '')
      : written
  }
}
