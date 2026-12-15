import { describe, expect, it } from 'vitest'
import { documentHtmlPage, renderDocument } from '$lib/core/documentFormat'
import {
  importDocumentSource,
  readDocumentFiles,
  selectedDocumentFonts
} from '$lib/core/documentImport'
import { importDocumentBatch } from '$lib/core/documentImportBackground'
import { documentFontStyles, editablePageStyles, pageStyles } from '$lib/core/documentStyles'
import type { DocFont } from '$lib/core/model'
import type { MdOptions } from '$lib/core/markdown'

const original = {
  title: 'Chapter <2> & "3"',
  sourcePath: 'https://example.org/book/page/index.html',
  format: 'html' as const,
  css: 'body { font-size:16px; } .note { font-family: QonDoc-Demo } #where { color: #124578 }',
  markdown:
    '<article class="note"><h2 id="where">Title</h2><a href="../two/#next">two</a><span class="term" data-qon-ref="qon:lexeme:L">Word</span></article>'
}
const fonts: DocFont[] = [
  { family: 'QonDoc-Demo', source: 'data:font/otf;base64,T1RUTwAAAAA=' },
  { family: 'QonDoc-Demo', source: 'data:font/woff2;base64,d09GMgAAAAA=', bold: true },
  { family: 'QonDoc-Other', source: 'data:font/otf;base64,T1RUTwAAAAA=' }
]
const opts: MdOptions = {
  resolve: (inner) =>
    inner === 'qon:lexeme:L'
      ? { text: 'New', target: { kind: 'lexeme', id: 'L' } }
      : { text: 'missing' }
}

describe('文档 HTML 往返', () => {
  it('反复导出导入保持类名、锚点、相对链接和引用，不叠加容器或作用域', () => {
    let page = original
    for (let i = 0; i < 3; i++) {
      const html = documentHtmlPage(page, opts, 1.6, fonts)
      const doc = importDocumentSource('renamed.html', html, 'lang')
      expect(doc.sourcePath).toBe(original.sourcePath)
      expect(doc.title).toBe(original.title)
      expect(doc.css).toBe(original.css)
      expect(doc.markdown).not.toMatch(
        /data-doc-content|data-doc-class|data-doc-anchor|data-doc-link|data-kind=/
      )
      expect(doc.markdown).toContain('data-qon-ref="qon:lexeme:L"')
      expect(renderDocument(doc, opts)).toBe(renderDocument(original, opts))
      expect(renderDocument(doc)).not.toContain('data-kind=')
      expect(html.match(/@font-face/g)).toHaveLength(2)
      expect(html).not.toContain('QonDoc-Other')
      page = { ...original, ...doc, css: doc.css!, sourcePath: doc.sourcePath!, format: 'html' }
    }
  })
  it('兼容 1.3.0 的单个打印样式表，恢复可再编辑的标签和选择器', () => {
    const css =
      '.note > p, h2, #where {font-size:20px} body {color:navy} @media (min-width: 32em){ .note .inside {color:red} }'
    const output =
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;"><style>@page{size:A4;margin:20mm}body{padding:24px}.qe-primary{display:block}' +
      documentFontStyles(fonts.slice(0, 1)) +
      pageStyles(css).css +
      '</style></head><body><div data-doc-content>' +
      renderDocument(original, opts) +
      '</div></body></html>'
    const faces: DocFont[] = []
    const page = importDocumentSource('old.html', output, null, new Map(), faces)
    expect(pageStyles(page.css)).toEqual(pageStyles(css))
    expect(renderDocument(page, opts)).toBe(renderDocument(original, opts))
    expect(faces).toHaveLength(1)
    expect(page.css).not.toMatch(/@page|@scope|font-face|data:|padding:24px/)
  })
  it('按当前工程重新解析动态引用，未知引用保留可读文本', () => {
    const html = documentHtmlPage({ ...original, markdown: '<p>[[qon:lexeme:L]]</p>' }, opts)
    const doc = importDocumentSource('out.html', html, null)
    expect(
      renderDocument(doc, {
        resolve: () => ({ text: 'Renamed', target: { kind: 'lexeme', id: 'L' } })
      })
    ).toContain('Renamed')
    expect(renderDocument(doc)).toContain('New')
    expect(renderDocument(doc)).not.toContain('data-id=')
  })
  it('跨工程重导出后保留引用与静态卡片，找回来源时恢复链接', () => {
    const sentence: MdOptions = {
      resolve: (inner) =>
        inner === 'qon:sentence:S'
          ? {
              text: 'First',
              target: { kind: 'sentence', id: 'S' },
              embed: { lines: ['Translation'] }
            }
          : opts.resolve!(inner)
    }
    const out = documentHtmlPage(
      { ...original, markdown: original.markdown + '<p>[[qon:sentence:S]]</p>' },
      sentence
    )
    const noSource = importDocumentSource('no-source.html', out, null)
    const preview = renderDocument(noSource)
    expect(preview).toContain('<bdi class="qe-primary"')
    expect(preview).toContain('Translation')
    expect(preview).not.toMatch(/data-id=|data-kind=/)
    const returned = importDocumentSource('back.html', documentHtmlPage(noSource), null)
    expect(renderDocument(returned, sentence)).toContain('data-id="S"')
    expect(renderDocument(returned, sentence)).toContain('data-id="L"')
  })
  it('保留普通网页自己的容器与样式，伪造预览属性不能直接生成活动目标', () => {
    const page = importDocumentSource(
      'external.html',
      '<style>p{color:red}</style><div data-doc-content><p data-doc-class="priv" data-kind="lexeme" data-id="L">X</p></div>',
      null
    )
    expect(page.markdown).toContain('<div')
    expect(renderDocument(page, opts)).toBe('<div><p>X</p></div>')
    expect(page.css).toBe('p{color:red}')
  })
  it('不把脚本、外部字体、远程样式和链接参数隐藏在可编辑元数据中', () => {
    const html = documentHtmlPage({
      ...original,
      sourcePath: original.sourcePath + '?private=123#where',
      css: '@import "https://outside.invalid"; .term{color:red;POSITION:fixed;background:url(https://outside.invalid)}',
      markdown: '<p class="term">Text</p><script>bad()</script>'
    })
    expect(html).not.toMatch(/outside\.invalid|private=123|@import|POSITION:fixed|bad\(\)/)
    expect(editablePageStyles('.x{')).toBe('')
    expect(importDocumentSource('ok.html', html, null).css).toContain('color:red')
  })
  it('空样式导入时不把默认打印样式写入正文样式', () => {
    const doc = importDocumentSource(
      'empty.html',
      documentHtmlPage({ ...original, css: undefined }),
      null
    )
    expect(doc.css).toBeUndefined()
  })
})

