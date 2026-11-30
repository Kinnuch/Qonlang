import type { SentenceScriptTrace, ScriptGlyphSpan } from '$lib/script/lexiconScript'

export interface SourceHintSpan extends ScriptGlyphSpan {
  fragments: string[]
}
const integer = (value: number): boolean => Number.isSafeInteger(value) && value >= 0
const boundary = (text: string, at: number): boolean =>
  !(
    at > 0 &&
    at < text.length &&
    /[\uD800-\uDBFF]/u.test(text[at - 1]) &&
    /[\uDC00-\uDFFF]/u.test(text[at])
  )

/** 只核验追踪结果，不根据字符数推测来源；DOM Range 与追踪均用UTF-16偏移。 */
export function sourceHintSpans(
  trace: SentenceScriptTrace,
  text: string,
  source: string
): SourceHintSpan[] {
  if (trace.text !== text) return []
  const out: SourceHintSpan[] = []
  let previous = 0
  for (const span of trace.spans) {
    if (
      !integer(span.start) ||
      !integer(span.end) ||
      span.start < previous ||
      span.start >= span.end ||
      span.end > text.length ||
      !boundary(text, span.start) ||
      !boundary(text, span.end)
    )
      return []
    previous = span.end
    if (/^\s+$/u.test(text.slice(span.start, span.end))) continue
    const fragments: string[] = [],
      seen = new Set<string>()
    for (const range of span.sourceRanges) {
      if (
        !integer(range.start) ||
        !integer(range.end) ||
        range.end < range.start ||
        range.end > source.length ||
        !boundary(source, range.start) ||
        !boundary(source, range.end)
      )
        continue
      const key = range.start + ':' + range.end
      if (!seen.has(key) && range.end > range.start)
        fragments.push(source.slice(range.start, range.end))
      seen.add(key)
    }
    out.push({ ...span, fragments })
  }
  return out
}

/** 光标落在字素末端时仍允许调用方检查相邻两项的实际Range矩形。 */
export function sourceHintIndex(spans: readonly SourceHintSpan[], offset: number): number {
  if (!spans.length || !Number.isFinite(offset)) return -1
  let low = 0,
    high = spans.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (spans[middle].start <= offset) low = middle + 1
    else high = middle
  }
  return Math.max(0, low - 1)
}

export function sourceHintStep(
  key: string,
  vertical: boolean,
  rtl: boolean
): number | 'first' | 'last' | null {
  if (key === 'Home') return 'first'
  if (key === 'End') return 'last'
  if (vertical) return key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : null
  return key === 'ArrowRight' ? (rtl ? -1 : 1) : key === 'ArrowLeft' ? (rtl ? 1 : -1) : null
}
