import { describe, expect, it } from 'vitest'
import { documentHtmlPage } from '$lib/core/documentFormat'
import {
  importDocumentSource,
  readDocumentFiles,
  selectedDocumentFonts,
  type DocumentBatch
} from '$lib/core/documentImport'
import { applyDocumentTemplate, documentTemplateParts } from '$lib/core/documentTemplates'
import { usedDocumentFonts } from '$lib/core/documentStyles'
import { prepareDocumentFonts } from '$lib/core/documentFontImport'
import type { DocFont } from '$lib/core/model'

const original: DocFont = { family: 'QonDoc-Page', source: 'data:font/otf;base64,T1RUTwAAAAA=' }
const other: DocFont = { ...original, source: 'data:font/otf;base64,T1RUTwAAAQA=' }
const bold: DocFont = { ...original, bold: true, source: 'data:font/otf;base64,T1RUTwAAAQM=' }
const secret: DocFont = {
  ...original,
  family: 'QonDoc-Unused',
  source: 'data:font/otf;base64,T1RUTwAAAgA='
}
const doc = importDocumentSource(
  'demo.html',
  '<style>body { font-family: "QonDoc-Page",serif; }</style><p>QonDoc-Page</p>',
  null
)
const batch = (fonts: DocFont[], page = doc): DocumentBatch => ({
  docs: [page],
  fontsByPage: new Map([[page.id, fonts]]),
  errors: []
})

describe('导入字体避免同名字族覆盖和无关资源外带', () => {
  it('同名异源整族改名，不覆盖现有字体、不修改项目和导入原件，重复导入复用', () => {
    const list = [original]
    const incoming = batch([other, bold])
    const staged = prepareDocumentFonts(incoming, list)
    expect(staged.docs[0].css).toContain('"QonDoc-Page-2"')
    expect(staged.docs[0].markdown).toBe(doc.markdown)
    expect(doc.css).not.toContain('Page-2')
    expect(other.family).toBe('QonDoc-Page')
    const saved = selectedDocumentFonts(staged.docs, staged.fontsByPage, list)
    expect(saved.map((x) => x.family)).toEqual(['QonDoc-Page', 'QonDoc-Page-2', 'QonDoc-Page-2'])
    expect(saved.map((x) => x.source)).toEqual([original.source, other.source, bold.source])
    expect(list).toEqual([original])
    const reloaded = prepareDocumentFonts(incoming, saved)
    expect(reloaded.docs[0].css).toEqual(staged.docs[0].css)
    expect(selectedDocumentFonts(reloaded.docs, reloaded.fontsByPage, saved)).toEqual(saved)
  })
  it('同一批的同名冲突分别分配，可只确认第二页，已有同名字族不受影响', async () => {
    const markup = (font: DocFont) => documentHtmlPage(doc, {}, 1.6, [font])
    const read = await readDocumentFiles(
      [
        new File([markup(original)], 'a.html'),
        new File([markup(other)], 'b.html'),
        new File([markup(other)], 'c.html')
      ],
      null
    )
    const staged = prepareDocumentFonts(read)
    expect(staged.docs[0].css).toBe(doc.css)
    expect(staged.docs[1].css).toContain('QonDoc-Page-2')
    expect(staged.docs[2].css).toBe(staged.docs[1].css)
    const chosen = selectedDocumentFonts([staged.docs[1]], staged.fontsByPage)
    expect(chosen).toHaveLength(1)
    expect(chosen[0].source).toBe(other.source)
    expect(chosen[0].family).toBe('QonDoc-Page-2')
  })
  it('只改字体声明和被字体引用的变量，不改源码文字、属性、注释、字符串或模板标记', () => {
    const css = applyDocumentTemplate(
      '/* QonDoc-Page */ body{--face: "QonDoc-Page"; --unused: QonDoc-Page} p{font-family:var(--face)} em{font:italic 11px/1.5 QonDoc-Page, serif} a:after{content:"QonDoc-Page"}',
      'book'
    )
    const markdown =
      '<p style="font-family:&quot;QonDoc-Page&quot;" title="QonDoc-Page">QonDoc-Page</p><!-- QonDoc-Page --><pre>style="font-family: QonDoc-Page"</pre>'
    const staged = prepareDocumentFonts(batch([other], { ...doc, css, markdown }), [original])
    const next = staged.docs[0]
    expect(next.markdown).toBe(
      markdown.replace('&quot;QonDoc-Page&quot;', '&quot;QonDoc-Page-2&quot;')
    )
    expect(next.css).toContain('/* QonDoc-Page */')
    expect(next.css).toContain('--face: "QonDoc-Page-2"; --unused: QonDoc-Page')
    expect(next.css).toContain('italic 11px/1.5 QonDoc-Page-2, serif')
    expect(next.css).toContain('content:"QonDoc-Page"')
    expect(documentTemplateParts(next.css).id).toBe('book')
  })
  it('CSS 注释、内容、无关变量、文字、HTML 注释、Markdown 代码不带出无关字体', () => {
    const css =
      '/* font-family: QonDoc-Unused */ body{--unused: QonDoc-Unused; font-family:"QonDoc-Page"} p::after{content:"QonDoc-Unused"}'
    const markdown =
      '<pre>style="font-family:QonDoc-Unused"</pre><!-- <b style="font-family:QonDoc-Unused">sample</b> -->'
    const html = { ...doc, css, markdown }
    expect(usedDocumentFonts([html], [original, secret])).toEqual([original])
    expect(documentHtmlPage(html, {}, 1.6, [original, secret])).not.toContain(secret.source)
    const code = String.fromCharCode(96)
    const styled = '<span style="font-family: QonDoc-Unused">test</span>'
    const source =
      code +
      styled +
      code +
      '\n' +
      code.repeat(3) +
      '\n' +
      styled +
      '\n' +
      code.repeat(3) +
      '\n<span style="font-family: QonDoc-Page">AB</span>'
    expect(usedDocumentFonts([{ markdown: source }], [original, secret])).toEqual([original])
  })
  it('适配真实内联字体、变量回退、规则中的引号和大小写，不截短更长的字族名', () => {
    expect(
      usedDocumentFonts(
        [
          {
            markdown: '<span style="font-family:var(--missing, &quot;qondoc-page&quot;)">X</span>',
            format: 'html'
          }
        ],
        [original]
      )
    ).toEqual([original])
    expect(
      usedDocumentFonts(
        [{ markdown: '', css: 'body {font-family:"QonDoc-Page Extra",QonDoc-Unused-2;}' }],
        [original, secret]
      )
    ).toEqual([])
    const source = prepareDocumentFonts(batch([secret, original]), [original])
    expect(source.fontsByPage.get(doc.id)).toEqual([original])
  })
})