describe('批量导入进度和暂存', () => {
  it('先解析关联 CSS，失败文件也计入进度，只有选中页面带入字体且不会重复', async () => {
    const out = documentHtmlPage(original, opts, 1.6, fonts)
    const files = [
      new File([out], 'one.html'),
      new File(['# Page'], 'two.md'),
      new File([out], 'three.html'),
      new File([new Uint8Array([255])], 'invalid.md'),
      new File(['b{color:navy}'], 'page.css')
    ]
    const progress: number[] = []
    const { docs, fontsByPage, errors } = await readDocumentFiles(files, 'lang', (n) =>
      progress.push(n)
    )
    expect(progress).toEqual([1, 2, 3, 4, 5])
    expect(errors).toEqual(['invalid.md'])
    expect(docs.map((d) => d.title)).toEqual([original.title, 'Page', original.title])
    expect(selectedDocumentFonts([docs[1]], fontsByPage)).toEqual([])
    const faces = selectedDocumentFonts(docs, fontsByPage)
    expect(faces).toHaveLength(2)
    expect(selectedDocumentFonts(docs, fontsByPage, faces)).toEqual(faces)
    expect(fontsByPage.get(docs[0].id)![0]).toBe(fontsByPage.get(docs[2].id)![0])
  })
  it('没有后台线程时也支持取消，不继续处理后续文档', async () => {
    const c = new AbortController(),
      seen: number[] = []
    const files = ['A', 'B', 'C'].map((name) => new File([name], name + '.md'))
    await expect(
      importDocumentBatch(files, null, c.signal, (n) => {
        seen.push(n)
        c.abort()
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(seen).toEqual([1])
    await expect(readDocumentFiles(files, null, undefined, c.signal)).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})
