export interface TableOptions {
  rows: number
  columns: number
  header: boolean
  border: boolean
}

export const TABLE_ACTIONS = [
  'alignLeft',
  'alignCenter',
  'alignRight',
  'border',
  'rowAbove',
  'rowBelow',
  'columnLeft',
  'columnRight',
  'removeRow',
  'removeColumn',
  'merge',
  'split',
  'mergeRight',
  'mergeDown',
  'splitRow',
  'splitColumn'
] as const
export type TableAction = (typeof TABLE_ACTIONS)[number]

export function validSize(rows: number, columns: number): boolean {
  return (
    Number.isInteger(rows) &&
    Number.isInteger(columns) &&
    rows > 0 &&
    columns > 0 &&
    rows <= 500 &&
    columns <= 100 &&
    rows * columns <= 10000
  )
}

export function createDocumentTable({ rows, columns, header, border }: TableOptions): string {
  if (!validSize(rows, columns)) return ''
  const row = (tag: 'td' | 'th'): string => {
    const cell = '<' + tag + (border ? '' : ' style="border:none"') + '><br></' + tag + '>'
    return '<tr>' + cell.repeat(columns) + '</tr>'
  }
  const title = header ? '<thead>' + row('th') + '</thead>' : ''
  return (
    '<table>' + title + '<tbody>' + row('td').repeat(rows - Number(header)) + '</tbody></table>'
  )
}

type Cell = HTMLTableCellElement
type Grid = Cell[][]
interface Position {
  row: number
  column: number
  height: number
  width: number
}

// 记录每个实际占位，跨行、跨列的格子在网格里共享同一个元素。先校验矩形，再改 DOM。
function tableGrid(rows: HTMLTableRowElement[]): Grid | null {
  const grid: Grid = rows.map(() => [])
  let total = 0
  for (const [y, row] of rows.entries()) {
    let x = 0
    for (const cell of row.cells) {
      while (grid[y][x]) x++
      const height =
        cell.rowSpan ||
        (row.parentElement as HTMLTableSectionElement).rows.length - row.sectionRowIndex
      const end = y + height
      total += height * cell.colSpan
      if (total > 100000 || end > rows.length || rows[end - 1].parentElement !== row.parentElement)
        return null
      for (let r = y; r < end; r++) {
        for (let c = x; c < x + cell.colSpan; c++) {
          if (grid[r][c]) return null
          grid[r][c] = cell
        }
      }
      x += cell.colSpan
    }
  }
  const width = grid[0]?.length
  return width && total === width * grid.length && grid.every((row) => row.length === width)
    ? grid
    : null
}

function positions(grid: Grid): Map<Cell, Position> {
  const result = new Map<Cell, Position>()
  grid.forEach((line, row) => {
    line.forEach((cell, column) => {
      const hit = result.get(cell)
      if (!hit) result.set(cell, { row, column, width: 1, height: 1 })
      else {
        hit.height = row - hit.row + 1
        hit.width = Math.max(hit.width, column - hit.column + 1)
      }
    })
  })
  return result
}

function emptyCell(source: Cell, body = false): Cell {
  const doc = source.ownerDocument
  const cell = doc.createElement(body || source.tagName === 'TD' ? 'td' : 'th')
  cell.append(doc.createElement('br'))
  cell.style.cssText = source.style.cssText
  if (!cell.style.cssText) cell.removeAttribute('style')
  return cell
}

function paintGrid(rows: HTMLTableRowElement[], grid: Grid): void {
  const cells: Cell[][] = rows.map(() => [])
  for (const [cell, { row, height, width }] of positions(grid)) {
    if (height > 1) cell.rowSpan = height
    else cell.removeAttribute('rowspan')
    if (width > 1) cell.colSpan = width
    else cell.removeAttribute('colspan')
    cells[row].push(cell)
  }
  rows.forEach((row, i) => row.replaceChildren(...cells[i]))
}

// 浏览器选区按阅读顺序跨行，表格命令则取首尾两格之间的矩形。
// 若选区边界切开已有的跨行或跨列单元格，拒绝操作，不能顺势把相邻正文也合进来。
function rectangularSelection(
  grid: Grid,
  layout: Map<Cell, Position>,
  range: Cell[]
): Cell[] | null {
  if (range.length < 2) return range
  const first = layout.get(range[0])!
  const last = layout.get(range[range.length - 1])!
  const top = Math.min(first.row, last.row)
  const left = Math.min(first.column, last.column)
  const bottom = Math.max(first.row + first.height, last.row + last.height)
  const right = Math.max(first.column + first.width, last.column + last.width)
  const result = new Set<Cell>()
  for (let row = top; row < bottom; row++) {
    for (let col = left; col < right; col++) {
      const item = grid[row][col]
      if (result.has(item)) continue
      const pos = layout.get(item)!
      if (
        pos.row < top ||
        pos.column < left ||
        pos.row + pos.height > bottom ||
        pos.column + pos.width > right
      )
        return null
      result.add(item)
    }
  }
  return [...result]
}

