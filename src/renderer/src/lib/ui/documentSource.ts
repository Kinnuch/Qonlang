import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { escapeDocumentText as escape } from '$lib/core/documentFormat'
import { createDocumentTable } from '$lib/core/documentTable'
import { documentWebUrl, type DocumentCommand } from '$lib/core/documentToolbar'
import {
  markdownSpan,
  markdownUrl,
  markdownFormula,
  htmlProjectLink
} from '$lib/core/documentMarkdownSyntax'
import { newMarkdownTable } from './documentTableSource'
import { editSourceTable, sourceTable } from './documentSourceTable'
import { formatCellSelection } from './documentCellFormat'
export { sourceTable } from './documentSourceTable'
import type { ScriptEdit } from './documentScriptTyping'

export type InsertCommand =
  | DocumentCommand
  | {
      kind: 'insert'
      value: string
      label?: string
      beforeSelection?: boolean
      afterSelection?: boolean
    }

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

// 块级标签不能嵌在段落或标题内。只替换命中的那一段，保留前后文字、作者属性和行内格式。
function htmlBlock(value: string, edit: ScriptEdit): ScriptEdit {
  const { from, to } = edit
  if (!/<(?:p|h[1-6])\b/i.test(value)) return edit
  const blocks: DefaultTreeAdapterTypes.Element[] = []
  function find(node: DefaultTreeAdapterTypes.ChildNode): void {
    if (!('tagName' in node)) return
    const loc = node.sourceCodeLocation
    if (loc && (loc.startOffset > from || loc.endOffset < to)) return
    if (
      loc?.startTag &&
      loc.endTag &&
      loc.startTag.endOffset <= from &&
      loc.endTag.startOffset >= to
    )
      blocks.push(node)
    for (const child of node.childNodes) find(child)
  }
  for (const n of parseFragment(value, { sourceCodeLocationInfo: true }).childNodes) find(n)
  const index = blocks.findIndex((n) => /^(p|h[1-6])$/.test(n.tagName))
  if (index < 0) return edit
  const paragraph = blocks[index],
    loc = paragraph.sourceCodeLocation!
  const opening = value.slice(loc.startOffset, loc.startTag!.endOffset)
  const closing = value.slice(loc.endTag!.startOffset, loc.endOffset)
  const before = value.slice(loc.startTag!.endOffset, from)
  const after = value.slice(to, loc.endTag!.startOffset)
  const inline = blocks.slice(index + 1)
  const innerStart = inline
    .map((n) => {
      const l = n.sourceCodeLocation!
      return value.slice(l.startOffset, l.startTag!.endOffset)
    })
    .join('')
  const innerEnd = inline
    .map((n) => '</' + n.tagName + '>')
    .reverse()
    .join('')
  const prefix = before ? opening + before + innerEnd + closing : ''
  const rightTag = before
    ? opening.replace(/\s+id\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
    : opening
  const suffix = after ? rightTag + innerStart + after + closing : ''
  let body = edit.text
  if (!prefix && !suffix) {
    const attributes = opening.slice(paragraph.tagName.length + 1, -1)
    body = body.replace(/^<([a-z0-9]+)>/i, (_, tag: string) => '<' + tag + attributes + '>')
  }
  const shift = loc.startOffset + prefix.length + body.length - edit.text.length - from
  return {
    from: loc.startOffset,
    to: loc.endOffset,
    text: prefix + body + suffix,
    start: edit.start + shift,
    end: edit.end + shift
  }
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
    const tableEdit = formatCellSelection(value, start, end, html, (text) => before + text + after)
    if (tableEdit) return tableEdit
    if (!body.includes('\n')) return wrap(before, after)
    const text = body
      .split('\n')
      .map((line) => (line ? before + line + after : ''))
      .join('\n')
    return { from: start, to: end, text, start, end: start + text.length }
  }
  const style = inlineStyle(command)
  if (style)
    return html
      ? formatLines('<span style="' + escape(style) + '">', '</span>')
      : formatLines('[', markdownSpan('', style).slice(1))
  switch (command.kind) {
    case 'insert':
      return put(
        html && command.value.startsWith('[[') && command.value.endsWith(']]')
          ? htmlProjectLink(command.value, command.label)
          : command.value
      )
    case 'bold':
      return html ? formatLines('<strong>', '</strong>') : formatLines('**', '**')
    case 'italic':
      return html
        ? formatLines('<em>', '</em>')
        : body.includes('*')
          ? formatLines('_', '_')
          : formatLines('*', '*')
    case 'heading':
    case 'ul':
    case 'ol': {
      const kind = command.kind
      const heading = kind === 'heading' ? 'h' + command.level : kind
      if (html)
        return htmlBlock(
          value,
          kind === 'heading'
            ? wrap('<' + heading + '>', '</' + heading + '>')
            : wrap('<' + kind + '><li>', '</li></' + kind + '>', body.split('\n').join('</li><li>'))
        )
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
        ? htmlBlock(value, wrap('<pre><code>', '</code></pre>', escape(body)))
        : block('```\n' + body + '\n```', 4 + body.length)
    case 'url': {
      const url = documentWebUrl(command.url)
      if (!url) return null
      const label = command.text || body || url
      return put(
        html ? '<a href="' + escape(url) + '">' + escape(label) + '</a>' : markdownUrl(label, url)
      )
    }
    case 'formula':
      return put(html ? formulaSource(command.value) : markdownFormula(command.value))
    case 'table': {
      const text = html ? createDocumentTable(command) : newMarkdownTable(command)
      if (!text) return null
      // 在已有表格里点击「新建表格」时，保持整张原表，另起新表。
      const current = sourceTable(value, start, html)
      if (current && end <= current.end) start = end = current.end
      if (html) return htmlBlock(value, put(text, text.indexOf('<br>')))
      const before = value.slice(0, start)
      const after = value.slice(end)
      const gap =
        before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
      const tail = after.startsWith('\n\n') ? '' : after.startsWith('\n') || !after ? '\n' : '\n\n'
      return put(gap + text + tail, gap.length + 2)
    }
    case 'tableEdit':
      return editSourceTable(value, start, end, command.action, html)
  }
  return null
}
