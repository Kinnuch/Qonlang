import { toCsv } from '$lib/core/csv'
import type { Project, Sentence } from '$lib/core/model'
import {
  sentenceTextParts,
  sentencesToJson,
  sentencesToRows,
  type InterlinearFormat
} from '$lib/importers/corpusIO'
import { zipFiles } from './zip'

export const sentenceExtensions = {
  leipzig: 'txt',
  markdown: 'md',
  html: 'html',
  latex: 'tex',
  csv: 'csv',
  json: 'json'
} as const
export type SentenceFormat = InterlinearFormat | 'csv' | 'json'
export type SentenceLayout = 'combined' | 'separate'

/** 仍沿用单句导出的内容，只为需要独立打开的 HTML 和 LaTeX 添加一份外壳。 */
function standalone(parts: string[], format: InterlinearFormat): string {
  const body = parts.join('\n\n')
  if (format === 'html')
    return [
      '<!doctype html>',
      '<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>Qonlang</title><style>',
      'body{line-height:1.5;margin:2rem}.gloss{break-inside:avoid}.gloss+.gloss{margin-block-start:1.5em;margin-block-start:1lh}',
      '.gloss__row{display:flex;flex-wrap:wrap;gap:.25em 1em}.gl__w{display:inline-flex;flex-direction:column;white-space:pre-wrap}.gloss__tr{white-space:pre-wrap}',
      '</style></head><body>',
      body,
      '</body></html>'
    ].join('\n')
  if (format === 'latex')
    return [
      '% !TeX program = xelatex',
      '\\documentclass{article}',
      '\\usepackage{fontspec}',
      ...(/[\p{Script=Han}]/u.test(body) ? ['\\usepackage[UTF8,scheme=plain]{ctex}'] : []),
      '\\usepackage{gb4e}',
      '\\noautomath',
      '\\begin{document}',
      body,
      '\\end{document}'
    ].join('\n')
  return body
}

export function sentenceFileName(
  index: number,
  count: number,
  text: string,
  extension: string
): string {
  const clean = Array.from(
    text
      .normalize('NFC')
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
    .slice(0, 48)
    .join('')
    .replace(/[. ]+$/g, '')
  // 用有序前缀消除重名、大小写折叠和设备名冲突。路径永远只有一级。
  return (
    String(index + 1).padStart(Math.max(3, String(count).length), '0') +
    (clean ? '-' + clean : '') +
    '.' +
    extension
  )
}

export function renderSentenceBatch(
  project: Project,
  entries: Sentence[],
  format: SentenceFormat,
  layout: SentenceLayout,
  locale?: string
): { extension: string; text: string } | { extension: 'zip'; data: Uint8Array } {
  const ext = sentenceExtensions[format]
  const split = layout === 'separate'
  let parts: string[]
  if (format === 'json') {
    if (!split) return { extension: ext, text: sentencesToJson(entries) }
    parts = entries.map((s) => sentencesToJson([s]))
  } else if (format === 'csv') {
    const rows = sentencesToRows(project, entries, project.settings.glossLanguages)
    if (!split) return { extension: ext, text: '\ufeff' + toCsv(rows) }
    parts = rows.slice(1).map((row) => '\ufeff' + toCsv([rows[0], row]))
  } else {
    const snippets = sentenceTextParts(project, entries, format, locale)
    if (!split) return { extension: ext, text: standalone(snippets, format) }
    parts = snippets.map((snippet) => standalone([snippet], format))
  }
  const files: Record<string, string> = {}
  for (const [i, entry] of entries.entries())
    files[sentenceFileName(i, entries.length, entry.text, ext)] = parts[i]
  return { extension: 'zip', data: zipFiles(files) }
}
