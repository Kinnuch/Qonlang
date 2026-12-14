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