function mergeCells(
  grid: Grid,
  selected: Cell[],
  layout: Map<Cell, Position>,
  action: TableAction
): Cell | null {
  const first = layout.get(selected[0])!
  if (action !== 'merge') {
    const next =
      action === 'mergeRight'
        ? grid[first.row][first.column + first.width]
        : grid[first.row + first.height]?.[first.column]
    if (!next) return null
    selected = [selected[0], next]
  }
  if (selected.length < 2) return null
  const chosen = new Set(selected)
  const parts = selected.map((c) => layout.get(c)!)
  const top = Math.min(...parts.map((p) => p.row)),
    left = Math.min(...parts.map((p) => p.column))
  const bottom = Math.max(...parts.map((p) => p.row + p.height)),
    right = Math.max(...parts.map((p) => p.column + p.width))
  const anchor = grid[top][left]
  const section = anchor.parentElement?.parentElement
  // 不跨越 thead 和 tbody，避免生成无法在浏览器中恢复的 rowspan。
  if (
    bottom - top > 99 ||
    right - left > 99 ||
    selected.some((c) => c.parentElement?.parentElement !== section)
  )
    return null
  const ordered = new Set<Cell>()
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      if (!chosen.has(grid[y][x])) return null
      ordered.add(grid[y][x])
    }
  }
  const fragment = anchor.ownerDocument.createDocumentFragment()
  for (const cell of ordered) {
    if (
      !cell.childNodes.length ||
      (cell.childNodes.length === 1 && cell.firstChild?.nodeName === 'BR')
    )
      continue
    if (fragment.childNodes.length) fragment.append(anchor.ownerDocument.createElement('br'))
    fragment.append(...cell.childNodes)
  }
  anchor.replaceChildren(
    fragment.childNodes.length ? fragment : anchor.ownerDocument.createElement('br')
  )
  for (let y = top; y < bottom; y++) grid[y].fill(anchor, left, right)
  return anchor
}

function insertRow(
  rows: HTMLTableRowElement[],
  grid: Grid,
  at: number,
  source: number,
  split?: Cell
): void {
  const row = rows[source],
    parent = row.parentElement!
  const tr = row.ownerDocument.createElement('tr')
  // 在唯一的标题行下方插入正文行。
  if (!split && parent.tagName === 'THEAD' && at > source && rows[at]?.parentElement !== parent) {
    const table = row.closest('table')!
    const body = table.tBodies[0] ?? table.createTBody()
    body.insertBefore(tr, body.firstChild)
  } else {
    parent.insertBefore(tr, at > source ? row.nextSibling : row)
  }
  const body = tr.parentElement?.tagName === 'TBODY' && parent.tagName === 'THEAD'
  const next = grid[source].map((cell, col) => {
    if (split && cell !== split) return cell
    if (!split && grid[at]?.[col] === grid[at - 1]?.[col]) return grid[at][col]
    return emptyCell(cell, body)
  })
  grid.splice(at, 0, next)
  rows.splice(at, 0, tr)
}

