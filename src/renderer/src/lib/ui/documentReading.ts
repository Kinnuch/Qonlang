import { originalDocumentText } from './documentScripts'
type Pane = 'visual' | 'preview' | 'source'
type Reading = {
  ratio: number
  left: number
  offset: number
  index?: number
  start?: number
  height?: number
}
const selector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dt,dd,caption,tr,figure,hr'
function blocks(pane: HTMLElement): HTMLElement[] {
  return [...pane.querySelectorAll<HTMLElement>('[data-doc-content] :is(' + selector + ')')].filter(
    (el) => !el.closest('[data-doc-token]') && el.getClientRects().length > 0
  )
}
function paneFor(id: string, mode: Pane): HTMLElement | null {
  const pane = document.querySelector<HTMLElement>('[data-working-scroll="docs-' + mode + '"]')
  return pane?.dataset.readerId === id ? pane : null
}
// 用同一套换行和字体度量源码的实际行框。长文按位置二分，只在切换视图时测量。
function withLines<T>(field: HTMLTextAreaElement, work: (top: (pos: number) => number) => T): T {
  const mirror = document.createElement('div'),
    style = getComputedStyle(field)
  for (const key of [
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'white-space',
    'tab-size',
    'overflow-wrap',
    'word-break',
    'text-indent',
    'direction',
    'padding'
  ])
    mirror.style.setProperty(key, style.getPropertyValue(key))
  Object.assign(mirror.style, {
    width: field.clientWidth + 'px',
    position: 'fixed',
    inset: '0 auto auto 0',
    visibility: 'hidden',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    margin: '0',
    border: '0'
  })
  const node = document.createTextNode(field.value + '\u200b')
  mirror.append(node)
  document.body.append(mirror)
  const range = new Range()
  try {
    return work((pos) => {
      const i = Math.max(0, Math.min(pos, field.value.length))
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      return range.getBoundingClientRect().top - mirror.getBoundingClientRect().top
    })
  } finally {
    mirror.remove()
  }
}
function findRaw(text: string, label: string, ratio: number): number | undefined {
  const sample = label.trim().slice(0, 70)
  if (!sample) return
  let hit = text.indexOf(sample),
    best = -1,
    dist = Infinity
  while (hit !== -1) {
    const d = Math.abs(hit - text.length * ratio)
    if (d < dist) {
      best = hit
      dist = d
    }
    hit = text.indexOf(sample, hit + sample.length)
  }
  return best < 0 ? undefined : best
}
function read(id: string, mode: Pane, source: string): Reading | undefined {
  const pane = paneFor(id, mode)
  if (!pane) return
  const ratio = pane.scrollTop / Math.max(1, pane.scrollHeight - pane.clientHeight)
  const point: Reading = { ratio, left: pane.scrollLeft, offset: 0 }
  if (pane.scrollTop < 1 || ratio > 0.9999) return point
  if (pane instanceof HTMLTextAreaElement) {
    if (source.length > 750000) return point
    return withLines(pane, (top) => {
      let lo = 0,
        hi = source.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (top(mid) < pane.scrollTop) lo = mid + 1
        else hi = mid
      }
      const from = source.slice(lo).search(/\S/)
      point.start = lo + Math.max(0, from)
      point.offset = top(point.start) - pane.scrollTop
      return point
    })
  }
  const list = blocks(pane),
    y = pane.getBoundingClientRect().top
  const index = list.findIndex(
    (el) =>
      el.getBoundingClientRect().bottom >= y + 3 &&
      el.getBoundingClientRect().top <= y + pane.clientHeight
  )
  if (index >= 0) {
    const target = list[index]
    point.index = index
    point.offset = target.getBoundingClientRect().top - y
    point.height = target.getBoundingClientRect().height
    point.start = findRaw(source, originalDocumentText(target), ratio)
  }
  return point
}
function restore(id: string, mode: Pane, source: string, point: Reading): void {
  const pane = paneFor(id, mode)
  if (!pane) return
  let top = point.ratio * (pane.scrollHeight - pane.clientHeight)
  if (pane instanceof HTMLTextAreaElement) {
    if (point.start != null && source.length <= 750000)
      top = withLines(pane, (y) => y(point.start!) - point.offset)
  } else if (point.index != null || point.start != null) {
    const list = blocks(pane)
    let el = point.index == null ? undefined : list[point.index]
    if (!el && point.start != null) {
      let dist = Infinity
      // 只向前搜索，重复段落优先指向对应的一处。
      let from = 0,
        misses = 0
      for (const item of list) {
        const label = originalDocumentText(item).trim().slice(0, 64)
        if (!label) continue
        const hit = source.indexOf(label, from)
        if (hit < 0) {
          if (++misses > 500) break
          continue
        }
        const d = Math.abs(hit - point.start)
        if (d < dist) {
          dist = d
          el = item
        }
        from = hit + label.length
        if (hit > point.start + 128) break
      }
    }
    if (el) {
      const box = el.getBoundingClientRect()
      const offset =
        point.offset < 0 && point.height ? (point.offset * box.height) / point.height : point.offset
      top = pane.scrollTop + box.top - pane.getBoundingClientRect().top - offset
    }
  }
  pane.scrollTop = top
  pane.scrollLeft = point.left
}
type Mode = 'edit' | 'split' | 'preview'
// 分栏两侧各自保留当前位置。新出现的一侧用原来最上方的可见段落作为参照。
export function transferReading(
  id: string,
  source: string,
  view: Mode,
  editor: 'source' | 'visual',
  next: Mode,
  newEditor: 'source' | 'visual'
): () => void {
  const preview = view === 'edit' ? undefined : read(id, 'preview', source)
  const edit = view === 'preview' ? undefined : read(id, editor, source)
  return () => {
    if (next !== 'edit' && (preview || edit)) restore(id, 'preview', source, (preview ?? edit)!)
    if (next !== 'preview' && (edit || preview)) restore(id, newEditor, source, (edit ?? preview)!)
  }
}
