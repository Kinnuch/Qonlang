import { describe, it, expect } from 'vitest'
import {
  renderDocument,
  documentHtmlPage,
  documentMarkdown,
  safeDocumentHtml
} from '$lib/core/documentFormat'
import { renderFormula, documentImage } from '$lib/core/documentMedia'
import { sourceEdit, sourceTable, formulaSource } from '$lib/ui/documentSource'
import { markdownBlocks } from '$lib/ui/documentVisualSource'
import type { DocumentCommand } from '$lib/core/documentToolbar'

const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yhFoAAAAASUVORK5CYII='

describe('可视化与源码共用的文档格式', () => {
  it('区分原始引用与渲染文字，仅在编辑时附上可恢复标记', () => {
    const markdown = '[[qon:lexeme:test|a & b]]'
    const resolve = (): { text: string; target: { kind: string; id: string } } => ({
      text: 'name',
      target: { kind: 'lexeme', id: 'test' }
    })
    const editing = renderDocument({ markdown }, { visual: true, resolve })
    expect(editing).toContain('data-doc-token="[[qon:lexeme:test|a &amp; b]]"')
    expect(editing).toContain('contenteditable="false"')
    expect(renderDocument({ markdown }, { resolve })).not.toContain('data-doc-token')
  })
  it('为未显示的表单和包装标签保留原始标签，不将它们激活', () => {
    const sourceTags: string[] = []
    const html = safeDocumentHtml(
      '<label for="m"><input id="m">title</label><p class="old" onclick="bad()">ok</p>',
      { visual: true, sourceTags }
    )
    expect(html).not.toMatch(/onclick|<input|<label/)
    expect(sourceTags).toEqual(
      expect.arrayContaining(['<label for="m">', '</label>', '<input id="m">'])
    )
    expect(html).toContain('title')
  })
  it('多段源码的每个非空段落分别加格式', () => {
    const raw = 'alpha\n\nbeta'
    const edit = sourceEdit(raw, 0, raw.length, false, { kind: 'bold' })!
    expect(edit.text).toBe('**alpha**\n\n**beta**')
    expect(renderDocument({ markdown: edit.text })).toBe(
      '<p><strong>alpha</strong></p><p><strong>beta</strong></p>'
    )
  })
  it.each(['', 'ABCD\n'])('缩短标题不跨越上一个段落 %s', (prefix) => {
    const value = prefix + '###### title\nrest'
    const edit = sourceEdit(value, prefix.length, prefix.length + 12, false, {
      kind: 'heading',
      level: 1
    })!
    const result = value.slice(0, edit.from) + edit.text + value.slice(edit.to)
    expect(result).toBe(prefix + '# title\nrest')
    expect(result.slice(edit.start, edit.end)).toBe('title')
    expect(sourceEdit('\n', 0, 0, false, { kind: 'ul' })).toMatchObject({
      from: 0,
      to: 0,
      text: '- '
    })
  })
  it('六级标题、表格和行内文字样式从同一份源码预览', () => {
    for (let level = 1; level <= 6; level++) {
      const item = sourceEdit('title', 0, 5, false, { kind: 'heading', level })!
      expect(renderDocument({ markdown: item.text })).toBe('<h' + level + '>title</h' + level + '>')
    }
    const options: DocumentCommand = {
      kind: 'table',
      rows: 3,
      columns: 2,
      header: true,
      border: false
    }
    const edit = sourceEdit('abc', 1, 1, false, options)!
    const table = edit.text.trim()
    expect(sourceTable(table, 20)).toMatchObject({ start: 0, end: table.length })
    expect(table).toContain('| --- | --- |')
    expect(table).not.toContain('<tr>')
    expect(renderDocument({ markdown: table })).toContain('<th style="border-style:none">')
    const value =
      '<p><strong>one <em>two</em></strong> <a href="https://example.org"><span style="color:#815689">link</span></a></p>'
    const result = renderDocument({ markdown: value })
    expect(result).toContain('<strong>one <em>two</em></strong>')
    expect(result).toContain('href="https://example.org/"')
    expect(result).toContain('style="color:#815689"')
    expect(
      safeDocumentHtml(
        '<td></td><table><tr><td style="border-style:none;text-align:center">a</td></tr></table>'
      )
    ).toContain('border-style:none;text-align:center')
  })
  it('代码不渲染内嵌样式，空行、引用、连续列表和代码围栏可按原块回写', () => {
    const raw = '## Title\n\n- one\n- two\n\n> A\n> B\n\n```\nx<sup>2</sup>\n\n```'
    const parts = markdownBlocks(raw)
    expect(parts).toHaveLength(4)
    expect(parts.map((x) => x.separator + x.raw).join('\n')).toBe(raw)
    expect(renderDocument({ markdown: raw })).toContain('&lt;sup&gt;')
    expect(renderDocument({ markdown: '`<span style="color:red">x</span>`' })).not.toContain(
      '<span'
    )
  })
  it('公式离线渲染，禁用危险扩展和远程图片', () => {
    expect(renderFormula('x^2 + \\frac{1}{2}')).toContain('<mfrac>')
    expect(renderFormula('\\frac{')).toBe('')
    expect(renderFormula('\\href{javascript:alert(1)}{x}')).not.toContain('href="')
    expect(renderFormula('x'.repeat(4097))).toBe('')
    expect(documentImage(image)).toBe(true)
    expect(documentImage('data:image/png;base64,SGVsbG8=')).toBe(false)
    expect(
      renderDocument({ markdown: '<img src="https://invalid.example/x" onerror="bad()">' })
    ).not.toContain('<img')
    expect(renderDocument({ markdown: '<img src="' + image + '" onerror="bad()">' })).not.toContain(
      'onerror'
    )
  })
  it('导出后保留有序列表、图片、公式、链接和带合并格的表格，不带活动脚本', () => {
    const math = formulaSource('y^2')
    const doc = {
      title: 'Test',
      format: 'html' as const,
      markdown:
        '<ol><li>one</li><li>two</li></ol><p><a href="https://example.org">site</a><img src="' +
        image +
        '">' +
        math +
        '</p><table><tr><td colspan="2">[[qon:lexeme:test]]</td></tr></table><script>bad()</script>'
    }
    const markdown = documentMarkdown(doc)
    expect(markdown).toContain('1. one\n2. two')
    expect(markdown).toContain('[site](https://example.org)')
    expect(markdown).toContain(math)
    expect(markdown).toContain('colspan="2"')
    expect(markdown).toContain('[[qon:lexeme:test]]')
    expect(markdown).not.toContain('bad()')
    for (const html of [documentHtmlPage(doc), renderDocument({ markdown })]) {
      expect(html).toContain('<math')
      expect(html).toContain(image)
    }
  })
})
