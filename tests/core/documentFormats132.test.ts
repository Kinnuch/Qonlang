import { describe, expect, it } from 'vitest'
import { sourceEdit, type InsertCommand } from '$lib/ui/documentSource'
import { renderDocument } from '$lib/core/documentFormat'
import { markdownUrl, markdownImage } from '$lib/core/documentMarkdownSyntax'

const edit = (value: string, text: string, html: boolean, command: InsertCommand): string => {
  const start = value.indexOf(text)
  const e = sourceEdit(value, start, start + text.length, html, command)!
  return value.slice(0, e.from) + e.text + value.slice(e.to)
}
describe('文档工具栏使用页面自身语法', () => {
  it.each([
    ['**外_内_外**', '<strong>外<em>内</em>外</strong>'],
    ['**ab*cd*ef**', '<strong>ab<em>cd</em>ef</strong>'],
    ['***两个***', '<strong><em>两个</em></strong>'],
    ['_**两个**_', '<em><strong>两个</strong></em>'],
    ['file_name_id', 'file_name_id'],
    ['a~1~~2~', 'a<sub>1</sub><sub>2</sub>'],
    ['a^1^^2^', 'a<sup>1</sup><sup>2</sup>'],
    ['~~删去~~', '<del>删去</del>']
  ])('可解析局部和连续的标记 %s', (markdown, expected) => {
    expect(renderDocument({ markdown })).toBe('<p>' + expected + '</p>')
  })
  it('网页链接文字可以附带颜色，且不改写网址中的下划线', () => {
    const markdown = markdownUrl('[名字]{style="color:#882211"}', 'https://example.org/a_b_c', true)
    expect(renderDocument({ markdown })).toContain(
      'href="https://example.org/a_b_c" target="_blank" rel="noopener noreferrer"><span style="color:#882211">名字</span></a>'
    )
  })
  it('代码保留字面标记，图片与样式不加载外部资源', () => {
    const source = '`x^2^ ~a~ [字]{style="color:red"}`'
    expect(renderDocument({ markdown: source })).toContain(
      '<code>' + source.slice(1, -1) + '</code>'
    )
    expect(
      renderDocument({ markdown: markdownImage('caption', 'https://example.org/a.png') })
    ).not.toContain('<img')
    expect(
      renderDocument({ markdown: '[x]{style="background:url(https://example.org)"}' })
    ).not.toContain('url(')
  })
  it('HTML 块标签在段落外，保留作者属性和未选中的正文', () => {
    expect(edit('<p class="note">Title</p>', 'Title', true, { kind: 'heading', level: 3 })).toBe(
      '<h3 class="note">Title</h3>'
    )
    expect(edit('<p>A B C</p>', 'B', true, { kind: 'ul' })).toBe(
      '<p>A </p><ul><li>B</li></ul><p> C</p>'
    )
    expect(edit('<p>text</p>', 'text', true, { kind: 'code' })).toBe('<pre><code>text</code></pre>')
    const input = '<p>beforeafter</p>',
      at = input.indexOf('after')
    const e = sourceEdit(input, at, at, true, {
      kind: 'table',
      rows: 2,
      columns: 3,
      header: true,
      border: true
    })!
    const result = input.slice(0, e.from) + e.text + input.slice(e.to)
    expect(result).toMatch(/^<p>before<\/p><table>.*<\/table><p>after<\/p>$/)
    expect(result.slice(e.start, e.start + 4)).toBe('<br>')
  })
  it('图片、公式、链接、嵌入、字号和列表分开输出', () => {
    for (const command of [
      { kind: 'formula', value: 'x^2' },
      { kind: 'insert', value: '[[qon:lexeme:id]]', label: 'word' },
      { kind: 'size', value: 22 },
      { kind: 'font', value: 'Times New Roman' },
      { kind: 'ol' },
      { kind: 'code' },
      { kind: 'heading', level: 3 },
      { kind: 'url', url: 'https://example.org/' },
      { kind: 'background', value: '#fff' },
      { kind: 'color', value: '#876456' },
      { kind: 'bold' },
      { kind: 'italic' }
    ] as InsertCommand[]) {
      const md = edit('text', 'text', false, command)
      const html = edit('text', 'text', true, command)
      expect(md).not.toMatch(/<\/?[A-Za-z]/)
      expect(html).toMatch(/^<[A-Za-z]/)
      expect(html).not.toContain('[[')
      expect(renderDocument({ markdown: md })).not.toContain('{style=')
    }
  })
})
