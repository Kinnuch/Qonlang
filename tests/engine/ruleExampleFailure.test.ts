import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLexeme } from '$lib/core/factory'
import { ExampleWordIndex } from '$lib/engine/sca/lexiconSample'
import { parseRuleText, type ParsedRule } from '$lib/engine/sca/parse'
import { findRuleExample } from '$lib/ui/ruleExample.svelte'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
describe('示例扫描失败的收尾', () => {
  it('本机扫描异常结束加载，再次选中可重新读取原词条', () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', undefined)
    const program = parseRuleText('a > e'),
      rule = program.steps[0] as ParsedRule
    let fail = true
    const index = new ExampleWordIndex(
      [createLexeme('L', 'a')],
      'L',
      'both',
      undefined,
      (entry) => {
        if (fail) throw Error('unavailable')
        return entry.lemma
      }
    )
    const show = vi.fn()
    findRuleExample(index, program, rule, show)
    vi.runAllTimers()
    expect(show).toHaveBeenCalledExactlyOnceWith(null)
    expect(index.results.has(rule)).toBe(false)
    fail = false
    findRuleExample(index, program, rule, show)
    vi.runAllTimers()
    expect(show).toHaveBeenLastCalledWith({ sample: 'a', after: 'e', lemma: 'a' })
  })
  it('工作线程请求新批次时的异常停止工作线程，迟来的消息不再刷新预览', () => {
    vi.useFakeTimers()
    vi.stubGlobal('$state', { snapshot: (x: unknown) => x })
    const terminate = vi.fn()
    let reply: (e: unknown) => void = () => {}
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        onmessage: (e: unknown) => void = () => {}
        postMessage(): void {
          reply = this.onmessage
        }
      }
    )
    const program = parseRuleText('a > e'),
      rule = program.steps[0] as ParsedRule
    const index = new ExampleWordIndex([createLexeme('L', 'a')], 'L', 'both', undefined, () => {
      throw Error('unavailable')
    })
    const show = vi.fn()
    findRuleExample(index, program, rule, show)
    vi.runAllTimers()
    reply({ data: { kind: 'more' } })
    reply({ data: { kind: 'result', preview: { sample: 'a', after: 'e' } } })
    expect(terminate).toHaveBeenCalledOnce()
    expect(show).toHaveBeenCalledExactlyOnceWith(null)
    expect(index.results.has(rule)).toBe(false)
  })
})
