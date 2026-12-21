import { originalDocumentRange, originalDocumentText } from './documentScripts'
import { lookupDocumentSelection } from '$lib/core/documentSelection'
import type { Id, Project } from '$lib/core/model'
import { collectEvidence } from '$lib/engine/gloss/candidates'
import { WordResolver } from '$lib/engine/gloss/resolve'
import { wordHover } from '$lib/state/wordHover.svelte'
import { showTokenHover } from './showTokenHover'

export interface DocumentWordRequest {
  project: Project
  docId: Id
  languageId: Id
  word: string
  complete: (lexemeId?: Id) => void
}
interface Context {
  oncreate?: (request: DocumentWordRequest) => void
  project: Project
  languageId: Id | null | undefined
  revision: string
  docId: Id
  enabled: boolean
}
interface PickedText {
  origin: Element
  lineStart?: number
  text: string
  start: number
  end: number
  anchor: () => DOMRect | null
  link?: HTMLElement
}

function visibleAnchor(range: Range, pane: HTMLElement, backwards: boolean): DOMRect | null {
  const bounds = pane.getBoundingClientRect()
  const rects = Array.from(range.getClientRects())
  if (!backwards) rects.reverse()
  for (const rect of rects) {
    const left = Math.max(0, bounds.left, rect.left),
      right = Math.min(innerWidth, bounds.right, rect.right)
    const top = Math.max(0, bounds.top, rect.top),
      bottom = Math.min(innerHeight, bounds.bottom, rect.bottom)
    if (right > left && bottom > top) return new DOMRect(left, top, right - left, bottom - top)
  }
  return null
}

/** 原生 textarea 不提供选区矩形。在屏外排版同样宽的文字，再换算到当前滚动位置。 */
function sourceAnchor(
  field: HTMLTextAreaElement,
  start = field.selectionStart,
  end = field.selectionEnd
): DOMRect | null {
  const doc = field.ownerDocument
  const mirror = doc.createElement('div')
  const css = getComputedStyle(field)
  for (const property of [
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'font-stretch',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'text-indent',
    'text-align',
    'text-transform',
    'direction',
    'tab-size',
    'white-space',
    'overflow-wrap',
    'word-break',
    'padding-top',
    'padding-bottom',
    'padding-left',
    'padding-right'
  ]) {
    mirror.style.setProperty(property, css.getPropertyValue(property))
  }
  const bounds = field.getBoundingClientRect()
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    pointerEvents: 'none',
    margin: '0',
    border: '0',
    boxSizing: 'border-box',
    width: field.clientWidth + 'px',
    left: bounds.left + field.clientLeft - field.scrollLeft + 'px',
    top: bounds.top + field.clientTop - field.scrollTop + 'px'
  })
  mirror.setAttribute('aria-hidden', 'true')
  const lineEnd = field.value.indexOf('\n', end)
  const content = doc.createTextNode(field.value.slice(0, lineEnd < 0 ? undefined : lineEnd))
  mirror.append(content)
  doc.body.append(mirror)
  try {
    const range = doc.createRange()
    range.setStart(content, start)
    range.setEnd(content, end)
    return visibleAnchor(range, field, field.selectionDirection === 'backward')
  } finally {
    mirror.remove()
  }
}

// textarea 在行末空白处也会把插入点放到链接旁。只跟随鼠标实际点中的那个字符。
export function sourceCharacterAt(
  field: HTMLTextAreaElement,
  event: MouseEvent
): number | undefined {
  if (field.selectionStart !== field.selectionEnd) return
  for (const i of [field.selectionStart, field.selectionStart - 1]) {
    if (i < 0 || i >= field.value.length || /\s/.test(field.value[i])) continue
    const rect = sourceAnchor(field, i, i + 1)
    if (
      rect &&
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    )
      return i
  }
  return
}

