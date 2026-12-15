import { escapeDocumentText as escape, renderDocument } from '$lib/core/documentFormat'
import { createDocumentTable, editDocumentTable, type TableAction } from '$lib/core/documentTable'
import { documentWebUrl, type DocumentCommand } from '$lib/core/documentToolbar'
import type { ScriptEdit } from './documentScriptTyping'

export type InsertCommand = DocumentCommand | { kind: 'insert'; value: string }

export function inlineStyle(command: InsertCommand): string {
  switch (command.kind) {
    case 'font':
      return 'font-family:"' + command.value.replace(/["\\;{}<>]/g, '') + '"'
    case 'color':
    case 'background':
      return (command.kind === 'color' ? 'color' : 'background-color') + ':' + command.value
    case 'size':
      return 'font-size:' + command.value + 'px'
  }
  return ''
}

export function formulaSource(value: string): string {
  return '<span data-qon-formula="' + escape(value).replace(/\r?\n/g, '&#10;') + '"></span>'
}

export function sourceTable(
  value: string,
  at: number
): { start: number; end: number; pipe: boolean } | null {
  const start = value.lastIndexOf('<table', at)
  if (start >= 0 && start > value.lastIndexOf('</table>', at)) {
    const close = value.indexOf('</table>', at)
    if (close >= 0) return { start, end: close + 8, pipe: false }
  }
  const before = value.lastIndexOf('\n', at - 1) + 1
  let left = before,
    right = value.indexOf('\n', at)
  if (right < 0) right = value.length
  const isRow = (s: string): boolean => /^\s*\|.*\|\s*$/.test(s)
  if (!isRow(value.slice(left, right))) return null
  while (left > 0) {
    const next = left > 1 ? value.lastIndexOf('\n', left - 2) + 1 : 0
    if (!isRow(value.slice(next, left - 1))) break
    left = next
  }
  while (right < value.length) {
    let next = value.indexOf('\n', right + 1)
    if (next < 0) next = value.length
    if (!isRow(value.slice(right + 1, next))) break
    right = next
  }
  return { start: left, end: right, pipe: true }
}

/** 源码里用光标所在的格子。模板内容保持惰性，绝不挂到活动页面上。 */
function editSourceTable(
  value: string,
  start: number,
  end: number,
  action: TableAction
): ScriptEdit | null {
  const found = sourceTable(value, start)
  if (!found) return null
  const raw = value.slice(found.start, found.end)
  const template = document.createElement('template')
  template.innerHTML = found.pipe ? renderDocument({ markdown: raw }, { visual: true }) : raw
  const table = template.content.querySelector('table')
  if (!table) return null
  for (const ref of table.querySelectorAll<HTMLElement>('[data-doc-token]'))
    ref.replaceWith(ref.dataset.docToken!)
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('td,th')].filter(
    (c) => c.closest('table') === table
  )
  const indices = (at: number): number => {
    const prefix = raw.slice(0, at - found.start)
    if (!found.pipe) return Math.max(0, (prefix.match(/<t[dh](?=[\s>])/gi)?.length ?? 0) - 1)
    const lines = prefix.split('\n')
    const last = lines.pop()!
    const row = lines.filter((l) => !/^(\s*\|\s*:?-+:?\s*)+\|\s*$/.test(l)).length
    const col = Math.max(0, (last.match(/(?<!\\)\|/g)?.length ?? 0) - 1)
    return Math.max(0, cells.indexOf(table.rows[row]?.cells[col]))
  }
  const focus = editDocumentTable(table, cells.slice(indices(start), indices(end) + 1), action)
  if (!focus) return null
  const next = [...table.querySelectorAll('td,th')].indexOf(focus)
  const text = table.outerHTML
  const tag = [...text.matchAll(/<t[dh]\b[^>]*>/gi)][next]
  const at = found.start + (tag ? tag.index + tag[0].length : 0)
  return { from: found.start, to: found.end, text, start: at, end: at }
}

export function sourceEdit(
  value: string,
  start: number,
  end: number,
  html: boolean,
  command: InsertCommand
): ScriptEdit | null {
  const body = value.slice(start, end)
  const wrap = (before: string, after: string, inner = body): ScriptEdit => ({
    from: start,
    to: end,
    text: before + inner + after,
    start: start + before.length,
    end: start + before.length + inner.length
  })
  const put = (text: string, offset = text.length): ScriptEdit => ({
    from: start,
    to: end,
    text,
    start: start + offset,
    end: start + offset
  })
  const block = (text: string, offset = text.length): ScriptEdit => {
    const prefix = html || !start || value[start - 1] === '\n' ? '' : '\n'
    return put(prefix + text + (html || value[end] === '\n' ? '' : '\n'), prefix.length + offset)
  }
  function formatLines(before: string, after: string): ScriptEdit {
    if (!body.includes('\n')) return wrap(before, after)
    const text = body
      .split('\n')
      .map((line) => (line ? before + line + after : ''))
      .join('\n')
    return { from: start, to: end, text, start, end: start + text.length }
  }
  const style = inlineStyle(command)
  if (style) return formatLines('<span style="' + escape(style) + '">', '</span>')
  switch (command.kind) {
    case 'insert':
      return put(command.value)
    case 'bold':
      return html || body.includes('*')
        ? formatLines('<strong>', '</strong>')
        : formatLines('**', '**')
    case 'italic':
      return html || body.includes('*') ? formatLines('<em>', '</em>') : formatLines('*', '*')
    case 'heading':
    case 'ul':
    case 'ol': {
      const kind = command.kind
      const heading = kind === 'heading' ? 'h' + command.level : kind
      if (html)
        return kind === 'heading'
          ? wrap('<' + heading + '>', '</' + heading + '>')
          : wrap('<' + kind + '><li>', '</li></' + kind + '>', body.split('\n').join('</li><li>'))
      const from = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
      const stop = end > start && value[end - 1] === '\n' ? end - 1 : end
      const newline = value.indexOf('\n', stop)
      const to = newline < 0 ? value.length : newline
      // 每行独立替换前缀，选区端点按该行的差值平移。缩短标题级别时不能选到上一段。
      let first = 0,
        last = 0,
        offset = from,
        written = from
      const text = value
        .slice(from, to)
        .split('\n')
        .map((line, i) => {
          const mark =
            command.kind === 'heading'
              ? '#'.repeat(command.level) + ' '
              : kind === 'ul'
                ? '- '
                : i + 1 + '. '
          const stripped = line.replace(/^(?:#{1,6}|[-*]|\d+[.)])\s+/, '')
          const content = offset + line.length - stripped.length
          const map = (at: number): number => written + mark.length + Math.max(0, at - content)
          if (i === 0) first = map(start)
          last = map(stop)
          offset += line.length + 1
          written += mark.length + stripped.length + 1
          return mark + stripped
        })
        .join('\n')
      return { from, to, text, start: first, end: last }
    }
    case 'code':
      return html
        ? wrap('<pre><code>', '</code></pre>', escape(body))
        : block('```\n' + body + '\n```', 4 + body.length)
    case 'url': {
      const url = documentWebUrl(command.url)
      if (!url) return null
      const label = command.text || body || url
      return put(
        html
          ? '<a href="' + escape(url) + '">' + escape(label) + '</a>'
          : '[' + label + '](' + url.replaceAll(')', '%29') + ')'
      )
    }
    case 'formula':
      return put(formulaSource(command.value))
    case 'table': {
      const text = createDocumentTable(command)
      return text ? block(text, text.indexOf('<br>')) : null
    }
    case 'tableEdit':
      return editSourceTable(value, start, end, command.action)
  }
  return null
}
