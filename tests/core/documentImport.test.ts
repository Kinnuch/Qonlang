import { describe, it, expect } from 'vitest'
import { createProject } from '$lib/core/factory'
import {
  importDocumentSource,
  readDocumentFiles,
  documentDestination
} from '$lib/core/documentImport'
import { documentHtmlPage, renderDocument } from '$lib/core/documentFormat'
import { pageStyles, documentFontStyles } from '$lib/core/documentStyles'
import {
  projectToFolder,
  projectFromFolder,
  parseProject,
  serializeProject
} from '$lib/core/serialize'

describe('external documents', () => {
  it('previews a UTF-8 batch with linked CSS and reports unreadable sources individually', async () => {
    const files = [
      new File(['\uFEFF# First\r\n\n**one**'], 'first.md'),
      new File(
        [
          '<!doctype html><title>Second</title><link rel="stylesheet" href="/theme.css"><style>p{color:blue}</style><body><p class="note">two</p>'
        ],
        'second.HTML'
      ),
      new File(['.note{font-size:19px}'], 'theme.css'),
      new File([new Uint8Array([255])], 'broken.md')
    ]
    const { docs, errors } = await readDocumentFiles(files, 'lang')
    expect(errors).toEqual(['broken.md'])
    expect(docs.map((x) => [x.title, x.format, x.languageId])).toEqual([
      ['First', 'markdown', 'lang'],
      ['Second', 'html', 'lang']
    ])
    expect(docs[0].markdown).toBe('# First\n\n**one**')
    expect(docs[1].css).toContain('19px')
    expect(docs[1].css).toContain('color:blue')
    expect(docs[1].markdown).not.toMatch(/<title|<style|<link/)
    expect(renderDocument(docs[1])).toContain('data-doc-class="note"')
  })
  it('resolves sibling pages, directory links and fragments against the original path', () => {
    const docs = ['index.html', 'docs/a/index.html', 'docs/b/index.html'].map((p) =>
      importDocumentSource('https://example.test/' + p, '<p>content</p>', null)
    )
    expect(documentDestination(docs, docs[1], '../b/#%E8%AF%8D')).toEqual({
      page: docs[2],
      anchor: '词'
    })
    expect(documentDestination(docs, docs[1], '#x')?.page).toBe(docs[1])
    expect(documentDestination(docs, docs[1], '/')?.page).toBe(docs[0])
    expect(documentDestination(docs, docs[0], 'https://elsewhere.test/')).toBeNull()
  })
  it('keeps the editable body and scoped styles through file and folder round trips', () => {
    const project = createProject({
      name: 'QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.2.4'
    })
    const page = importDocumentSource(
      'chapter.html',
      '<style>.note{font-size:16px}</style><h1 class="note">Heading</h1>',
      null
    )
    project.docs = [page]
    for (const saved of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      expect(saved.docs[0]).toMatchObject({
        format: 'html',
        sourcePath: 'chapter.html',
        css: page.css,
        markdown: page.markdown
      })
      const output = documentHtmlPage(saved.docs[0])
      expect(output.match(/<h1/g)).toHaveLength(1)
      expect(output).toContain('@scope ([data-doc-content])')
      expect(output).toContain('font-size:16px')
    }
  })
  it('treats imported markup as data, rejects forged targets, global style escapes and remote resources', () => {
    const doc = importDocumentSource(
      'x.html',
      '<script>bad()</script><style>@import "https://example.org/"; body{color:red;background:url(https://example.org/);position:fixed}</style><p class="overlay" id="doc-title" style="color:green; background:url(https://example.org/)" onclick="bad()" data-kind="fake">hello</p>',
      null
    )
    const html = documentHtmlPage(doc)
    expect(html).not.toMatch(
      /onclick|@import|example\.org|position:fixed|data-kind="fake"|<script|\sclass="overlay"/
    )
    expect(html).toContain('style="color:green"')
    expect(pageStyles('p{color:red').invalid).toBe(true)
    expect(pageStyles('p{color:red} } body{display:none}').css).toBe('')
    expect(documentFontStyles([{ family: 'bad', source: 'https://example.org' }])).toBe('')
  })
})
