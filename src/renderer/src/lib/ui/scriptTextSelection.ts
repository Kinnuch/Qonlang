/** 布局节点的视觉顺序不改变源码顺序；选择只落在当前文字内时复制原字符。 */
export function copyScriptSelection(event: ClipboardEvent): void {
  const element = event.currentTarget
  const selection = window.getSelection()
  if (
    !(element instanceof HTMLElement) ||
    !selection ||
    !selection.rangeCount ||
    selection.isCollapsed ||
    !event.clipboardData
  )
    return
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return
  event.clipboardData.setData('text/plain', range.toString())
  event.preventDefault()
  event.stopPropagation()
}

/** 将来源标记的 UTF-16 区间映回排版后的真实文本节点。 */
export function scriptDomRange(node: HTMLElement, start: number, end: number): Range | null {
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  let at = 0,
    range: Range | undefined
  for (let item = walk.nextNode(); item; item = walk.nextNode()) {
    const length = (item as Text).length
    if (!range && at <= start && start < at + length) {
      range = document.createRange()
      range.setStart(item, start - at)
    }
    if (range && end <= at + length) {
      range.setEnd(item, end - at)
      return range
    }
    at += length
  }
  return null
}