function selectionIn(node: HTMLElement): PickedText | null {
  const doc = node.ownerDocument
  const field = doc.activeElement
  if (
    field instanceof HTMLTextAreaElement &&
    field.matches('[data-document-source]') &&
    node.contains(field)
  ) {
    const start = field.selectionStart,
      end = field.selectionEnd
    if (start === end) return null
    const lineStart = field.value.slice(0, start).lastIndexOf('\n') + 1
    const lineEnd = field.value.indexOf('\n', end)
    return {
      origin: field,
      lineStart,
      text: field.value.slice(lineStart, lineEnd < 0 ? undefined : lineEnd),
      start: start - lineStart,
      end: end - lineStart,
      anchor: () => sourceAnchor(field)
    }
  }
  const selection = doc.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null
  const range = selection.getRangeAt(0)
  const startNode = range.startContainer
  const preview = (
    startNode instanceof Element ? startNode : startNode.parentElement
  )?.closest<HTMLElement>('[data-tour="docs-preview"], .visual-editor')
  if (!preview || !node.contains(preview)) return null
  if (!preview.contains(range.startContainer) || !preview.contains(range.endContainer)) return null
  const common = range.commonAncestorContainer
  const element = common instanceof Element ? common : common.parentElement
  const blockOf = (boundary: Node): Element | null => {
    const parent = boundary instanceof Element ? boundary : boundary.parentElement
    return parent?.closest('p,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,blockquote,div') ?? null
  }
  const block = blockOf(range.startContainer)
  if (!block || !preview.contains(block) || block !== blockOf(range.endContainer)) return null
  if (
    common.nodeType !== Node.TEXT_NODE &&
    [...block.querySelectorAll('br')].some((br) => range.intersectsNode(br))
  )
    return null
  const mapped = !!block.querySelector('[data-qon-script-source]')
  const value = mapped ? originalDocumentRange(range) : range.toString()
  if (!value.trim()) return null
  const before = doc.createRange()
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  const start = mapped ? originalDocumentRange(before).length : before.toString().length
  const backwards =
    selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset
  const link = element?.closest<HTMLElement>('[data-kind][data-id],[data-doc-missing-word]')
  return {
    origin: block,
    text: mapped ? originalDocumentText(block) : (block.textContent ?? ''),
    start,
    end: start + value.length,
    anchor: () =>
      visibleAnchor(range, preview.closest<HTMLElement>('.visual-pane') ?? preview, backwards),
    link: link && originalDocumentText(link).trim() === value.trim() ? link : undefined
  }
}

// 新增表单会临时接管焦点，预览也可能因为词库变动而重绘。只恢复相同页面的原选区。
function saveLookupSelection(node: HTMLElement): () => void {
  const doc = node.ownerDocument
  const active = doc.activeElement
  if (
    active instanceof HTMLTextAreaElement &&
    node.contains(active) &&
    active.matches('[data-document-source]')
  ) {
    const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft, value } =
      active
    return () => {
      if (!active.isConnected || active.value !== value) return
      active.focus({ preventScroll: true })
      active.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      active.scrollTop = scrollTop
      active.scrollLeft = scrollLeft
    }
  }
  const sel = doc.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return () => {}
  const range = sel.getRangeAt(0)
  const el = range.commonAncestorContainer
  const pane = (el instanceof Element ? el : el.parentElement)?.closest<HTMLElement>(
    '[data-tour="docs-preview"],.visual-editor'
  )
  if (!pane || !node.contains(pane)) return () => {}
  const before = doc.createRange()
  before.selectNodeContents(pane)
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length,
    text = range.toString(),
    end = start + text.length
  const reverse = sel.focusNode === range.startContainer && sel.focusOffset === range.startOffset
  return () => {
    if (!pane.isConnected || !text || pane.textContent?.slice(start, end) !== text) return
    const walker = doc.createTreeWalker(pane, NodeFilter.SHOW_TEXT)
    let at = 0,
      from: Node | null = null,
      offset = 0
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const next = at + (n.nodeValue?.length ?? 0)
      if (!from && start < next) {
        from = n
        offset = start - at
      }
      if (from && end <= next) {
        if (pane.isContentEditable) pane.focus({ preventScroll: true })
        if (reverse) sel.setBaseAndExtent(n, end - at, from, offset)
        else sel.setBaseAndExtent(from, offset, n, end - at)
        return
      }
      at = next
    }
  }
}

