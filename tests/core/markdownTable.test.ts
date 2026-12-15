import { describe, expect, it } from 'vitest'
import { mdToHtml } from '$lib/core/markdown'
import { renderDocument } from '$lib/core/documentFormat'
import {
  markdownTableAt,
  markdownCellOffsets,
  markdownCellSpan,
  splitMarkdownRow,
  markdownHtmlTableEnd
} from '$lib/core/markdownTable'

describe('Markdown 表格的共用解析器', () => {
  it.each([
    ['| Heading | Data |', '| :--- | ---: |', '| 1 | 2 |'],
    ['Heading | Data', ':--- | ---:', '1 | 2'],
    ['| Heading | Data', ':--- | ---: |', '1 | 2'],
    ['Heading | Data |', '| :- | -:', '| 1 | 2'],
    ['  |Heading|Data|  ', '  |:---|---:|  ', '  |1|2|  ']
  ])('首尾竖线可选且列对齐一致：%s', (header, delimiter, body) => {
    const lines = ['intro', header, delimiter, body, 'end']
    const table = markdownTableAt(lines, 1)
    expect(table).toMatchObject({
      end: 4,
      delimiter: true,
      align: ['left', 'right'],
      rows: [
        ['Heading', 'Data'],
        ['1', '2']
      ]
    })
    const rendered = renderDocument({ markdown: lines.join('\r\n') })
    expect(rendered).toContain(
      '<p>intro</p><table><thead><tr><th style="text-align:left">Heading</th><th style="text-align:right">Data</th></tr></thead>'
    )
    expect(rendered).toContain('<td style="text-align:right">2</td></tr></tbody></table><p>end</p>')
  })
  it('管道偏移以原始字符串为准，保留空单元格', () => {
    expect(markdownCellOffsets('   a | b | ')).toEqual([0, 6])
    expect(markdownCellOffsets('  | a | | b |  ')).toEqual([3, 7, 9])
    expect(markdownCellOffsets('|||')).toEqual([1, 2])
    expect(splitMarkdownRow('  | | ||')).toEqual(['', '', ''])
    expect(splitMarkdownRow('||')).toEqual([''])
    expect(splitMarkdownRow('   |   ')).toBeNull()
    expect(markdownTableAt(['| A | B |', '|---|---|', '| a |'], 0)?.rows).toEqual([
      ['A', 'B'],
      ['a', '']
    ])
  })
  it('管道、项目引用、行内代码与章节链接里的标点不会错分下一列', () => {
    const line = '| A\\|B | `p|q` | [[lexeme:id|Label]] | [URL](https://example.org/a|b) | z |'
    expect(splitMarkdownRow(line)).toEqual([
      'A|B',
      '`p|q`',
      '[[lexeme:id|Label]]',
      '[URL](https://example.org/a|b)',
      'z'
    ])
    expect(markdownCellOffsets(line).at(-1)).toBe(line.indexOf(' z '))
    expect(splitMarkdownRow('| a\\\\|b | c\\\\\\|d |')).toEqual(['a\\', 'b', 'c\\|d'])
    const html = mdToHtml('| A | B |\n| - | - |\n| [[lexeme:id\\|Label]] | `p\\|q` |', {
      resolve: () => ({ text: 'Name', target: { id: 'id', kind: 'lexeme' } })
    })
    expect(html).toContain('>Label</a>')
    expect(html).toContain('<td><code>p|q</code></td>')
  })
  it('表格内换行不拆数学公式或行内代码中的反斜杠', () => {
    const line = '| one\\\\ two | `a\\\\ b` | $a\\\\ b|c$ |'
    expect(splitMarkdownRow(line)).toEqual(['one\ntwo', '`a\\\\ b`', '$a\\\\ b|c$'])
    expect(mdToHtml('| a | b | c |\n|--|--|--|\n' + line)).toContain(
      '<td>one<br>two</td><td><code>a\\\\ b</code></td>'
    )
  })
  it('旧表没有分隔行也保留；孤立、末尾或列数不符的横线不消失', () => {
    expect(mdToHtml('| A | B |\n| 1 | 2 |')).toContain('<tbody><tr><td>1</td><td>2</td>')
    expect(mdToHtml('|---|---|')).toContain('<th>---</th><th>---</th>')
    expect(mdToHtml('A|B\n---|---\n1|2\n---|---')).toContain('<td>---</td><td>---</td>')
    expect(mdToHtml('| A | B |\n| --- |')).toContain('<td>---</td>')
    expect(mdToHtml('one | two\ntext')).toBe('<p>one | two</p><p>text</p>')
  })
  it('相邻表格分开处理，区分注释与表格属性，不将任意属性塞入成品', () => {
    const lines = [
      'A | B',
      ':---: | ---',
      '1 | 2',
      'C | D',
      '--- | ---',
      '3 | 4',
      '{: .no-border .no-header }',
      '{: onclick=bad }'
    ]
    expect(markdownTableAt(lines, 0)?.end).toBe(3)
    expect(markdownTableAt(lines, 3)).toMatchObject({ header: false, border: false, end: 7 })
    const html = mdToHtml(lines.join('\n'))
    expect(html.match(/<table>/g)).toHaveLength(2)
    expect(html.match(/<thead>/g)).toHaveLength(1)
    expect(html).toContain('text-align:center')
    expect(html).toContain('<td style="border-style:none">C</td>')
    expect(html).toContain('<p>{: onclick=bad }</p>')
    expect(mdToHtml('{: .no-border }')).toBe('<p>{: .no-border }</p>')
  })
  it('合法矩形合并只占用空格，换行与内联语法继续生效', () => {
    const rows = [
      '| A | B | C |',
      '| - | - | - |',
      '| [**left**\\\\ next]{colspan=2 rowspan=2} | | z |',
      '| | | a |'
    ]
    const table = markdownTableAt(rows, 0)!
    expect(markdownCellSpan(table, 1, 0)).toEqual({ colspan: 2, rowspan: 2 })
    expect(markdownCellSpan(table, 2, 1)).toEqual({ colspan: 0, rowspan: 0 })
    expect(markdownCellSpan(table, 1, 2)).toBeUndefined()
    const html = mdToHtml(rows.join('\n'))
    expect(html).toContain('<td colspan="2" rowspan="2"><strong>left</strong><br>next</td>')
    expect(html.match(/<td\b/g)).toHaveLength(3)
    expect(html).toContain('<tr><td>a</td></tr>')
  })
  it('有表头时不允许跨区合并，无表头时第一行可合并', () => {
    const md = '| [a]{rowspan=2} | b |\n| --- | --- |\n| | c |'
    expect(mdToHtml(md)).toContain('<th>[a]{rowspan=2}</th>')
    expect(mdToHtml(md + '\n{: .no-header }')).toContain('<td rowspan="2">a</td>')
  })
  it.each([
    '[a]{colspan=2}',
    '[a]{rowspan=4}',
    '[a]{colspan=0}',
    '[a]{colspan=2 colspan=2}',
    '[a]{colspan=2 onclick=bad}'
  ])('非法合并不丢文字：%s', (label) => {
    const html = mdToHtml('| A | B |\n| - | - |\n| ' + label + ' | occupied |')
    expect(html).toContain('<td>' + label + '</td><td>occupied</td>')
  })
  it('旧 HTML 表格多行时交给净化器，保留内容并过滤危险属性', () => {
    const lines = [
      'Intro',
      '<table onclick="bad()">',
      '<tr><td>Safe</td></tr>',
      '<script>bad()</script>',
      '</table>',
      'End'
    ]
    expect(markdownHtmlTableEnd(lines, 1)).toBe(5)
    expect(markdownHtmlTableEnd(['<table>', 'text'], 0)).toBeNull()
    const html = renderDocument({ markdown: lines.join('\n') })
    expect(html).toContain('<td>Safe</td>')
    expect(html).not.toMatch(/onclick|bad\(\)/)
  })
  it.each(['```', '~~~', '   ````'])('围栏中的表格只显示源码：%s', (mark) => {
    const html = mdToHtml(
      [mark + 'md', 'A | B', '- | -', '| 1 | 2 |', mark, '| 3 | 4 |'].join('\n')
    )
    expect(html).toContain('<pre><code>A | B\n- | -\n| 1 | 2 |</code></pre><table>')
    expect(html.match(/<table>/g)).toHaveLength(1)
  })
})
