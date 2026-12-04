import { describe, expect, it } from 'vitest'
import { moveRuleBlock, ruleEdgeScroll } from '$lib/core/ruleMove'
import { parseRuleText, runRules } from '$lib/engine/sca'

describe('rule source blocks and drag scrolling', () => {
  const text = 'a>b\n-( together\nb>c\n; keep this note\nc>d\n-)\nx>y'
  it('moves a whole simultaneous group intact and remaps both its content and external drafts', () => {
    const moved = moveRuleBlock(text, 2, 6, 8)!
    expect(moved.text).toBe('a>b\nx>y\n-( together\nb>c\n; keep this note\nc>d\n-)')
    expect([...moved.lineMap]).toEqual([
      [1, 1],
      [7, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7]
    ])
    const program = parseRuleText(moved.text)
    expect(program.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(runRules(program, 'abcx').output).toBe('ccdy')
  })
  it('inserts a single rule into an empty group, at a populated group end, or immediately before it', () => {
    expect(moveRuleBlock('a>b\n-( empty\n-)', 1, 1, 3)?.text).toBe('-( empty\na>b\n-)')
    expect(moveRuleBlock(text, 1, 1, 6)?.text).toBe(
      '-( together\nb>c\n; keep this note\nc>d\na>b\n-)\nx>y'
    )
    expect(moveRuleBlock(text, 7, 7, 2)?.text).toBe(
      'a>b\nx>y\n-( together\nb>c\n; keep this note\nc>d\n-)'
    )
  })
  it('moves notes without rewriting their content, preserves CRLF and rejects invalid/no-op ranges', () => {
    expect(moveRuleBlock(text, 4, 4, 1)?.text.startsWith('; keep this note\na>b')).toBe(true)
    expect(moveRuleBlock('a>b\r\n;c\r\nx>y', 2, 2, 1)?.text).toBe(';c\r\na>b\r\nx>y')
    expect(moveRuleBlock('a>b\r\n;c\r\nx>y', 3, 3, 1)?.text).toBe('x>y\r\na>b\r\n;c')
    for (const before of [2, 3, 4, 5, 6, 7]) expect(moveRuleBlock(text, 2, 6, before)).toBeNull()
    expect(moveRuleBlock(text, 0, 2, 1)).toBeNull()
    expect(moveRuleBlock(text, 2, 20, 1)).toBeNull()
  })
  it('scrolls smoothly only near the visible top/bottom edges with a fixed per-frame cap', () => {
    expect(ruleEdgeScroll(300, 100, 500)).toBe(0)
    expect(ruleEdgeScroll(105, 100, 500)).toBeLessThan(0)
    expect(ruleEdgeScroll(495, 100, 500)).toBeGreaterThan(0)
    expect(ruleEdgeScroll(-200, 100, 500)).toBe(-18)
    expect(ruleEdgeScroll(900, 100, 500)).toBe(18)
    expect(ruleEdgeScroll(NaN, 100, 500)).toBe(0)
  })
})
