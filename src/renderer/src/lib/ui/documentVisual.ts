import { revealDocumentSource } from './documentScripts'
import { escapeDocumentText as escape } from '$lib/core/documentFormat'
import type { DocPage } from '$lib/core/model'
import type { MdOptions } from '$lib/core/markdown'
import { createDocumentTable, editDocumentTable } from '$lib/core/documentTable'
import { documentWebUrl, type DocumentTool } from '$lib/core/documentToolbar'
import { inlineStyle, formulaSource, type InsertCommand } from './documentSource'
import { VisualSource } from './documentVisualSource'

export interface VisualPosition {
  length: number
  top: number
  left: number
  start?: number[]
  end?: number[]
}
function boundary(root: HTMLElement, node: Node, offset: number): number[] {
  const steps = [offset]
  while (node !== root && node.parentNode) {
    steps.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node))
    node = node.parentNode
  }
  return steps
}
function resolveBoundary(root: HTMLElement, steps: number[]): [Node, number] | null {
  let node: Node = root
  for (const step of steps.slice(0, -1)) {
    if (!node.childNodes[step]) return null
    node = node.childNodes[step]
  }
  const offset = steps.at(-1)!
  if (offset > (node instanceof Text ? node.length : node.childNodes.length)) return null
  return [node, offset]
}

export interface VisualOptions {
  positions: Map<string, VisualPosition>
  page: DocPage
  markdown: string
  format: string
  lexemeCount?: number
  resolve: MdOptions['resolve']
  noteLabels?: MdOptions['noteLabels']
  change: (text: string) => void
  selection: (active: DocumentTool[], table: boolean) => void
  noteClick?: (e: MouseEvent) => boolean
  open?: (a: HTMLElement) => void
  key: (e: KeyboardEvent) => void
}

function elementOf(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement
}

