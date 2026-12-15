/** 预览、源码定位、可视化分块共用同一份管道表格语法。行号、列号从 0 开始。 */
export type MarkdownAlignment = 'left' | 'center' | 'right' | null
export interface MarkdownSpan {
  colspan: number
  rowspan: number
}
export interface MarkdownTable {
  /** 下一块的起始行，包含可选的表格属性行之后的位置。 */
  end: number
  rows: string[][]
  align: MarkdownAlignment[]
  header: boolean
  border: boolean
  delimiter: boolean
  /** 普通单元格无记录。被合并覆盖的空格以 0 × 0 标出。 */
  spans: Map<string, MarkdownSpan>
}
export function markdownCellSpan(
  table: MarkdownTable,
  row: number,
  col: number
): MarkdownSpan | undefined {
  return table.spans.get(row + ':' + col)
}

export function markdownFence(line: string): string | null {
  return /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null
}
export function closesMarkdownFence(line: string, fence: string): boolean {
  const mark = markdownFence(line)
  return !!mark && mark.startsWith(fence) && line.trim() === mark
}

/** 旧版工具栏插入的 HTML 表格有时已被手工换行。限完整的一块，仍由 HTML 净化器处理。 */
export function markdownHtmlTableEnd(lines: readonly string[], start: number): number | null {
  if (!/^\s*<table(?:\s|>)/i.test(lines[start] ?? '')) return null
  for (let n = start; n < lines.length; n++) {
    if (n > start && (/^\s*<table(?:\s|>)/i.test(lines[n]) || markdownFence(lines[n]))) return null
    if (/<\/table>\s*$/i.test(lines[n])) return n + 1
  }
  return null
}

interface PipeRow {
  cells: string[]
  offsets: number[]
  framed: boolean
}

