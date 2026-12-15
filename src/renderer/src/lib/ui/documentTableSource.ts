import { validSize, type TableOptions } from '$lib/core/documentTable'
import { markdownCellOffsets, type MarkdownAlignment } from '$lib/core/markdownTable'

// 普通表格只写 Markdown。标准写法无法表达的开关另记在表尾的属性行里。
function formatTable(
  rows: string[][],
  align: MarkdownAlignment[],
  header: boolean,
  border: boolean
): string {
  const row = (cells: string[]): string => '| ' + cells.join(' | ') + ' |'
  const lines = rows.map(row)
  const markers = { left: ':---', right: '---:', center: ':---:' }
  lines.splice(1, 0, row(align.map((a) => (a ? markers[a] : '---'))))
  if (!header || !border)
    lines.push('{:' + (header ? '' : ' .no-header') + (border ? '' : ' .no-border') + ' }')
  return lines.join('\n')
}

export function newMarkdownTable(options: TableOptions): string {
  const { rows, columns, header, border } = options
  if (!validSize(rows, columns)) return ''
  return formatTable(
    Array.from({ length: rows }, () => Array<string>(columns).fill('')),
    Array<MarkdownAlignment>(columns).fill(null),
    header,
    border
  )
}

function cellValue(source: string): string {
  return source
    .replace(/\r?\n/g, '\\\\ ')
    .replace(/(\\*)\|/g, (_, slashes: string) => '\\'.repeat(2 * slashes.length + 1) + '|')
}

type Cell = HTMLTableCellElement
function structuralAttributes(el: Element, cell = false): boolean {
  return el
    .getAttributeNames()
    .every(
      (name) => name === 'data-doc-node' || (cell && ['style', 'rowspan', 'colspan'].includes(name))
    )
}

/** 浏览器提供的是物理格子，管道语法使用逻辑列。为跨行、跨列的部分保留空占位，绝不覆盖正文。 */
export function markdownFromTable(
  table: HTMLTableElement,
  cellText: (cell: Cell) => string
): string | null {
  if (
    !table.rows.length ||
    table.caption ||
    table.tFoot ||
    table.tBodies.length > 1 ||
    table.querySelector('table,colgroup') ||
    !structuralAttributes(table) ||
    Array.from(table.children).some((n) => !structuralAttributes(n))
  )
    return null
  const rows = Array.from(table.rows)
  const header = rows[0].cells[0]?.tagName === 'TH'
  const occupied = rows.map(() => new Set<number>())
  const grid = rows.map(() => [] as string[])
  const align: MarkdownAlignment[] = []
  let border: boolean | undefined
  let total = 0
  for (const [r, row] of rows.entries()) {
    if (!structuralAttributes(row)) return null
    let c = 0
    for (const cell of row.cells) {
      while (occupied[r].has(c)) c++
      if ((cell.tagName === 'TH') !== (r === 0 && header) || !structuralAttributes(cell, true))
        return null
      const { colSpan: w, rowSpan: h } = cell
      if (
        w > 99 ||
        h > 99 ||
        h < 1 ||
        r + h > rows.length ||
        (r === 0 && header && h > 1) ||
        (total += w * h) > 100000
      )
        return null
      const textAlign = cell.style.textAlign
      if (textAlign && !['left', 'right', 'center'].includes(textAlign)) return null
      const visible = cell.style.borderStyle !== 'none' && cell.style.border !== 'none'
      if (border !== undefined && visible !== border) return null
      border = visible
      // 旧 HTML 作者给单元格设置的非表格语义样式须原样留下。
      if (
        (cell.getAttribute('style') ?? '')
          .split(';')
          .some(
            (s) =>
              s.trim() &&
              !/^\s*(?:text-align\s*:\s*(?:center|right|left)|border(?:-style)?\s*:\s*none)\s*$/i.test(
                s
              )
          )
      )
        return null
      if (w === 1) {
        const value = (textAlign || null) as MarkdownAlignment
        if (align[c] !== undefined && align[c] !== value) return null
        align[c] = value
      }
      let text = cellValue(cellText(cell))
      if (w > 1 || h > 1) {
        const attrs = [w > 1 ? 'colspan=' + w : '', h > 1 ? 'rowspan=' + h : ''].filter(Boolean)
        text = '[' + text + ']{' + attrs.join(' ') + '}'
      }
      for (let y = r; y < r + h; y++)
        for (let x = c; x < c + w; x++) {
          if (occupied[y].has(x)) return null
          occupied[y].add(x)
          grid[y][x] = y === r && x === c ? text : ''
        }
      c += w
    }
  }
  const width = grid[0].length
  if (!width || grid.some((row, r) => row.length !== width || occupied[r].size !== width))
    return null
  return formatTable(
    grid,
    Array.from({ length: width }, (_, i) => align[i] ?? null),
    header,
    border ?? true
  )
}

export function tableCaret(source: string, table: HTMLTableElement, cell: Cell): number {
  const lines = source.split('\n')
  const row = cell.parentElement as HTMLTableRowElement
  const line = row.rowIndex + (row.rowIndex > 0 ? 1 : 0)
  const offsets = markdownCellOffsets(lines[line] ?? '')
  const spans = new Map<number, number>()
  for (const tr of table.rows) {
    let x = 0
    for (const item of tr.cells) {
      while ((spans.get(x) ?? 0) > tr.rowIndex) x++
      if (item === cell) {
        const offset = offsets[x] ?? 0
        return (
          lines.slice(0, line).reduce((sum, s) => sum + s.length + 1, 0) +
          offset +
          (lines[line]?.[offset] === ' ' ? 1 : 0)
        )
      }
      if (item.rowSpan > 1)
        for (let col = x; col < x + item.colSpan; col++) spans.set(col, tr.rowIndex + item.rowSpan)
      x += item.colSpan
    }
  }
  return 0
}