function select(range: Range): void {
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function caret(node: Node, start = true): void {
  const range = new Range()
  range.selectNodeContents(node)
  range.collapse(start)
  select(range)
}

function selectedCells(range: Range): HTMLTableCellElement[] {
  const first = elementOf(range.startContainer)?.closest('th,td') as HTMLTableCellElement | null
  const table = first?.closest('table')
  if (!table || !first) return []
  if (range.collapsed) return [first]
  return [...table.querySelectorAll<HTMLTableCellElement>('td,th')].filter(
    (c) => c.closest('table') === table && range.intersectsNode(c)
  )
}

function styleRange(root: HTMLElement, range: Range, style: string): void {
  if (range.collapsed) {
    const span = document.createElement('span')
    span.setAttribute('style', style)
    span.setAttribute('data-doc-typing', '')
    span.append('\u200b')
    range.insertNode(span)
    caret(span.firstChild!, false)
    return
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: Text[] = []
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (!range.intersectsNode(text) || text.parentElement?.closest('[contenteditable="false"]'))
      continue
    parts.push(text)
  }
  const selected: Text[] = []
  for (const text of parts.reverse()) {
    const left = text === range.startContainer ? range.startOffset : 0
    const right = text === range.endContainer ? range.endOffset : text.length
    if (right <= left) continue
    if (right < text.length) text.splitText(right)
    const target = left ? text.splitText(left) : text
    const span = document.createElement('span')
    span.setAttribute('style', style)
    target.replaceWith(span)
    span.append(target)
    selected.unshift(target)
  }
  if (selected.length) {
    range.setStart(selected[0], 0)
    range.setEnd(selected.at(-1)!, selected.at(-1)!.length)
    select(range)
  }
}

/** 不在每次输入时重画编辑区，避免丢失中文输入法组合、原生撤销栈、选区和阅读位置。 */
export class VisualEditor {
  private source: VisualSource
  private saved: Range | null = null
  private last: string
  private options: VisualOptions
  private root: HTMLElement
  private pane: HTMLElement
  private anchorOffset: number | null = null
  private width = 0
  private resize = new ResizeObserver(() => {
    const width = this.pane.clientWidth
    if (this.width && width !== this.width && this.saved && this.anchorOffset !== null) {
      this.pane.scrollTop +=
        this.saved.getBoundingClientRect().top -
        this.pane.getBoundingClientRect().top -
        this.anchorOffset
    }
    this.width = width
    this.recordAnchor()
  })
  private recordAnchor = (): void => {
    const offset = this.saved
      ? this.saved.getBoundingClientRect().top - this.pane.getBoundingClientRect().top
      : -1
    this.anchorOffset = offset >= 0 && offset < this.pane.clientHeight ? offset : null
  }
  private recordPosition = (): void => {
    this.recordAnchor()
    this.store()
  }
  private store(): void {
    if (!this.pane.isConnected) return
    const positions = this.options.positions
    const pos: VisualPosition = {
      length: this.last.length,
      top: this.pane.scrollTop,
      left: this.pane.scrollLeft
    }
    if (this.saved && this.root.contains(this.saved.commonAncestorContainer)) {
      pos.start = boundary(this.root, this.saved.startContainer, this.saved.startOffset)
      pos.end = boundary(this.root, this.saved.endContainer, this.saved.endOffset)
    }
    positions.set(this.options.page.id, pos)
    if (positions.size > 256) positions.delete(positions.keys().next().value!)
  }
  private restore(options: VisualOptions): void {
    const pos = options.positions.get(options.page.id)
    this.pane.scrollTop = pos?.top ?? 0
    this.pane.scrollLeft = pos?.left ?? 0
    this.anchorOffset = null
    if (!pos?.start || !pos.end || pos.length !== options.markdown.length) return
    const start = resolveBoundary(this.root, pos.start),
      end = resolveBoundary(this.root, pos.end)
    if (!start || !end) return
    const range = new Range()
    range.setStart(...start)
    range.setEnd(...end)
    this.saved = range
    if (
      !range.collapsed &&
      !document.activeElement?.matches('input,textarea,[contenteditable=true]')
    ) {
      select(range)
      this.pane.scrollTop = pos.top
      this.pane.scrollLeft = pos.left
    }
    options.selection([], !!selectedCells(range).length)
    this.recordAnchor()
  }

  constructor(root: HTMLElement, options: VisualOptions) {
    this.root = root
    this.pane = root.parentElement!
    this.options = options
    this.last = options.markdown
    this.source = new VisualSource(root, options.page, {
      resolve: options.resolve,
      noteLabels: options.noteLabels
    })
    this.restore(options)
    this.resize.observe(this.pane)
    this.pane.addEventListener('scroll', this.recordPosition)
    root.addEventListener('input', this.input)
    root.addEventListener('paste', this.paste)
    root.addEventListener('drop', this.prevent)
    root.addEventListener('dragstart', this.prevent)
    root.addEventListener('pointerdown', this.pointerDown)
    root.addEventListener('pointermove', this.pointerMove)
    root.addEventListener('click', this.click)
    root.addEventListener('keydown', this.key)
    document.addEventListener('selectionchange', this.remember)
  }
  update(options: VisualOptions): void {
    if (
      this.last !== options.markdown ||
      this.options.format !== options.format ||
      this.options.noteLabels?.footnote !== options.noteLabels?.footnote ||
      this.options.noteLabels?.sidenote !== options.noteLabels?.sidenote ||
      this.options.page.id !== options.page.id
    ) {
      const same = options.page.id === this.options.page.id
      if (!same) this.store()
      const pane = this.root.parentElement!
      const top = same ? pane.scrollTop : 0
      this.saved = null
      this.last = options.markdown
      this.source = new VisualSource(this.root, options.page, {
        resolve: options.resolve,
        noteLabels: options.noteLabels
      })
      pane.scrollTop = top
      options.selection([], false)
      if (!same) this.restore(options)
    } else if (this.options.lexemeCount !== options.lexemeCount) {
      this.source.refreshWordLinks(this.root, options.resolve)
    }
    this.options = options
  }
  destroy(): void {
    const root = this.root
    this.store()
    this.resize.disconnect()
    this.pane.removeEventListener('scroll', this.recordPosition)
    root.removeEventListener('input', this.input)
    root.removeEventListener('paste', this.paste)
    root.removeEventListener('drop', this.prevent)
    root.removeEventListener('dragstart', this.prevent)
    root.removeEventListener('pointerdown', this.pointerDown)
    root.removeEventListener('pointermove', this.pointerMove)
    root.removeEventListener('click', this.click)
    root.removeEventListener('keydown', this.key)
    document.removeEventListener('selectionchange', this.remember)
  }
  private prevent = (event: Event): void => event.preventDefault()
  // 受保护的项目引用设置了 user-select: all。单击也会选中整块，不能仅凭选区判断用户在拖选。
  private press: { x: number; y: number; dragged: boolean } | null = null
  private pointerDown = (e: PointerEvent): void => {
    this.press = e.button === 0 ? { x: e.clientX, y: e.clientY, dragged: false } : null
  }
  private pointerMove = (e: PointerEvent): void => {
    if (
      this.press &&
      e.buttons & 1 &&
      Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 4
    )
      this.press.dragged = true
  }
  private click = (event: MouseEvent): void => {
    const press = this.press
    this.press = null
    if (
      event.detail &&
      press &&
      (press.dragged || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4)
    ) {
      event.preventDefault()
      return
    }
    if (!(event.target instanceof Element) || event.defaultPrevented) return
    if (this.options.noteClick?.(event)) return
    const a = event.target.closest<HTMLElement>('[data-kind][data-id],a[href]')
    if (!a) return
    event.preventDefault()
    const selection = this.root.ownerDocument.getSelection()
    if (event.button !== 0 || event.shiftKey || event.altKey || event.detail > 1) return
    if (
      event.detail &&
      !a.closest('[data-doc-token]') &&
      selection?.rangeCount &&
      !selection.isCollapsed &&
      selection.getRangeAt(0).intersectsNode(a)
    )
      return
    this.options.open?.(a)
  }
  private paste = (event: ClipboardEvent): void => {
    event.preventDefault()
    const text = event.clipboardData?.getData('text/plain')
    if (text && this.root.isContentEditable) document.execCommand('insertText', false, text)
  }
  private key = (e: KeyboardEvent): void => {
    if (e.isComposing) return
    if (
      (e.key === 'Enter' || e.key === ' ') &&
      e.target instanceof HTMLElement &&
      e.target.matches('[data-note-kind]')
    ) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) e.target.click()
      return
    }
    if (e.key === 'Tab' && this.saved) {
      const cell = selectedCells(this.saved)[0]
      if (cell) {
        const cells = [...cell.closest('table')!.querySelectorAll('td,th')]
        const next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)]
        if (next) {
          e.preventDefault()
          caret(next)
          return
        }
      }
    }
    this.options.key(e)
  }
  private input = (): void => {
    if (!this.root.isContentEditable) return
    const next = this.source.read(this.root)
    if (next !== this.last) {
      this.last = next
      this.options.change(next)
    }
  }
  remember = (): void => {
    const selection = document.getSelection()
    if (!selection?.rangeCount) return
    const range = selection.getRangeAt(0)
    if (!this.root.contains(range.commonAncestorContainer)) return
    // 换页时浏览器有时仍报告上一条选区的粗体状态，以实际所在元素为准。
    this.saved = range.cloneRange()
    this.recordPosition()
    const element = elementOf(range.startContainer)
    const active: DocumentTool[] = []
    for (const [tool, cmd] of [
      ['bold', 'bold'],
      ['italic', 'italic'],
      ['sup', 'superscript'],
      ['sub', 'subscript'],
      ['ol', 'insertOrderedList'],
      ['ul', 'insertUnorderedList']
    ] as const) {
      if (document.activeElement === this.root && document.queryCommandState(cmd)) active.push(tool)
    }
    if (element?.closest('pre')) active.push('code')
    if (element?.closest('h1,h2,h3,h4,h5,h6')) active.push('heading')
    this.options.selection(active, !!element?.closest('th,td'))
  }
  execute(command: InsertCommand): boolean {
    const root = this.root
    if (!root.isContentEditable) return false
    const pane = root.parentElement!
    const top = pane.scrollTop,
      left = pane.scrollLeft
    revealDocumentSource(root, this.saved)
    const saved = this.saved?.cloneRange()
    root.focus({ preventScroll: true })
    if (saved && root.contains(saved.commonAncestorContainer)) select(saved)
    else caret(root)
    const range = document.getSelection()!.getRangeAt(0)
    if (command.kind === 'insert' && command.beforeSelection) range.collapse(true)
    if (command.kind === 'insert' && command.afterSelection) range.collapse(false)
    const style = inlineStyle(command)
    const previous = root.innerHTML
    const exec = (cmd: string, value = ''): boolean => document.execCommand(cmd, false, value)
    try {
      if (style) styleRange(root, range, style)
      else
        switch (command.kind) {
          case 'bold':
          case 'italic':
            exec(command.kind)
            break
          case 'sup':
          case 'sub':
            exec(command.kind === 'sup' ? 'superscript' : 'subscript')
            break
          case 'ul':
          case 'ol':
            exec(command.kind === 'ul' ? 'insertUnorderedList' : 'insertOrderedList')
            break
          case 'heading':
          case 'code': {
            const tag = command.kind === 'heading' ? 'h' + command.level : 'pre'
            exec('formatBlock', elementOf(range.startContainer)?.closest(tag) ? 'p' : tag)
            break
          }
          case 'url': {
            const url = documentWebUrl(command.url)
            if (!url) return false
            if (!command.text && !range.collapsed) exec('createLink', url)
            else
              exec(
                'insertHTML',
                '<a href="' + escape(url) + '">' + escape(command.text || url) + '</a>'
              )
            break
          }
          case 'table': {
            const markup = createDocumentTable(command)
            const html =
              this.options.format === 'markdown'
                ? markup.replaceAll('style="border:none"', 'style="border-style:none"')
                : markup
            if (!html) return false
            // 在现有表格内选择「新建表格」时另起一张，避免生成管道语法不能表示的嵌套表。
            const outer = elementOf(range.startContainer)?.closest('table')
            if (outer && this.options.format === 'markdown') {
              range.setStartAfter(outer)
              range.collapse(true)
              select(range)
            }
            const previous = new Set(root.querySelectorAll('table'))
            exec('insertHTML', html)
            const table = [...root.querySelectorAll('table')].find((item) => !previous.has(item))
            if (!table) return false
            if (!table.nextSibling) {
              const p = document.createElement('p')
              p.append(document.createElement('br'))
              table.after(p)
            }
            caret(table.rows[0].cells[0])
            break
          }
          case 'tableEdit': {
            const cells = selectedCells(range)
            const table = cells[0]?.closest('table')
            if (!table) return false
            const result = editDocumentTable(
              table,
              cells,
              command.action,
              this.options.format === 'markdown'
            )
            if (!result) return false
            caret(result)
            break
          }
          case 'insert':
          case 'formula': {
            const raw = command.kind === 'formula' ? formulaSource(command.value) : command.value
            const rendered = this.source.fragment(raw, {
              resolve: this.options.resolve,
              noteLabels: this.options.noteLabels
            })
            if (!rendered) return false
            // 浏览器有时把位于段首的不可编辑标记抬到段落外。留在同一行才能准确返回，且不多出空段。
            const block = elementOf(range.startContainer)?.closest(
              'p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote'
            )
            const marker =
              command.kind === 'insert' &&
              command.beforeSelection &&
              rendered.includes('data-qon-bookmark')
            exec('insertHTML', rendered)
            if (marker && block?.isConnected) {
              const previous = block.previousElementSibling
              if (
                previous?.hasAttribute('data-qon-bookmark') &&
                rendered.includes(
                  'data-doc-anchor="' + previous.getAttribute('data-doc-anchor') + '"'
                )
              ) {
                block.prepend(previous)
                const after = new Range()
                after.setStartAfter(previous)
                after.collapse(true)
                select(after)
              }
            }
            break
          }
        }
      if (previous !== root.innerHTML) this.input()
      this.remember()
      if (command.kind === 'font')
        root.dispatchEvent(
          new CustomEvent('document-font-applied', { bubbles: true, detail: this.saved })
        )
      return true
    } finally {
      pane.scrollTop = top
      pane.scrollLeft = left
    }
  }
}
