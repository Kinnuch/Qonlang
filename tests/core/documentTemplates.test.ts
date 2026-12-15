import { describe, expect, it } from 'vitest'
import {
  applyDocumentTemplate,
  documentTemplateParts,
  documentTemplates,
  templateCss,
  templateDesigns
} from '$lib/core/documentTemplates'
import { documentHtmlPage } from '$lib/core/documentFormat'
import { importDocumentSource } from '$lib/core/documentImport'
import { editablePageStyles, pageStyles } from '$lib/core/documentStyles'

const original = 'body { font-size: 15px; }\nnav { display: none !important; }\n'

describe('单页排版模板', () => {
  it.each(documentTemplates)('%s 能通过样式检查，预览与打印均只作用于正文', (id) => {
    const css = templateCss(id)
    const compiled = pageStyles(css)
    expect(compiled.invalid).toBe(false)
    expect(compiled.css).toContain('@scope ([data-doc-content])')
    expect(compiled.css).toContain('light-dark(')
    expect(compiled.css).toContain('@media print')
    expect(compiled.css).toContain('a[class~="qe"]')
    expect(compiled.css).toContain('border-collapse:collapse')
    expect(compiled.css).not.toMatch(/url\(|@import|position:fixed/i)
    expect(editablePageStyles(css)).toBe(css)
    expect(new Set(documentTemplates.map((key) => templateDesigns[key].light.paper)).size).toBe(
      documentTemplates.length
    )
  })

  it.each(documentTemplates)('%s 切换和移除完整保留自定义 CSS，不重复叠加', (id) => {
    for (const custom of ['', original, '\n\n/* imported */\n\n', 'body { --x: 0 }']) {
      const value = applyDocumentTemplate(custom, id)
      expect(documentTemplateParts(value)).toEqual({ id, custom })
      expect(applyDocumentTemplate(value, id)).toBe(value)
      expect(applyDocumentTemplate(applyDocumentTemplate(value, 'journal'), id)).toBe(value)
      expect(applyDocumentTemplate(value, null)).toBe(custom)
    }
  })

  it.each(documentTemplates)('%s 导出 HTML 并重新导入后仍能切换模板', (id) => {
    const css = applyDocumentTemplate(original, id)
    const html = documentHtmlPage({ title: 'Title', markdown: '## Heading\n\nText', css })
    const doc = importDocumentSource('page.html', html, null)
    expect(documentTemplateParts(doc.css)).toEqual({ id, custom: original })
    expect(applyDocumentTemplate(doc.css, null)).toBe(original)
    expect(applyDocumentTemplate(doc.css, 'book')).toBe(applyDocumentTemplate(original, 'book'))
    expect(pageStyles(doc.css)).toEqual(pageStyles(css))
  })

  it('不根据注释标记误删手改的规则', () => {
    const changed = applyDocumentTemplate(original, 'book').replace('#fcf8ee', '#fffafa')
    expect(documentTemplateParts(changed)).toEqual({ id: null, custom: changed })
    expect(applyDocumentTemplate(applyDocumentTemplate(changed, 'manual'), null)).toBe(changed)
  })
})