// 多选用覆盖矩形内的全部单元格；单独选一格时可直接向右或向下合并。
export function editDocumentTable(
  table: HTMLTableElement,
  cells: readonly Cell[],
  action: TableAction,
  markdown = false
): Cell | null {
  const rows = Array.from(table.rows)
  const grid = tableGrid(rows)
  if (!grid || !cells.length) return null
  const layout = positions(grid)
  const range = [...new Set(cells)]
  if (range.some((c) => !layout.has(c))) return null
  const selected =
    action === 'merge' || action.startsWith('align')
      ? rectangularSelection(grid, layout, range)
      : range
  if (!selected) return null
  const cell = selected[0]
  const { row, column, height, width } = layout.get(cell)!
  let focus = cell
  switch (action) {
    case 'alignLeft':
    case 'alignCenter':
    case 'alignRight': {
      // Markdown 分隔行按列记录对齐。HTML 继续只改选中的单元格。
      const targets = new Set(selected)
      if (markdown) {
        const columns = new Set<number>()
        for (const item of selected) {
          const pos = layout.get(item)!
          for (let c = pos.column; c < pos.column + pos.width; c++) columns.add(c)
        }
        for (const line of grid) for (const c of columns) targets.add(line[c])
      }
      for (const item of targets) item.style.textAlign = action.slice(5).toLowerCase()
      return cell
    }
    case 'border': {
      const hide = cell.style.borderStyle !== 'none'
      for (const item of layout.keys()) {
        // 仅切换线型。设置整个 border 会清掉作者定义的宽度和颜色。
        if (hide) item.style.borderStyle = 'none'
        else item.style.removeProperty('border-style')
        if (!item.style.cssText) item.removeAttribute('style')
      }
      return cell
    }
    case 'merge':
    case 'mergeRight':
    case 'mergeDown': {
      const result = mergeCells(grid, selected, layout, action)
      if (!result) return null
      focus = result
      break
    }
    case 'split':
      if (width === 1 && height === 1) return null
      for (let y = row; y < row + height; y++)
        for (let x = column; x < column + width; x++)
          if (x !== column || y !== row) grid[y][x] = emptyCell(cell)
      break
    case 'splitRow':
      if (height > 1) {
        const lower = emptyCell(cell)
        for (let y = row + 1; y < row + height; y++) grid[y].fill(lower, column, column + width)
      } else {
        if (width > 99 || grid[row].some((c) => c !== cell && layout.get(c)!.height >= 99))
          return null
        insertRow(rows, grid, row + 1, row, cell)
        grid[row + 1].fill(grid[row + 1][column], column, column + width)
      }
      break
    case 'rowAbove':
    case 'rowBelow': {
      const at = action === 'rowAbove' ? row : row + height
      // 正文格式只承认两位数的 rowspan 和 colspan，不能把跨越插入点的格子撑到 100。
      if (grid[at]?.some((c, x) => grid[at - 1]?.[x] === c && layout.get(c)!.height >= 99))
        return null
      insertRow(rows, grid, at, action === 'rowAbove' ? row : at - 1)
      focus = grid[at][column]
      break
    }
    case 'removeRow':
      if (rows.length === 1) return null
      rows.splice(row, 1)[0].remove()
      grid.splice(row, 1)
      focus = grid[Math.min(row, grid.length - 1)][column]
      break
    case 'removeColumn':
      if (grid[0].length === 1) return null
      for (const line of grid) line.splice(column, 1)
      focus = grid[row][Math.min(column, grid[0].length - 1)]
      break
    case 'splitColumn':
      if (width > 1) {
        const right = emptyCell(cell)
        for (let y = row; y < row + height; y++) grid[y].fill(right, column + 1, column + width)
      } else {
        if (
          height > 99 ||
          grid.some((line) => line[column] !== cell && layout.get(line[column])!.width >= 99)
        )
          return null
        const right = emptyCell(cell)
        for (const line of grid)
          line.splice(column + 1, 0, line[column] === cell ? right : line[column])
      }
      break
    case 'columnLeft':
    case 'columnRight': {
      const at = action === 'columnLeft' ? column : column + width
      if (
        grid.some(
          (line) => line[at] && line[at] === line[at - 1] && layout.get(line[at])!.width >= 99
        )
      )
        return null
      for (const line of grid) {
        const source = line[column]
        const inside = line[at] && line[at] === line[at - 1]
        line.splice(at, 0, inside ? line[at] : emptyCell(source))
      }
      focus = grid[row][at]
      break
    }
  }
  // Markdown 仅首行是标题。向标题上方插行时将旧行移入正文，格子内容与引用一并保留。
  if (markdown && table.tHead && table.tHead.rows.length > 1) {
    const body = table.tBodies[0] ?? table.createTBody()
    while (table.tHead.rows.length > 1) {
      const row = table.tHead.rows[table.tHead.rows.length - 1]
      const line = grid[rows.indexOf(row)]
      body.insertBefore(row, body.firstChild)
      for (const cell of new Set(line)) {
        if (cell.tagName !== 'TH') continue
        const replacement = emptyCell(cell, true)
        replacement.replaceChildren(...cell.childNodes)
        if (focus === cell) focus = replacement
        for (const part of grid)
          for (let c = 0; c < part.length; c++) if (part[c] === cell) part[c] = replacement
      }
    }
  }
  paintGrid(rows, grid)
  return focus
}
