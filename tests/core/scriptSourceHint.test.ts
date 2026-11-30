import { describe, expect, it } from 'vitest'
import { sourceHintSpans, sourceHintIndex, sourceHintStep } from '$lib/ui/scriptSourceHint'
import type { SentenceScriptTrace } from '$lib/script/lexiconScript'

describe('rendered script source hints', () => {
  it('uses UTF-16 trace offsets without guessing from character counts', () => {
    const trace: SentenceScriptTrace = {
      text: '😀x',
      spans: [
        { start: 0, end: 2, sourceRanges: [{ start: 0, end: 3 }], kind: 'mapped' },
        { start: 2, end: 3, sourceRanges: [{ start: 4, end: 8 }], kind: 'word' }
      ]
    }
    const spans = sourceHintSpans(trace, '😀x', 'one word')
    expect(spans.map((span) => span.fragments)).toEqual([['one'], ['word']])
    expect(sourceHintIndex(spans, 1)).toBe(0)
    expect(sourceHintIndex(spans, 2)).toBe(1)
    expect(sourceHintIndex(spans, 3)).toBe(1)
  })
  it('retains inserted/manual provenance and does not invent an original for an empty range', () => {
    const trace: SentenceScriptTrace = {
      text: 'abc',
      spans: [
        { start: 0, end: 1, sourceRanges: [], kind: 'manual', reading: 'code' },
        { start: 1, end: 2, sourceRanges: [{ start: 1, end: 1 }], kind: 'inserted' },
        {
          start: 2,
          end: 3,
          sourceRanges: [
            { start: 0, end: 1 },
            { start: 0, end: 1 },
            { start: 2, end: 3 }
          ],
          kind: 'mapped'
        }
      ]
    }
    expect(sourceHintSpans(trace, 'abc', 'A B').map((span) => span.fragments)).toEqual([
      [],
      [],
      ['A', 'B']
    ])
  })
  it('rejects stale output, invalid spans and offsets that split a surrogate pair', () => {
    const trace: SentenceScriptTrace = {
      text: '😀',
      spans: [{ start: 0, end: 1, sourceRanges: [], kind: 'manual' }]
    }
    expect(sourceHintSpans(trace, '😀', '')).toEqual([])
    expect(sourceHintSpans({ text: 'x', spans: [] }, 'y', 'source')).toEqual([])
    expect(
      sourceHintSpans(
        { text: 'x', spans: [{ start: 0, end: 9, sourceRanges: [], kind: 'mapped' }] },
        'x',
        ''
      )
    ).toEqual([])
  })
  it('does not offer whitespace as a glyph and discards out-of-source ranges', () => {
    const trace: SentenceScriptTrace = {
      text: ' a',
      spans: [
        { start: 0, end: 1, sourceRanges: [{ start: 0, end: 1 }], kind: 'mapped' },
        { start: 1, end: 2, sourceRanges: [{ start: 0, end: 99 }], kind: 'word' }
      ]
    }
    expect(sourceHintSpans(trace, ' a', 'a').map((span) => span.fragments)).toEqual([[]])
  })
  it('follows the inline reading axis for RTL and vertical text', () => {
    expect(sourceHintStep('ArrowRight', false, false)).toBe(1)
    expect(sourceHintStep('ArrowRight', false, true)).toBe(-1)
    expect(sourceHintStep('ArrowLeft', false, true)).toBe(1)
    expect(sourceHintStep('ArrowDown', true, true)).toBe(1)
    expect(sourceHintStep('ArrowUp', true, false)).toBe(-1)
    expect(sourceHintStep('Home', true, true)).toBe('first')
    expect(sourceHintStep('End', false, true)).toBe('last')
  })
})
