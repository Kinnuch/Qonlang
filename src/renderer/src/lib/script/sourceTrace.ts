import type { RuleEdit } from '$lib/engine/sca'

export interface SourceRange {
  start: number
  end: number
}
export interface ScriptGlyphSpan extends SourceRange {
  sourceRanges: SourceRange[]
  kind: 'mapped' | 'word' | 'manual' | 'inserted'
  reading?: string
}
export interface SentenceScriptTrace {
  text: string
  spans: ScriptGlyphSpan[]
}
interface Origin extends Pick<ScriptGlyphSpan, 'kind' | 'sourceRanges' | 'reading'> {
  rewritten?: boolean
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function merged(origins: Origin[]): Origin {
  const distinct = [...new Set(origins)]
  if (distinct.length === 1) return distinct[0]
  const intervals = distinct
    .flatMap((o) => o.sourceRanges)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const sourceRanges: SourceRange[] = []
  for (const range of intervals) {
    const tail = sourceRanges.at(-1)
    if (tail && range.start <= tail.end) tail.end = Math.max(tail.end, range.end)
    else sourceRanges.push({ ...range })
  }
  const kind = distinct.some((o) => o.kind === 'manual')
    ? 'manual'
    : distinct.some((o) => o.kind === 'word')
      ? 'word'
      : sourceRanges.length
        ? 'mapped'
        : 'inserted'
  return { kind, sourceRanges, rewritten: distinct.some((o) => o.rewritten) }
}

/** Origins are indexed in UTF-16, like the rule engine and DOM Range. Only the hover path
 * allocates them (also used for an unmatched source comma when punctuation rules are ambiguous). */
export class SourceText {
  constructor(
    readonly text: string,
    readonly origins: Origin[]
  ) {}

  static original(text: string, start = 0): SourceText {
    const origins: Origin[] = []
    for (const { segment, index } of graphemes.segment(text)) {
      const origin: Origin = {
        kind: 'mapped',
        sourceRanges: [{ start: start + index, end: start + index + segment.length }]
      }
      for (let i = 0; i < segment.length; i++) origins.push(origin)
    }
    return new SourceText(text, origins)
  }

  static fixed(text: string, origin: Origin): SourceText {
    return new SourceText(text, Array<Origin>(text.length).fill(origin))
  }

  static join(parts: SourceText[]): SourceText {
    return new SourceText(
      parts.map((p) => p.text).join(''),
      parts.flatMap((p) => p.origins)
    )
  }

  slice(start: number, end = this.text.length): SourceText {
    return new SourceText(this.text.slice(start, end), this.origins.slice(start, end))
  }

  substitute(out: string, reading?: string): SourceText {
    return SourceText.fixed(out, { ...merged(this.origins), rewritten: true, reading })
  }

  private replacement(edit: RuleEdit): SourceText {
    if (edit.pieces) return SourceText.join(edit.pieces.map((piece) => this.replacement(piece)))
    const old = this.slice(edit.start, edit.end)
    if (edit.operation === '2' && edit.out === old.text + old.text)
      return SourceText.join([old, old])
    else if (edit.operation === '\\' && edit.out === Array.from(old.text).reverse().join('')) {
      const parts: SourceText[] = []
      let end = old.text.length
      for (const ch of Array.from(edit.out)) {
        parts.push(old.slice(end - ch.length, end))
        end -= ch.length
      }
      return SourceText.join(parts)
    }
    return old.substitute(edit.out)
  }

  replace(edits: readonly RuleEdit[]): SourceText {
    const parts: SourceText[] = []
    let cursor = 0
    for (const edit of edits) {
      parts.push(this.slice(cursor, edit.start))
      parts.push(this.replacement(edit))
      cursor = edit.end
    }
    parts.push(this.slice(cursor))
    return SourceText.join(parts)
  }

  /** Most preprocessing is identity. For uninstrumented normalization and stress passes,
   * keep the common edges and group an ambiguous change under its actual source interval. */
  align(text: string): SourceText {
    if (text === this.text) return this
    // Stress assignment can add or relocate several marks in one pass. Each unchanged
    // segment keeps its own origin, even between two new marks.
    if (
      /[ˈˌ]/u.test(this.text + text) &&
      this.text.replace(/[ˈˌ]/gu, '') === text.replace(/[ˈˌ]/gu, '')
    ) {
      const pieces: SourceText[] = []
      let cursor = 0
      for (const ch of text) {
        if (ch === 'ˈ' || ch === 'ˌ') {
          if (this.text[cursor] === ch) {
            pieces.push(this.slice(cursor, cursor + 1))
            cursor++
          } else pieces.push(SourceText.fixed(ch, { kind: 'inserted', sourceRanges: [] }))
        } else {
          while (this.text[cursor] === 'ˈ' || this.text[cursor] === 'ˌ') cursor++
          pieces.push(this.slice(cursor, cursor + ch.length))
          cursor += ch.length
        }
      }
      return SourceText.join(pieces)
    }
    let a = 0,
      b = this.text.length,
      c = text.length
    while (a < b && a < c && text[a] === this.text[a]) a++
    while (b > a && c > a && text[c - 1] === this.text[b - 1]) {
      b--
      c--
    }
    return this.replace([{ start: a, end: b, out: text.slice(a, c) }])
  }

  filter(keep: (value: string, at: number) => boolean): SourceText {
    const pieces: SourceText[] = []
    let at = 0
    for (const ch of this.text) {
      if (keep(ch, at)) pieces.push(this.slice(at, at + ch.length))
      at += ch.length
    }
    return SourceText.join(pieces)
  }

  normalized(transform: (g: string) => string): SourceText {
    return SourceText.join(
      Array.from(graphemes.segment(this.text), ({ segment, index }) =>
        this.slice(index, index + segment.length).substitute(transform(segment))
      )
    )
  }

  result(): SentenceScriptTrace {
    const spans: ScriptGlyphSpan[] = []
    for (const { segment, index } of graphemes.segment(this.text)) {
      const end = index + segment.length
      const { kind, sourceRanges, reading } = merged(this.origins.slice(index, end))
      spans.push({ start: index, end, sourceRanges, kind, ...(reading && { reading }) })
    }
    return { text: this.text, spans }
  }
}