export function documentSelectionLookup(
  node: HTMLElement,
  initial: Context
): { update: (next: Context) => void; destroy: () => void } {
  let ctx = initial,
    frame = 0,
    selecting = false,
    inCard = false
  let last: PickedText | null = null
  let creating = false
  let alive = true
  let resolver: WordResolver | null = null
  const doc = node.ownerDocument
  // 嵌入词已有唯一目标，无需划词或猜测词形。普通正文仍依照划词查询设置。
  let hovered: HTMLElement | null = null,
    ownsHover = false
  const clearHover = (): void => {
    if (ownsHover) wordHover.hide(true)
    hovered = null
    ownsHover = false
  }
  function createAction(): ((word: string, rect: DOMRect) => void) | null {
    const { languageId, project, docId, oncreate } = ctx
    if (!oncreate || !languageId || project.meta.readOnly) return null
    return (word, rect) => {
      if (
        creating ||
        !alive ||
        ctx.project !== project ||
        ctx.docId !== docId ||
        ctx.languageId !== languageId ||
        project.meta.readOnly
      )
        return
      const restore = saveLookupSelection(node)
      creating = true
      wordHover.hide(true)
      hovered = null
      last = null
      oncreate({
        project,
        docId,
        languageId,
        word,
        complete: (id) => {
          requestAnimationFrame(() => {
            creating = false
            inCard = false
            if (!alive || !node.isConnected || ctx.project !== project || ctx.docId !== docId)
              return
            restore()
            last = selectionIn(node)
            if (id && project.lexemes.some((l) => l.id === id)) {
              ownsHover = true
              wordHover.show(id, last?.anchor() ?? rect)
            } else if (last) {
              last = null
              queue()
            }
          })
        }
      })
    }
  }
  const over = (event: MouseEvent): void => {
    if (creating || event.buttons || selecting || last || !(event.target instanceof Element)) return
    const link = event.target.closest<HTMLElement>(
      '[data-doc-word],[data-doc-missing-word],.wl[data-kind="lexeme"][data-id]'
    )
    if (!link || link === hovered || !node.contains(link)) return
    if (link.dataset.docMissingWord) {
      hovered = link
      ownsHover = true
      wordHover.showMissing(
        link.dataset.docMissingWord,
        null,
        link.getBoundingClientRect(),
        [],
        null,
        true,
        createAction()
      )
      return
    }
    if (!link.dataset.id) return
    const { kind, id } = link.dataset
    if (kind !== 'lexeme' && kind !== 'morpheme') return
    hovered = link
    ownsHover = true
    const rect = link.getBoundingClientRect()
    if (kind === 'lexeme') wordHover.show(id, rect, [], null, true)
    else wordHover.showMorpheme(id, rect, [], null, true)
  }
  const out = (event: MouseEvent): void => {
    if (!hovered || (event.relatedTarget instanceof Node && hovered.contains(event.relatedTarget)))
      return
    hovered = null
    wordHover.hide()
  }
  const close = (): void => {
    if (last) wordHover.hide(true)
    last = null
  }
  const read = (): void => {
    frame = 0
    if (!ctx.enabled || selecting || inCard || creating) return
    const picked = selectionIn(node)
    if (!picked) return close()
    const same =
      last &&
      last.origin === picked.origin &&
      last.lineStart === picked.lineStart &&
      last.start === picked.start &&
      last.end === picked.end &&
      last.text === picked.text
    if (same) {
      if (wordHover.rect) {
        const anchor = picked.anchor()
        if (anchor) wordHover.rect = anchor
        else close()
      }
      return
    }
    close()
    const language = ctx.languageId
    const direct = picked.link?.dataset
    if (direct?.docMissingWord) {
      const rect = picked.anchor()
      if (!rect) return
      last = picked
      wordHover.showMissing(direct.docMissingWord, null, rect, [], null, false, createAction())
      return
    }
    if (direct && (direct.kind === 'lexeme' || direct.kind === 'morpheme') && direct.id) {
      const rect = picked.anchor()
      if (!rect) return
      last = picked
      if (direct.kind === 'lexeme') wordHover.show(direct.id, rect)
      else wordHover.showMorpheme(direct.id, rect)
      return
    }
    if (!language) return
    const hit = lookupDocumentSelection(
      ctx.project,
      language,
      picked.text,
      picked.start,
      picked.end
    )
    if (!hit) return
    const rect = picked.anchor()
    if (!rect) return
    last = picked
    if (!resolver) {
      let evidence: ReturnType<typeof collectEvidence> | undefined
      resolver = new WordResolver(
        ctx.project,
        language,
        () => (evidence ??= collectEvidence(ctx.project.sentences, language))
      )
    }
    showTokenHover(resolver, hit.sentence, hit.token, rect, null, null, false, createAction())
  }
  const queue = (): void => {
    if (ctx.enabled && !frame && !selecting && !inCard && !creating)
      frame = requestAnimationFrame(read)
  }
  const down = (event: PointerEvent): void => {
    inCard = event.target instanceof Element && !!event.target.closest('[data-word-popover]')
    if (inCard) return
    selecting = event.target instanceof Node && node.contains(event.target)
    clearHover()
    close()
  }
  const finish = (): void => {
    if (!selecting) return
    selecting = false
    queue()
  }
  const scroll = (): void => {
    if (last) queue()
  }
  const focus = (): void => {
    inCard = false
    queue()
  }
  doc.addEventListener('pointerdown', down, true)
  doc.addEventListener('pointerup', finish, true)
  doc.addEventListener('pointercancel', finish, true)
  doc.addEventListener('selectionchange', queue)
  node.addEventListener('mouseover', over)
  node.addEventListener('mouseout', out)
  node.addEventListener('focusin', focus)
  node.addEventListener('select', queue, true)
  node.addEventListener('keyup', queue)
  node.addEventListener('scroll', scroll, true)
  window.addEventListener('resize', scroll)
  return {
    update(next) {
      if (ctx.docId !== next.docId || ctx.project !== next.project) clearHover()
      if (
        ctx.docId !== next.docId ||
        ctx.project !== next.project ||
        ctx.languageId !== next.languageId ||
        ctx.revision !== next.revision ||
        !next.enabled
      ) {
        close()
        resolver = null
      }
      ctx = next
      queue()
    },
    destroy() {
      alive = false
      cancelAnimationFrame(frame)
      clearHover()
      close()
      doc.removeEventListener('pointerdown', down, true)
      doc.removeEventListener('pointerup', finish, true)
      doc.removeEventListener('pointercancel', finish, true)
      doc.removeEventListener('selectionchange', queue)
      node.removeEventListener('mouseover', over)
      node.removeEventListener('mouseout', out)
      node.removeEventListener('focusin', focus)
      node.removeEventListener('select', queue, true)
      node.removeEventListener('keyup', queue)
      node.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', scroll)
    }
  }
}
