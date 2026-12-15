import { describe, expect, it } from 'vitest'
import { scriptAt, scriptEdit } from '$lib/ui/documentScriptTyping'
import { documentMarkdown, renderDocument } from '$lib/core/documentFormat'
import { mdToHtml } from '$lib/core/markdown'

describe('superscript and subscript input', () => {
  it('starts a script run at the caret and allows replacing a subset without nesting', () => {
    const edit = scriptEdit('abc', 1, 1, 'sup', '甲乙丙')
    expect(edit.text).toBe('<sup>甲乙丙</sup>')
    expect(edit.start).toBe(9)
    const source = 'a' + edit.text + 'bc'
    expect(scriptAt(source, 9)).toBe('sup')
    expect(scriptAt(source, 15)).toBeNull()
    const sub = scriptEdit(source, 7, 8, 'sub')
    expect(sub.text).toBe('<sup>甲</sup><sub>乙</sub><sup>丙</sup>')
    const result = source.slice(0, sub.from) + sub.text + source.slice(sub.to)
    expect(result.slice(sub.start, sub.end)).toBe('乙')
    expect(scriptAt(result, sub.start, sub.end)).toBe('sub')
  })
  it('leaves existing selected content in place when removing or exiting a run', () => {
    const unformat = scriptEdit('O<sub>2</sub>', 6, 7, null)
    expect(unformat.text).toBe('2')
    expect(scriptEdit('A<sup>BC</sup>D', 7, 7, null, '').text).toBe('<sup>B</sup><sup>C</sup>')
    expect(scriptEdit('a\nb', 0, 3, 'sub').text).toBe('<sub>a</sub>\n<sub>b</sub>')
  })
  it('allows only paired, attribute-free tags in Markdown, preserving literal code and link attributes', () => {
    const input = 'a<sup>2</sup> H<sub>**x**</sub>'
    expect(mdToHtml(input)).toContain('a<sup>2</sup> H<sub><strong>x</strong></sub>')
    expect(mdToHtml('<sup onclick="x">q</sup>')).not.toContain('<sup')
    expect(mdToHtml('<sub>unfinished')).toContain('&lt;sub&gt;')
    const tick = String.fromCharCode(96)
    expect(mdToHtml(tick + '<sub>test</sub>' + tick)).toContain(
      '<code>&lt;sub&gt;test&lt;/sub&gt;</code>'
    )
    const link = mdToHtml('[[test]]', { resolve: () => ({ text: 'x', title: '<sup>raw</sup>' }) })
    expect(link).toContain('title="&lt;sup&gt;raw&lt;/sup&gt;"')
  })
  it('retains script marks when exporting HTML as Markdown and previewing it again', () => {
    const markdown = documentMarkdown({
      format: 'html',
      markdown: '<p>H<sub>2</sub>O · x<sup>3</sup></p>'
    })
    expect(renderDocument({ markdown })).toContain('H<sub>2</sub>O · x<sup>3</sup>')
  })
})

describe('Markdown 上下标的工具栏写法', () => {
  it('使用 Markdown 标记并保持中文输入的光标，HTML 入口保持原样', () => {
    const edit = scriptEdit('ab', 1, 1, 'sup', '甲乙丙', true)
    expect(edit).toMatchObject({ text: '^甲乙丙^', start: 5, end: 5 })
    const value = 'a' + edit.text + 'b'
    expect(scriptAt(value, 5, 5, true)).toBe('sup')
    expect(scriptAt(value, 6, 6, true)).toBeNull()
    const sub = scriptEdit(value, 3, 4, 'sub', undefined, true)
    expect(sub.text).toBe('^甲^~乙~^丙^')
    const result = value.slice(0, sub.from) + sub.text + value.slice(sub.to)
    expect(result.slice(sub.start, sub.end)).toBe('乙')
    expect(scriptAt(result, sub.start, sub.end, true)).toBe('sub')
    expect(renderDocument({ markdown: result })).toContain(
      'a<sup>甲</sup><sub>乙</sub><sup>丙</sup>b'
    )
    expect(scriptEdit('ab', 1, 1, 'sub', 'c', false).text).toBe('<sub>c</sub>')
  })
  it('兼容旧标签，取消标记和切换模式时不改变相邻文字', () => {
    expect(scriptEdit('H<sub>2</sub>O', 6, 7, 'sup', undefined, true).text).toBe('^2^')
    expect(scriptEdit('H~2~O', 2, 3, null, undefined, true).text).toBe('2')
    expect(scriptEdit('x^2^', 3, 3, 'sub', 'i', true).text).toBe('^2^~i~')
    expect(scriptEdit('a\nb', 0, 3, 'sub', undefined, true).text).toBe('~a~\n~b~')
    expect(scriptEdit('x', 1, 1, 'sup', 'a^b', true).text).toBe('^a\\^b^')
    expect(scriptEdit('H~2~O', 0, 5, 'sup', undefined, true).text).toBe('^H2O^')
  })
  it('相邻下标合并后保留选区，不误成删除线', () => {
    for (const [raw, start, end] of [
      ['a^23^~x~b', 2, 4],
      ['a~2~^3^~x~b', 5, 6],
      ['a~23~^x^b', 6, 7]
    ] as const) {
      const edit = scriptEdit(raw, start, end, 'sub', undefined, true)
      const result = raw.slice(0, edit.from) + edit.text + raw.slice(edit.to)
      expect(result).toBe('a~23x~b')
      expect(result.slice(edit.start, edit.end)).toBe(raw.slice(start, end))
    }
    const old = 'a~23~^xy^b'
    const change = scriptEdit(old, 3, 7, 'sup', undefined, true)
    expect(old.slice(0, change.from) + change.text + old.slice(change.to)).toBe('a~2~^3xy^b')
  })
  it('不把删除线、公式、代码或转义符号误作上下标', () => {
    for (const text of ['~~abc~~', '`^abc^`', '$a^2+b^2$', '\\^abc\\^', '[[word:~abc~]]']) {
      for (let n = 0; n <= text.length; n++) expect(scriptAt(text, n, n, true)).toBeNull()
    }
    expect(scriptAt('^abc^', 1, 4, false)).toBeNull()
  })
})