// 代码、公式、项目引用、链接地址及 HTML 属性里的 | 和换行标记都属于原内容。
const rowTokens =
  /`+[^`\n]+`+|\$\$[^$\n]+\$\$|\$(?:\\.|[^$\\\n])+\$|\[\[[^\]\n]+\]\]|<[\w-]+\s+[^<>\n]*>|\]\([^\s)\n]+\)|\\+[\x20|]|\|/g

function decodeCell(raw: string): string {
  return raw
    .replace(rowTokens, (part) => {
      if (part.startsWith('\\') && part.endsWith(' ') && part.length === 3) return '\n'
      return part.replace(/(\\+)\|/g, (_, s: string) => '\\'.repeat(Math.floor(s.length / 2)) + '|')
    })
    .replace(/^[^\S\n]+|[^\S\n]+$/g, '')
}

// 定位时保留原始偏移。偶数个反斜杠后仍是分隔符，奇数个则转义为字面竖线。
function rowAt(line: string): PipeRow | null {
  if (!line.includes('|')) return null
  const pipes: number[] = []
  for (const m of line.matchAll(rowTokens)) {
    const token = m[0]
    if (token === '|' || (token.startsWith('\\') && token.endsWith('|') && token.length % 2 === 1))
      pipes.push(m.index + token.length - 1)
  }
  if (!pipes.length) return null
  const leading = !line.slice(0, pipes[0]).trim()
  const trailing = !line.slice(pipes.at(-1)! + 1).trim()
  if (leading && trailing && pipes.length === 1) return null
  const offsets = leading ? [] : [0],
    cells: string[] = []
  let begin = leading ? pipes[0] + 1 : 0
  if (leading) offsets.push(begin)
  const push = (end: number, boundary: boolean): void => {
    let value = line.slice(begin, end)
    if (boundary) value = value.replace(/\\+$/, (s) => s.slice(s.length / 2))
    cells.push(decodeCell(value))
  }
  for (let i = leading ? 1 : 0; i < pipes.length; i++) {
    push(pipes[i], true)
    begin = pipes[i] + 1
    if (!trailing || i < pipes.length - 1) offsets.push(begin)
  }
  if (!trailing) push(line.length, false)
  return { cells, offsets, framed: leading && trailing }
}

export function markdownCellOffsets(line: string): number[] {
  return rowAt(line)?.offsets ?? []
}
export function splitMarkdownRow(line: string): string[] | null {
  return rowAt(line)?.cells ?? null
}

function columnAlignment(row: PipeRow | null, width: number): MarkdownAlignment[] | null {
  if (!row || row.cells.length !== width || !row.cells.every((cell) => /^:?-+:?$/.test(cell)))
    return null
  return row.cells.map((cell) =>
    cell.endsWith(':')
      ? cell.startsWith(':')
        ? 'center'
        : 'right'
      : cell.startsWith(':')
        ? 'left'
        : null
  )
}

function mergeCells(table: MarkdownTable): void {
  const { rows, spans, header } = table
  let remaining = 100000
  for (const [r, row] of rows.entries())
    for (const [c, value] of row.entries()) {
      const match = /^\[([\s\S]*)\]\{((?:(?:colspan|rowspan)=[1-9]\d?\s*){1,2})\}$/.exec(value)
      if (!match) continue
      const attrs = match[2].trim().split(/\s+/)
      if (attrs.some((a) => !/^(colspan|rowspan)=\d+$/.test(a))) continue
      const fields = new Map(
        attrs.map((a) => {
          const [k, v] = a.split('=')
          return [k, Number(v)] as const
        })
      )
      if (fields.size !== attrs.length) continue
      const colspan = fields.get('colspan') ?? 1,
        rowspan = fields.get('rowspan') ?? 1
      if (colspan * rowspan <= 1 || r + rowspan > rows.length || (header && r === 0 && rowspan > 1))
        continue
      // 不允许任何合并遮住非空单元格，边界或占位不完整时把原标记留给用户查看。
      let valid = true
      for (let y = r; y < r + rowspan && valid; y++) {
        if (c + colspan > rows[y].length) {
          valid = false
          break
        }
        for (let x = c; x < c + colspan; x++) {
          if (--remaining < 0) return
          if (((y !== r || x !== c) && rows[y][x] !== '') || spans.has(y + ':' + x)) {
            valid = false
            break
          }
        }
      }
      if (!valid) continue
      row[c] = match[1]
      for (let y = r; y < r + rowspan; y++)
        for (let x = c; x < c + colspan; x++)
          spans.set(
            y + ':' + x,
            y === r && x === c ? { colspan, rowspan } : { colspan: 0, rowspan: 0 }
          )
    }
}

export function markdownTableAt(lines: readonly string[], start: number): MarkdownTable | null {
  const first = rowAt(lines[start] ?? '')
  if (!first) return null
  const width = first.cells.length
  const align = columnAlignment(rowAt(lines[start + 1] ?? ''), width)
  // 旧文档允许省略分隔行。没有两侧外竖线时必须有分隔行，以免普通含竖线的文本被吞进表格。
  if (!align && !first.framed) return null
  const rows = [first.cells]
  let end = start + (align ? 2 : 1)
  for (; end < lines.length; end++) {
    const line = lines[end]
    if (markdownFence(line) || /^\s*(?:<table(?:\s|>)|#{1,6}\s|>\s)/i.test(line)) break
    const row = rowAt(line)
    if (!row || (!align && !row.framed)) break
    // 紧挨的两张表中间未必有空行。只有后面确有新表体时才把前一行当作新表头，
    // 否则表格末尾用作占位的横线内容也会被吃掉。
    if (
      !columnAlignment(row, row.cells.length) &&
      columnAlignment(rowAt(lines[end + 1] ?? ''), row.cells.length) &&
      rowAt(lines[end + 2] ?? '')
    )
      break
    rows.push(row.cells)
  }
  const options =
    /^\s*\{:\s*((?:\.(?:no-header|no-border)\s*){1,2})\}\s*$/.exec(lines[end] ?? '')?.[1] ?? ''
  if (options) end++
  const table: MarkdownTable = {
    rows,
    end,
    align: align ?? Array<MarkdownAlignment>(width).fill(null),
    header: !options.includes('.no-header'),
    border: !options.includes('.no-border'),
    delimiter: !!align,
    spans: new Map()
  }
  mergeCells(table)
  // 短行可补空格。长行不截断，避免编辑时无意抹去额外文字。
  if (width * rows.length <= 100000) for (const row of rows) while (row.length < width) row.push('')
  return table
}
