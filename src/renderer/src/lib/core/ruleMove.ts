/** 规则源码仍是唯一真值；同时组连同边界整块移动，所有旧行号都有明确的新位置。 */
export function moveRuleBlock(
  text: string,
  from: number,
  end: number,
  before: number
): { text: string; lineMap: Map<number, number> } | null {
  const lines = text.split('\n')
  if (
    ![from, end, before].every(Number.isSafeInteger) ||
    from < 1 ||
    end < from ||
    end > lines.length ||
    before < 1 ||
    before > lines.length + 1 ||
    (before >= from && before <= end + 1)
  )
    return null
  const order = lines.map((_, i) => i + 1),
    count = end - from + 1,
    block = order.splice(from - 1, count),
    at = before > end ? before - 1 - count : before - 1
  order.splice(at, 0, ...block)
  return {
    text: order
      .map((line, index) => {
        const value =
          line < lines.length && lines[line - 1].endsWith('\r')
            ? lines[line - 1].slice(0, -1)
            : lines[line - 1]
        return (
          value + (index === lines.length - 1 ? '' : lines[index].endsWith('\r') ? '\r\n' : '\n')
        )
      })
      .join(''),
    lineMap: new Map(order.map((line, index) => [line, index + 1]))
  }
}

/** 每帧的滚动量；中心不滚动，越靠上下边缘越快，窗口外坐标不增加速度。 */
export function ruleEdgeScroll(y: number, top: number, bottom: number): number {
  if (![y, top, bottom].every(Number.isFinite) || bottom <= top) return 0
  const edge = Math.min(52, (bottom - top) / 3)
  if (y < top + edge) return -18 * Math.min(1, Math.max(0, (top + edge - y) / edge))
  if (y > bottom - edge) return 18 * Math.min(1, Math.max(0, (y - bottom + edge) / edge))
  return 0
}
