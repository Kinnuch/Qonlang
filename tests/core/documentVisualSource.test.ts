import { describe, expect, it } from 'vitest'
import { parseFragment } from 'parse5'
import { markdownBlocks } from '$lib/ui/documentVisualSource'
import { renderDocument } from '$lib/core/documentFormat'

describe('可视化 Markdown 编辑块', () => {
  const code = String.fromCharCode(96)
  const table =
    'Code | Example | Notes\n:--- | ---: | :---:\n' +
    code +
    'a|b' +
    code +
    ' | [[qon:lexeme:word|label]] | **bold**\nC | D | E'
  it.each([
    table,
    '| A | B |\n| --- | --- |\n| | |',
    '| A | B |\n| --- | --- |\n| [1]{colspan=2} | |\n{: .no-header .no-border }',
    '| A | B |\n| old | format |',
    '<table>\n<tr><th>A</th></tr>\n<tr><td>B</td></tr>\n</table>',
    '~~~markdown\n' + table + '\n~~~',
    '  ' + code.repeat(4) + 'md\n' + code.repeat(3) + '\n' + table + '\n' + code.repeat(4)
  ])('整块回填表格及围栏，编辑其他段落时不改写原语法 %s', (body) => {
    const source = 'Before\n\n' + body + '\n\nAfter'
    const parts = markdownBlocks(source)
    expect(parts.map((block) => block.raw)).toEqual(['Before', body, 'After'])
    const dom = parseFragment(renderDocument({ markdown: source }))
    expect(dom.childNodes.filter((n) => 'tagName' in n)).toHaveLength(parts.length)
    expect(parts.map((block) => block.separator + block.raw).join('\n')).toBe(source)
  })
  it('连续两个表格和中间空行不合并', () => {
    const source = table + '\n\n\n' + table
    expect(markdownBlocks(source)).toEqual([
      { raw: table, separator: '' },
      { raw: table, separator: '\n\n' }
    ])
    expect(parseFragment(renderDocument({ markdown: source })).childNodes).toHaveLength(2)
  })
  it('紧邻列表和标题时编辑块与渲染节点对齐', () => {
    const source = ['- first', '- second', table, '### Title', '> note'].join('\n')
    expect(markdownBlocks(source).map((b) => b.raw)).toEqual([
      '- first\n- second',
      table,
      '### Title',
      '> note'
    ])
    expect(parseFragment(renderDocument({ markdown: source })).childNodes).toHaveLength(4)
  })
})
