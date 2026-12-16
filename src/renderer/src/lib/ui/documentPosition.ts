import { restoreListViewPosition, type ListViewPosition } from './listViewPosition'

export interface DocumentPosition {
  preview?: ListViewPosition
  visual?: ListViewPosition
  source?: ListViewPosition
}

function paneFor(id: string, kind: keyof DocumentPosition): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const pane = document.querySelector<HTMLElement>(`[data-working-scroll="docs-${kind}"]`)
  return pane?.dataset.readerId === id ? pane : null
}

/** 页面可能多次引用同一词条。只在跳转时记录被点击的那一处，避免滚动时遍历整页。 */
function links(pane: HTMLElement, id: string): HTMLElement[] {
  return [...pane.querySelectorAll<HTMLElement>('[data-kind][data-id]')].filter(
    (item) => item.dataset.id === id
  )
}

function capturePane(pane: HTMLElement): ListViewPosition {
  const result: ListViewPosition = { top: pane.scrollTop, left: pane.scrollLeft }
  const link = document.activeElement?.closest<HTMLElement>('[data-kind][data-id]')
  if (link?.dataset.id && pane.contains(link)) {
    const bounds = pane.getBoundingClientRect(),
      rect = link.getBoundingClientRect()
    if (rect.bottom > bounds.top && rect.top < bounds.bottom)
      result.anchor = {
        id: link.dataset.id,
        occurrence: links(pane, link.dataset.id).indexOf(link),
        offset: rect.top - bounds.top
      }
  }
  return result
}

export function captureDocumentPosition(id: string): DocumentPosition | undefined {
  const preview = paneFor(id, 'preview'),
    visual = paneFor(id, 'visual'),
    source = paneFor(id, 'source')
  if (!preview && !visual && !source) return
  return {
    source: source ? capturePane(source) : undefined,
    preview: preview ? capturePane(preview) : undefined,
    visual: visual ? capturePane(visual) : undefined
  }
}

/** 先恢复滚动像素。若字体、列宽或上方的语料分析变化，按链接相对于视口的位置校正。 */
export function restoreDocumentPosition(id: string, reading: DocumentPosition): () => void {
  const stops: (() => void)[] = []
  for (const kind of ['preview', 'visual', 'source'] as const) {
    const pane = paneFor(id, kind),
      position = reading[kind]
    if (!position || !pane) continue
    const anchor = position.anchor
      ? links(pane, position.anchor.id)[position.anchor.occurrence ?? 0]
      : undefined
    stops.push(
      restoreListViewPosition(
        pane,
        position,
        () => pane.dataset.readerId === id,
        () => (anchor?.isConnected ? anchor : undefined)
      )
    )
  }
  return () => stops.forEach((stop) => stop())
}
