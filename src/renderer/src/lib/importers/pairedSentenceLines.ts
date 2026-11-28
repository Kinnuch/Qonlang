import { stripTextBom } from '$lib/core/textLines'

/** 原文和译文都保留物理空行的位置；文件结尾的一个换行不另算新行。 */
export function positionalTextLines(text: string): string[] {
  const clean = stripTextBom(text)
  if (!clean) return []
  // eslint-disable-next-line no-control-regex
  const lines = clean.split(/\r\n|[\r\n\u000B\u000C\u0085\u2028\u2029]/)
  if (lines.at(-1) === '') lines.pop()
  return lines.map((line) => line.trim())
}

const unsafeLanguageKeys = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])
export function validTranslationLanguage(
  value: string,
  configured: readonly string[] = []
): boolean {
  const key = value.trim()
  if (
    !key ||
    key.length > 128 ||
    unsafeLanguageKeys.has(key) ||
    Array.from(key).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    )
  )
    return false
  return (
    configured.includes(key) ||
    /^(?:[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*|x(?:-[A-Za-z0-9]{1,8})+)$/i.test(key)
  )
}

export interface PairedSentenceLine {
  line: number
  text: string
  translation: string
}
export interface PairedSentenceImport {
  rows: PairedSentenceLine[]
  sourceLines: number
  translationLines: number
  emptyTranslations: number
  orphanTranslations: number
  validLanguage: boolean
  records: Record<string, string>[]
}

export function pairSentenceLines(
  original: string,
  translated: string,
  language: string,
  configured: readonly string[] = []
): PairedSentenceImport {
  const source = positionalTextLines(original),
    target = positionalTextLines(translated)
  const rows: PairedSentenceLine[] = Array.from(
    { length: Math.max(source.length, target.length) },
    (_, index) => ({
      line: index + 1,
      text: source[index] ?? '',
      translation: target[index] ?? ''
    })
  )
  const validLanguage = validTranslationLanguage(language, configured)
  return {
    rows,
    sourceLines: source.length,
    translationLines: target.length,
    emptyTranslations: rows.filter((row) => row.text && !row.translation).length,
    orphanTranslations: rows.filter((row) => !row.text && row.translation).length,
    validLanguage,
    records: rows.map((row): Record<string, string> => ({
      text: row.text,
      ...(validLanguage && row.translation ? { ['tr:' + language.trim()]: row.translation } : {})
    }))
  }
}

/** 在配对表中修正某行，同时更新上方完整文本，空行不挤到前后条目。 */
export function replacePositionalLine(text: string, index: number, value: string): string {
  const lines = positionalTextLines(text)
  while (lines.length <= index) lines.push('')
  lines[index] = value
  return lines.join('\n') + (lines.at(-1) === '' ? '\n' : '')
}
