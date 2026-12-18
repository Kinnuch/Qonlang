import { documentWebUrl, documentFontName } from '$lib/core/documentToolbar'
import { validSize, type TableOptions, type TableAction } from '$lib/core/documentTable'
import { texText, texHref } from '$lib/core/latexSyntax'
import type { InsertCommand } from './documentSource'
import type { ScriptEdit } from './documentScriptTyping'

export const latexHeadings = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']
function replacement(
  from: number,
  to: number,
  text: string,
  offset = text.length,
  length = 0
): ScriptEdit {
  return { from, to, text, start: from + offset, end: from + offset + length }
}
interface TexTable {
  from: number
  to: number
  align: string[]
  cells: string[][]
  border: boolean
  row: number
  col: number
}
function printTable(table: TexTable): ScriptEdit {
  const { cells, align, border, row, col } = table
  const spec = border ? '|' + align.join('|') + '|' : align.join('')
  const line = border ? '\\hline\n' : ''
  let text = '\\begin{tabular}{' + spec + '}\n' + line
  let offset = text.length
  for (const [r, values] of cells.entries()) {
    for (const [c, value] of values.entries()) {
      if (c) text += ' & '
      if (r === row && c === col) offset = text.length + (value.startsWith('\\textbf{') ? 8 : 0)
      text += value
    }
    text += ' \\\\\n' + line
  }
  text += '\\end{tabular}'
  return replacement(table.from, table.to, text, offset)
}

