import {
  markdownTableAt,
  markdownCellSpan,
  markdownCellOffsets,
  markdownFence,
  closesMarkdownFence,
  type MarkdownTable
} from '$lib/core/markdownTable'
import { editDocumentTable, type TableAction } from '$lib/core/documentTable'
import { markdownFromTable, tableCaret } from './documentTableSource'
import type { ScriptEdit } from './documentScriptTyping'

interface SourceTable {
  start: number
  end: number
  pipe: boolean
}

export function sourceTable(value: string, at: number, html = false): SourceTable | null {
  const previous = at === 0 ? 0 : value.lastIndexOf('\n', at - 1) + 1
  const next = value.indexOf('\n', at)
  const current = value.slice(previous, next < 0 ? value.length : next)
  const open = value.lastIndexOf('<table', at)
  const inHtml = open >= 0 && open > value.lastIndexOf('</table>', at)
  if (!inHtml && (html || (!current.includes('|') && !current.trimStart().startsWith('{:'))))
    return null
  if (!html) {
    let fence: string | null = null
    for (const m of value.slice(0, previous).matchAll(/^ {0,3}(?:`{3,}|~{3,}).*$/gm)) {
      if (fence) {
        if (closesMarkdownFence(m[0], fence)) fence = null
      } else fence = markdownFence(m[0])
    }
    if (fence) return null
  }
  if (inHtml) {
    const close = value.indexOf('</table>', at)
    if (close >= 0) return { start: open, end: close + 8, pipe: false }
  }
  if (html) return null
  let left = previous,
    right = next < 0 ? value.length : next
  const candidate = (s: string): boolean => s.includes('|') || s.trimStart().startsWith('{:')
  while (left > 0) {
    const before = left === 1 ? 0 : value.lastIndexOf('\n', left - 2) + 1
    if (!candidate(value.slice(before, left - 1))) break
    left = before
  }
  while (right < value.length) {
    let after = value.indexOf('\n', right + 1)
    if (after < 0) after = value.length
    if (!candidate(value.slice(right + 1, after))) break
    right = after
  }
  const lines = value.slice(left, right).split('\n')
  const offsets = [left]
  for (const line of lines) offsets.push(offsets.at(-1)! + line.length + 1)
  for (let i = 0; i < lines.length;) {
    const table = markdownTableAt(lines, i)
    if (!table) {
      i++
      continue
    }
    const start = offsets[i],
      end = offsets[table.end] - 1
    if (at >= start && at <= end) return { start, end, pipe: true }
    i = table.end
  }
  return null
}

// 源码命令只移动或合并原字符串，不以渲染后的文字代替 Markdown，保留链接、代码和字体标记。
function editPipeTable(
  raw: string,
  start: number,
  end: number,
  action: TableAction
): ScriptEdit | null {
  const lines = raw.split('\n')
  const spec = markdownTableAt(lines, 0)
  if (!spec) return null
  const table = document.createElement('table')
  const head = spec.header ? table.createTHead() : null
  const body = table.createTBody()
  const cells: HTMLTableCellElement[][] = spec.rows.map(() => [])
  for (const [r, row] of spec.rows.entries()) {
    const tr = (r === 0 && head ? head : body).insertRow()
    for (const [c, value] of row.entries()) {
      const span = markdownCellSpan(spec, r, c)
      if (span?.colspan === 0) continue
      const cell = document.createElement(r === 0 && head ? 'th' : 'td')
      if (!spec.border) cell.style.borderStyle = 'none'
      if (spec.align[c]) cell.style.textAlign = spec.align[c]!
      if (span) {
        cell.colSpan = span.colspan
        cell.rowSpan = span.rowspan
      }
      if (value) cell.textContent = value
      else cell.append(document.createElement('br'))
      tr.append(cell)
      for (let i = r; i < r + cell.rowSpan; i++)
        for (let j = c; j < c + cell.colSpan; j++) cells[i][j] = cell
    }
  }
  function locate(at: number, model: MarkdownTable): HTMLTableCellElement | undefined {
    const prefix = raw.slice(0, at)
    const index = prefix.split('\n').length - 1
    const row = index > 0 && model.delimiter ? index - 1 : index
    const positions = markdownCellOffsets(lines[index] ?? '')
    if (!positions.length) return undefined
    const x = at - prefix.lastIndexOf('\n') - 1
    return cells[row]?.[
      Math.max(
        0,
        positions.findLastIndex((offset) => offset <= x)
      )
    ]
  }
  const first = locate(start, spec),
    last = locate(end === start ? end : end - 1, spec)
  if (!first || !last) return null
  const ordered = Array.from(table.rows).flatMap((row) => Array.from(row.cells))
  const a = ordered.indexOf(first),
    b = ordered.indexOf(last)
  const focus = editDocumentTable(
    table,
    ordered.slice(Math.min(a, b), Math.max(a, b) + 1),
    action,
    true
  )
  if (!focus) return null
  const text = markdownFromTable(table, (cell) =>
    cell.childNodes.length === 1 && cell.firstChild?.nodeName === 'BR'
      ? ''
      : [...cell.childNodes].map((n) => (n.nodeName === 'BR' ? '\n' : n.textContent)).join('')
  )
  if (!text) return null
  const cursor = tableCaret(text, table, focus)
  return { from: 0, to: raw.length, text, start: cursor, end: cursor }
}

export function editSourceTable(
  value: string,
  start: number,
  end: number,
  action: TableAction,
  html: boolean
): ScriptEdit | null {
  const found = sourceTable(value, start, html)
  if (!found || end > found.end) return null
  const raw = value.slice(found.start, found.end)
  if (found.pipe) {
    const edit = editPipeTable(raw, start - found.start, end - found.start, action)
    if (!edit) return null
    return {
      ...edit,
      from: found.start,
      to: found.end,
      start: found.start + edit.start,
      end: found.start + edit.end
    }
  }
  // HTML 编辑使用惰性模板，用户标签不挂载到活动页面。
  const template = document.createElement('template')
  template.innerHTML = raw
  const table = template.content.querySelector('table')
  if (!table) return null
  const cells = Array.from(table.rows).flatMap((row) => Array.from(row.cells))
  const index = (at: number): number =>
    Math.max(0, (raw.slice(0, at - found.start).match(/<t[dh](?=[\s>])/gi)?.length ?? 0) - 1)
  const focus = editDocumentTable(table, cells.slice(index(start), index(end) + 1), action)
  if (!focus) return null
  const next = [...table.querySelectorAll('td,th')].indexOf(focus)
  const text = table.outerHTML
  const tag = [...text.matchAll(/<t[dh]\b[^>]*>/gi)][next]
  const at = found.start + (tag ? tag.index + tag[0].length : 0)
  return { from: found.start, to: found.end, text, start: at, end: at }
}
