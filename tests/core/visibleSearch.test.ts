import { describe, expect, it } from 'vitest'
import { visibleSearch } from '$lib/core/visibleSearch'

describe('top-bar interface searches', () => {
  it('keeps normal searches on records and separates explicitly requested UI text', () => {
    expect(visibleSearch('词', 'lexicon')).toEqual({ data: '词', headings: [], headers: [] })
    const query = visibleSearch('表头=词 界面标题==词库 gloss="一个 词"', 'lexicon')
    expect(query.data).toBe('gloss="一个 词"')
    expect(query.headers[0].test('单词')).toBe(true)
    expect(query.headings[0].test('词库')).toBe(true)
    expect(query.headings[0].test('词库统计')).toBe(false)
    expect(visibleSearch('header=/单词|词类/', 'lexicon').data).toBe('')
  })
  it('does not hijack existing document title search or a quoted literal', () => {
    const query = visibleSearch('标题="词 类" heading=文档', 'docs')
    expect(query.data).toBe('标题="词 类"')
    expect(query.headings[0].test('文档')).toBe(true)
    expect(visibleSearch('"header=lex"', 'lexicon').data).toBe('"header=lex"')
    expect(visibleSearch('title=one', 'docs').data).toBe('title=one')
  })
})
