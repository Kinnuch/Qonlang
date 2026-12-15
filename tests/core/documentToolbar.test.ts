import { describe, expect, it } from 'vitest'
import { renderDocument } from '$lib/core/documentFormat'
import {
  DOCUMENT_TOOLS,
  documentTools,
  documentFontName,
  documentWebUrl
} from '$lib/core/documentToolbar'
import { createDocumentTable, validSize, TABLE_ACTIONS } from '$lib/core/documentTable'
import zh from '$lib/i18n/zh'

describe('文档工具栏', () => {
  it('旧设置、重复项和已删除的按钮不影响可用工具，新工具追加在末尾', () => {
    expect(documentTools()).toEqual(DOCUMENT_TOOLS)
    const prefs = {
      order: ['image', 'image', 'missing', 'heading'],
      hidden: ['heading', 'missing']
    }
    expect(documentTools(prefs)[0]).toBe('image')
    expect(documentTools(prefs)).not.toContain('heading')
    expect(documentTools(prefs, true)).toEqual([
      'image',
      ...DOCUMENT_TOOLS.filter((t) => t !== 'image')
    ])
    expect(documentTools({ order: [], hidden: [...DOCUMENT_TOOLS] })).toEqual([])
    expect(documentTools({ order: 'heading', hidden: null } as never)).toEqual(DOCUMENT_TOOLS)
  })
  it('所有工具和表格操作都有文案', () => {
    for (const tool of DOCUMENT_TOOLS) expect(zh.docs.tools[tool]).toBeTruthy()
    for (const action of TABLE_ACTIONS) expect(zh.docs.tools.actions[action]).toBeTruthy()
  })
  it('只接收单个字体名，支持非拉丁字母和组合附标', () => {
    for (const name of ['思源宋体', 'Noto Sans 2', 'A\u0301', 'தமிழ்', 'Noto Naskh Arabic'])
      expect(documentFontName(name)).toBe(true)
    for (const name of [
      ' ',
      'A;position:fixed',
      'A" onclick="alert(1)',
      'a,b',
      'A\\31a',
      'A'.repeat(129)
    ])
      expect(documentFontName(name)).toBe(false)
  })
  it('外部链接只接受不带凭据的 http 或 https 网址', () => {
    expect(documentWebUrl('  https://example.org/a b  ')).toBe('https://example.org/a%20b')
    expect(documentWebUrl('http://example.org')).toBe('http://example.org/')
    for (const value of [
      'javascript:alert(1)',
      'file:///a',
      'data:text/html,1',
      'ftp://example.org',
      '//example.org',
      'https://user:pass@example.org'
    ])
      expect(documentWebUrl(value)).toBeNull()
  })
})

describe('文档表格', () => {
  it('手动输入范围大于快速网格，限制尺寸和总格数', () => {
    expect(validSize(500, 20)).toBe(true)
    expect(validSize(100, 100)).toBe(true)
    for (const [rows, columns] of [
      [0, 3],
      [-1, 4],
      [2.5, 2],
      [2, NaN],
      [Infinity, 2],
      [500, 21],
      [501, 1],
      [10, 101]
    ]) {
      expect(validSize(rows, columns)).toBe(false)
      expect(createDocumentTable({ rows, columns, border: true, header: true })).toBe('')
    }
  })
  it('标题行计入总行数，单行表格没有额外正文行', () => {
    const single = createDocumentTable({ rows: 1, columns: 3, header: true, border: true })
    expect(single.match(/<th>/g)).toHaveLength(3)
    expect(single.match(/<tr>/g)).toHaveLength(1)
    expect(single).not.toContain('<td')
    expect(single).not.toContain('border:none')
  })
  it('关闭标题行和边框时，Markdown 与 HTML 预览都保留每个无边框单元格', () => {
    const markdown = createDocumentTable({ rows: 4, columns: 6, header: false, border: false })
    for (const format of ['markdown', 'html'] as const) {
      const result = renderDocument({ format, markdown })
      expect(result).not.toContain('<th')
      expect(result.match(/<tr>/g)).toHaveLength(4)
      expect(result.match(/<td style="border:none"><br><\/td>/g)).toHaveLength(24)
    }
  })
  it('合并和居中样式在切换预览后不丢失', () => {
    const markdown =
      '<table><tbody><tr><td style="text-align:center;border-style:none" colspan="2" rowspan="2">A<br>B</td><td>C</td></tr><tr><td>D</td></tr></tbody></table>'
    for (const format of ['markdown', 'html'] as const) {
      const result = renderDocument({ format, markdown })
      expect(result).toContain('style="text-align:center;border-style:none"')
      expect(result).toContain('colspan="2" rowspan="2"')
      expect(result).toContain('A<br>B')
    }
  })
})
