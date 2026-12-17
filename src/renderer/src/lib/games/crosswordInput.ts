/** 填字界面与离线网页共用。导出时整个函数内联，不能引用模块中的其他变量。 */
export function bindCrosswordInput(
  board: HTMLElement,
  grid: readonly (readonly (string | null)[])[],
  onWrite: (row: number, col: number, value: string) => void
): () => void {
  type Cell = HTMLInputElement
  type Word = { clue: HTMLButtonElement; cells: Cell[]; down: boolean }
  const controller = new AbortController()
  const opts = { signal: controller.signal }
  const cells = new Map<string, Cell>()
  const paths = new Map<Cell, Word[]>()
  let active: Word | undefined
  let composition: Cell | undefined
  let repeatClick = false
  const locate = (r: number, c: number): Cell | undefined => cells.get(r + ',' + c)
  for (const cell of board.querySelectorAll<Cell>('input[data-r][data-c]')) {
    cells.set(cell.dataset.r + ',' + cell.dataset.c, cell)
    paths.set(cell, [])
  }
  const activate = (word: Word): void => {
    if (word === active) return
    for (const entry of [active, word]) {
      if (!entry) continue
      const current = entry === word
      entry.clue.setAttribute('aria-pressed', String(current))
      for (const input of entry.cells) input.toggleAttribute('data-current-word', current)
    }
    active = word
  }
  const focus = (input: Cell): void => {
    input.focus()
    input.select()
  }
  for (const clue of board.querySelectorAll<HTMLButtonElement>('button[data-dir]')) {
    const { r, c, dir, size } = clue.dataset
    const down = dir === 'down'
    const word: Word = { clue, down, cells: [] }
    for (let i = 0; i < Number(size); i++) {
      const cell = locate(Number(r) + (down ? i : 0), Number(c) + (down ? 0 : i))
      if (!cell) break
      word.cells.push(cell)
      paths.get(cell)?.push(word)
    }
    clue.addEventListener(
      'click',
      () => {
        if (!word.cells.length) return
        activate(word)
        focus(word.cells[0])
      },
      opts
    )
  }
  const choose = (cell: Cell, flip = false): void => {
    const words = paths.get(cell)!
    if (!words.length) return
    const candidate = flip ? words.find((w) => w !== active) : words.find((w) => w === active)
    activate(candidate ?? words[0])
  }
  const write = (cell: Cell, text: string): void => {
    cell.value = text
    cell.classList.remove('ok', 'bad')
    onWrite(Number(cell.dataset.r), Number(cell.dataset.c), text)
  }
  // 按格内字母的码点数接收多合字母，不用 UTF-16 长度截断。输入法一次提交或粘贴
  // 多个字母时只沿所选的词前进，不会串到下一行或相交的另一题。
  const commit = (start: Cell): void => {
    choose(start)
    if (!active) return
    const chars = Array.from(start.value.normalize('NFC').replace(/\s/gu, ''))
    if (!chars.length) {
      write(start, '')
      return
    }
    let pos = 0
    const line = active.cells
    for (let i = line.indexOf(start); i >= 0 && i < line.length; i++) {
      const cell = line[i]
      const expected = grid[Number(cell.dataset.r)][Number(cell.dataset.c)]!
      const width = Array.from(expected.normalize('NFC')).length
      const part = chars.slice(pos, pos + width)
      pos += part.length
      const text = part.join('')
      // 若工程中存的是分解形式，判题时仍须使用原来的编码方式。
      const decomposed = expected !== expected.normalize('NFC')
      write(cell, decomposed ? text.normalize('NFD') : text)
      if (part.length < width) {
        cell.focus()
        cell.setSelectionRange(text.length, text.length)
        return
      }
      if (pos === chars.length || i + 1 === line.length) {
        focus(line[i + 1] ?? cell)
        return
      }
    }
  }
  for (const cell of cells.values()) {
    cell.addEventListener(
      'pointerdown',
      () => {
        repeatClick = board.ownerDocument.activeElement === cell
      },
      opts
    )
    cell.addEventListener(
      'focus',
      () => {
        choose(cell)
        cell.select()
      },
      opts
    )
    cell.addEventListener(
      'click',
      () => {
        choose(cell, repeatClick)
        repeatClick = false
        cell.select()
      },
      opts
    )
    cell.addEventListener(
      'compositionstart',
      () => {
        composition = cell
      },
      opts
    )
    cell.addEventListener(
      'compositionend',
      () => {
        composition = undefined
        commit(cell)
      },
      opts
    )
    cell.addEventListener(
      'input',
      (e) => {
        if (composition === cell || (e as InputEvent).isComposing) return
        commit(cell)
      },
      opts
    )
    cell.addEventListener(
      'keydown',
      (e) => {
        if (
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.isComposing ||
          e.keyCode === 229 ||
          composition === cell
        )
          return
        if (e.key === ' ') {
          e.preventDefault()
          if (!e.repeat) choose(cell, true)
          return
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault()
          const previous = active?.cells[active.cells.indexOf(cell) - 1]
          const target = e.key === 'Backspace' && !cell.value && previous ? previous : cell
          write(target, '')
          focus(target)
          return
        }
        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
        const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
        if (!dx && !dy) return
        e.preventDefault()
        const target = locate(Number(cell.dataset.r) + dy, Number(cell.dataset.c) + dx)
        const word = paths.get(cell)?.find((w) => w.down === !!dy)
        if (word) activate(word)
        if (target) focus(target)
      },
      opts
    )
  }
  const first = board.querySelector<Cell>('input[data-r]')
  if (first) first.focus({ preventScroll: true })
  return () => {
    controller.abort()
    // 切换题量和再来一局时，行列相同的格子与线索可能被复用。
    active?.clue.setAttribute('aria-pressed', 'false')
    for (const cell of active?.cells ?? []) cell.removeAttribute('data-current-word')
  }
}
