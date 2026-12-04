export function horizontalWheelDelta(
  event: Pick<WheelEvent, 'ctrlKey' | 'deltaX' | 'deltaY' | 'deltaMode' | 'defaultPrevented'>,
  width: number
): number | null {
  if (!event.ctrlKey || event.defaultPrevented) return null
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta || !Number.isFinite(delta)) return null
  return delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, width) : 1)
}
/** 多选时 Ctrl 仍留给纵向浏览；不能放任浏览器把它解释为页面缩放。 */
export function multiSelectWheelDelta(
  event: Parameters<typeof horizontalWheelDelta>[0],
  height: number,
  selected: boolean
): number | null {
  return selected ? horizontalWheelDelta(event, height) : null
}
/** 明确Ctrl才横移；缩放画布和已处理的滚轮事件有自己的上下文。 */
export function installCtrlHorizontalWheel(root: Document): () => void {
  const wheel = (event: WheelEvent): void => {
    if (
      !event.ctrlKey ||
      event.defaultPrevented ||
      !(event.target instanceof Element) ||
      event.target.closest('[data-wheel-zoom]')
    )
      return
    const selectedList = event.target.closest<HTMLElement>('[data-multiselect-active="true"]')
    if (selectedList) {
      const delta = multiSelectWheelDelta(event, selectedList.clientHeight, true)
      if (delta === null) return
      event.preventDefault()
      // 标记放在列表滚动区，避免内部横向表格抢走正在连续选择的滚轮。
      selectedList.scrollTop += delta
      return
    }
    for (let node: Element | null = event.target; node; node = node.parentElement) {
      if (!(node instanceof HTMLElement)) continue
      const style = getComputedStyle(node)
      if (!['auto', 'scroll'].includes(style.overflowX) || node.scrollWidth <= node.clientWidth + 1)
        continue
      const delta = horizontalWheelDelta(event, node.clientWidth)
      if (delta === null) return
      event.preventDefault()
      node.scrollLeft += delta
      return
    }
  }
  root.addEventListener('wheel', wheel, { passive: false })
  return () => root.removeEventListener('wheel', wheel)
}