export function latexTableAt(source: string, pos: number): TexTable | null {
  const from = source.lastIndexOf('\\begin{tabular}', pos)
  if (from < 0) return null
  const tag = '\\end{tabular}'
  const end = source.indexOf(tag, from)
  if (end < pos || end === -1) return null
  const begin = /^\\begin\{tabular\}\s*\{([lcr|]+)\}/.exec(source.slice(from, end))
  if (!begin) return null
  const align = Array.from(begin[1].replaceAll('|', ''))
  const cells: string[][] = []
  let row = 0,
    col = 0,
    at = from + begin[0].length
  // 只修改普通矩形表。复杂列格式、合并单元格和手写注释保留给源码编辑。
  const body = source.slice(at, end)
  if (/\\\\\s*\[/.test(body)) return null
  if (/\\(?:multicolumn|multirow|begin|end|cline)\b|(?<!\\)%/.test(body)) return null
  for (const line of body.split(/(?<!\\)\\\\/)) {
    const content = line.replace(/\\hline\b/g, (s) => ' '.repeat(s.length))
    const values = content.split(/(?<!\\)&/)
    if (values.length === align.length && (content.trim() || at + line.length < end)) {
      if (at <= pos) {
        row = cells.length
        col = Math.min(values.length - 1, content.slice(0, pos - at).split(/(?<!\\)&/).length - 1)
      }
      cells.push(values.map((v) => v.trim()))
    } else if (content.trim()) return null
    at += line.length + 2
  }
  if (!validSize(cells.length, align.length)) return null
  return {
    from,
    to: end + tag.length,
    align,
    cells,
    border: begin[1].includes('|') || body.includes('\\hline'),
    row,
    col
  }
}

function newTable(opt: TableOptions): ScriptEdit | null {
  if (!validSize(opt.rows, opt.columns)) return null
  const cells = Array.from({ length: opt.rows }, (_, i) =>
    Array<string>(opt.columns).fill(!i && opt.header ? '\\textbf{}' : '')
  )
  return printTable({
    from: 0,
    to: 0,
    cells,
    align: Array<string>(opt.columns).fill('l'),
    row: 0,
    col: 0,
    border: opt.border
  })
}
function tableEdit(table: TexTable | null, action: TableAction): ScriptEdit | null {
  if (!table) return null
  const { cells, align, row, col } = table
  switch (action) {
    case 'alignLeft':
    case 'alignCenter':
    case 'alignRight':
      align[col] = action === 'alignLeft' ? 'l' : action === 'alignRight' ? 'r' : 'c'
      break
    case 'border':
      table.border = !table.border
      break
    case 'rowAbove':
    case 'rowBelow':
      table.row = row + Number(action === 'rowBelow')
      cells.splice(table.row, 0, Array<string>(align.length).fill(''))
      break
    case 'columnLeft':
    case 'columnRight':
      table.col = col + Number(action === 'columnRight')
      align.splice(table.col, 0, 'l')
      for (const line of cells) line.splice(table.col, 0, '')
      break
    case 'removeRow':
      if (cells.length === 1) return null
      cells.splice(row, 1)
      table.row = Math.min(row, cells.length - 1)
      break
    case 'removeColumn':
      if (align.length === 1) return null
      align.splice(col, 1)
      for (const line of cells) line.splice(col, 1)
      table.col = Math.min(col, align.length - 1)
      break
    default:
      return null
  }
  return validSize(cells.length, align.length) ? printTable(table) : null
}

export function latexEdit(
  source: string,
  start: number,
  end: number,
  command: InsertCommand
): ScriptEdit | null {
  const body = source.slice(start, end)
  const wrap = (left: string, right = '}', inside = body): ScriptEdit =>
    replacement(start, end, left + inside + right, left.length, inside.length)
  const block = (text: string, cursor: number): ScriptEdit => {
    const prefix = start && source[start - 1] !== '\n' ? '\n' : ''
    return replacement(
      start,
      end,
      prefix + text + (source[end] === '\n' ? '' : '\n'),
      prefix.length + cursor
    )
  }
  switch (command.kind) {
    case 'bold':
      return wrap('\\textbf{')
    case 'italic':
      return wrap('\\textit{')
    case 'sup':
      return wrap('\\textsuperscript{')
    case 'sub':
      return wrap('\\textsubscript{')
    case 'font':
      return documentFontName(command.value) ? wrap('{\\fontspec{' + command.value + '} ') : null
    case 'color':
    case 'background': {
      const color = command.value.replace(/^#/, '')
      if (!/^[0-9a-f]{6}$/i.test(color)) return null
      return wrap(
        (command.kind === 'color' ? '\\textcolor' : '\\colorbox') +
          '[HTML]{' +
          color.toUpperCase() +
          '}{'
      )
    }
    case 'size': {
      const points = Math.max(1, Math.round(command.value * 0.75 * 100) / 100)
      return wrap(
        '{\\fontsize{' + points + 'pt}{' + Math.round(points * 1.2 * 100) / 100 + 'pt}\\selectfont '
      )
    }
    case 'heading': {
      const heading = latexHeadings[command.level - 1]
      if (!heading) return null
      if (!body) {
        start = source.lastIndexOf('\n', start - 1) + 1
        const stop = source.indexOf('\n', start)
        end = stop < 0 ? source.length : stop
      }
      const text = source
        .slice(start, end)
        .replace(/^\\(?:sub)*?(?:section|paragraph)\*?\{(.*)\}$/, '$1')
      return wrap('\\' + heading + '{', '}', text)
    }
    case 'ul':
    case 'ol':
    case 'code': {
      const env =
        command.kind === 'ul' ? 'itemize' : command.kind === 'ol' ? 'enumerate' : 'verbatim'
      const prefix = '\\begin{' + env + '}\n' + (command.kind === 'code' ? '' : '\\item ')
      const content = command.kind === 'code' ? body : body.replace(/\r?\n/g, '\n\\item ')
      return block(prefix + content + '\n\\end{' + env + '}', prefix.length + content.length)
    }
    case 'formula':
      return replacement(start, end, '\\(' + command.value + '\\)')
    case 'url': {
      const url = documentWebUrl(command.url)
      return url ? replacement(start, end, texHref(url, command.text || body || url)) : null
    }
    case 'table': {
      const edit = newTable(command)
      if (!edit) return null
      const current = latexTableAt(source, start)
      if (current) start = end = current.to
      return block(edit.text, edit.start)
    }
    case 'tableEdit':
      return tableEdit(latexTableAt(source, start), command.action)
    case 'insert': {
      const ref = command.value.match(/^\[\[(qon:[^\]\r\n]+)\]\]$/)
      return replacement(start, end, ref ? texHref(ref[1], command.label || ref[1]) : command.value)
    }
    case 'footnote':
    case 'sidenote':
      return wrap(command.kind === 'footnote' ? '\\footnote{' : '\\marginpar{', '}', texText(body))
    default:
      return null
  }
}
