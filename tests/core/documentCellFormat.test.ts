import { describe, expect, it } from 'vitest'
import { sourceEdit, type InsertCommand } from '$lib/ui/documentSource'
import { scriptEdit, type ScriptEdit } from '$lib/ui/documentScriptTyping'
import { renderDocument } from '$lib/core/documentFormat'

const framed = '| A | B |\n| :--- | ---: |\n| 甲 | 乙 |\n| 丙 | 丁 |'
const plain = 'A | B\n:--- | ---:\n甲 | 乙\n丙 | 丁'
const add: InsertCommand = { kind: 'table', rows: 2, columns: 2, header: true, border: true }
const apply = (s: string, e: ScriptEdit): string => s.slice(0, e.from) + e.text + s.slice(e.to)
describe('源码选区内的表格边界', () => {
  it.each([framed, plain])('跨格格式保持原标记和列数 %s', (raw) => {
    const first = raw.indexOf('甲'),
      last = raw.indexOf('丁') + 1
    for (const tool of [
      { kind: 'bold' },
      { kind: 'italic' },
      { kind: 'font', value: 'Gentium Plus' },
      { kind: 'color', value: '#abcdef' },
      { kind: 'background', value: '#765432' },
      { kind: 'size', value: 17 }
    ] as const) {
      for (const [a, b] of [
        [0, raw.length],
        [first, last]
      ]) {
        const changed = apply(raw, sourceEdit(raw, a, b, false, tool)!)
        expect(changed.split('\n')[1]).toBe(raw.split('\n')[1])
        expect(changed).not.toContain('<')
        const html = renderDocument({ markdown: changed })
        expect(html.match(/<td\b/g)).toHaveLength(4)
        expect(html.match(/<th\b/g)).toHaveLength(2)
        expect(html.replace(/<[^>]+>/g, '')).toBe('AB甲乙丙丁')
        expect(html.match(/<(?:strong|em|span)\b/g)).toHaveLength(a === 0 ? 6 : 4)
      }
    }
    for (const kind of ['sup', 'sub'] as const) {
      const changed = apply(raw, scriptEdit(raw, 0, raw.length, kind, undefined, true))
      expect(
        renderDocument({ markdown: changed }).match(new RegExp('<' + kind + '>', 'g'))
      ).toHaveLength(6)
    }
  })
  it.each([framed, plain])('新表放在当前表之后，不切断原有格子 %s', (raw) => {
    const input = raw + '\n\nNext',
      at = input.indexOf('甲') + 1
    const edit = sourceEdit(input, at, at, false, add)!
    const changed = apply(input, edit)
    expect(changed.startsWith(raw + '\n\n|  |  |')).toBe(true)
    expect(changed.slice(edit.start - 2, edit.start)).toBe('| ')
    expect(renderDocument({ markdown: changed }).match(/<table>/g)).toHaveLength(2)
    expect(changed.endsWith('\n\nNext')).toBe(true)
    expect(apply(input, sourceEdit(input, at - 1, at + 3, false, add)!)).toBe(changed)
  })
  it('保留合并标记、空占位、换行边界、现有属性和转义竖线', () => {
    const raw = '| A | B |\n| --- | --- |\n| [甲\\|乙]{colspan=2} | |\n{: .no-header .no-border }'
    const text = apply(raw, sourceEdit(raw, 0, raw.length, false, { kind: 'bold' })!)
    expect(text).toBe(
      '| **A** | **B** |\n| --- | --- |\n| [**甲\\|乙**]{colspan=2} | |\n{: .no-header .no-border }'
    )
    expect(renderDocument({ markdown: text })).toContain('colspan="2"><strong>甲|乙</strong>')
    expect(apply(raw, sourceEdit(raw, raw.indexOf('甲'), raw.indexOf('乙'), false, add)!)).toMatch(
      /\{: \.no-header \.no-border \}\n\n\| {2}\| {2}\|/
    )
  })
  it('跨格设置格式时，单元格内换行两侧分别包裹', () => {
    const raw = '| A | B |\n| --- | --- |\n| 甲\\\\ 乙 | 丙 |'
    const next = apply(
      raw,
      sourceEdit(raw, raw.indexOf('甲'), raw.indexOf('丙') + 1, false, { kind: 'bold' })!
    )
    expect(renderDocument({ markdown: next })).toContain(
      '<strong>甲</strong><br><strong>乙</strong>'
    )
  })
  it('不改变 HTML 表格的结构及属性', () => {
    const raw =
      '<table class="keep"><tr><td rowspan="2">A</td><td><em>B</em></td></tr><tr><td>C</td></tr></table>'
    const text = apply(raw, sourceEdit(raw, 0, raw.length, true, { kind: 'bold' })!)
    expect(text).toContain('<td rowspan="2"><strong>A</strong></td>')
    expect(text).toContain('<td><em><strong>B</strong></em></td>')
    const sub = apply(raw, scriptEdit(raw, 0, raw.length, 'sub'))
    expect(sub).toContain('<em><sub>B</sub></em>')
    const cursor = raw.indexOf('A')
    expect(apply(raw, sourceEdit(raw, cursor, cursor, true, add)!)).toContain(raw + '<table>')
  })
  it('对于没有表格的普通竖线文本，仍按普通段落处理', () => {
    expect(sourceEdit('ABC | EF', 0, 8, false, { kind: 'bold' })!.text).toBe('**ABC | EF**')
  })
})
