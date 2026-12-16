import { sourceLinkAt } from '$lib/core/documentSourceLink'
import { describe, it, expect } from 'vitest'
import { createDoc } from '$lib/core/factory'
import {
  anchorHref,
  documentAnchors,
  findDocumentAnchor,
  linkedAnchor,
  formatAnchorLink,
  formatBookmark,
  validBookmark
} from '$lib/core/documentAnchors'
import {
  documentDestination,
  importDocumentSource,
  readDocumentFiles
} from '$lib/core/documentImport'
import { documentHtmlPage, documentMarkdown, renderDocument } from '$lib/core/documentFormat'

describe('document navigation', () => {
  it('numbers repeated Unicode headings without using fenced, inline code or an existing bookmark', () => {
    const doc = createDoc(null, 'Index')
    doc.markdown =
      '## École **一**\n## École 一\n[]{#école-一}\n`[]{#hidden}`\n~~~\n# Not a section\n~~~\n###### Marked {#my-id}'
    expect(documentAnchors(doc).map((a) => a.key)).toEqual([
      'école-一-1',
      'école-一-2',
      'école-一',
      'my-id'
    ])
    expect(findDocumentAnchor(doc, 'école-一-2')?.ordinal).toBe(1)
    expect(findDocumentAnchor(doc, 'École 一')).toBeUndefined()
    doc.markdown = '## Changed'
    expect(findDocumentAnchor(doc, 'changed')?.title).toBe('Changed')
    expect(findDocumentAnchor(doc, 'école-一-2')).toBeUndefined()
  })
  it('keeps authored IDs inert in the app, detects duplicates and ignores links inside code', () => {
    const d = createDoc(null, 'Page')
    d.format = 'html'
    d.markdown =
      '<a name="old"></a><h1 id="dup">One</h1><p id="dup">Two</p><pre><h2 id="sample">x</h2></pre>'
    expect(documentAnchors(d).map((a) => a.key)).toEqual(['old', 'dup', 'dup'])
    expect(findDocumentAnchor(d, 'dup')).toBeUndefined()
    expect(findDocumentAnchor(d, 'One')).toBeUndefined()
    expect(renderDocument(d)).not.toContain(' id="dup"')
    expect(validBookmark('名字-3')).toBe(true)
    expect(formatBookmark('bad" onclick="hack', true)).toBe('')
  })
  it('only recovers a shortened heading when its unique label agrees with the old address', () => {
    const d = createDoc(null, 'Page')
    d.markdown = '## Ending'
    expect(linkedAnchor(d, 'Earlier Ending', 'Ending')?.key).toBe('ending')
    expect(linkedAnchor(d, 'Missing', 'Ending')).toBeUndefined()
    d.markdown += '\n## Ending'
    expect(linkedAnchor(d, 'Earlier Ending', 'Ending')).toBeUndefined()
  })
  it.each(['html', 'markdown'] as const)(
    'keeps native syntax for %s, including export and re-import',
    (format) => {
      const d = createDoc(null, 'Page'),
        html = format === 'html'
      d.format = format
      const local = anchorHref(d.id, d.id, '地点')
      const other = anchorHref(d.id, 'next:page', 'chapter 2')
      d.markdown = [
        formatAnchorLink(local, 'Go', html),
        formatAnchorLink(other, 'Next', html),
        formatBookmark('地点', html),
        html ? '<h3>End</h3>' : '### End',
        formatAnchorLink('#end', 'Up', html)
      ].join('\n\n')
      expect(renderDocument(d)).toContain('data-doc-link="' + local + '"')
      expect(documentDestination([d], d, local)).toEqual({ page: d, anchor: '地点' })
      expect(documentMarkdown(d)).toContain('[]{#地点}')
      expect(documentMarkdown(d)).toContain('[Next](qon-doc:next%3Apage#chapter%202)')
      const exported = documentHtmlPage(d)
      expect(exported).toContain('href="#qon-section-1"')
      expect(exported).toContain('id="qon-section-2"')
      const reimported = importDocumentSource('back.html', exported, null)
      expect(renderDocument(reimported)).toContain('data-doc-link="' + other + '"')
      expect(findDocumentAnchor(reimported, '地点')?.kind).toBe('bookmark')
      expect(findDocumentAnchor(reimported, 'end')?.title).toBe('End')
      expect(reimported.markdown).not.toContain('qon-section-')
    }
  )
  it('resolves exact page IDs across languages and ignores damaged IDs and unsafe schemes', () => {
    const first = createDoc('a', 'Title'),
      second = createDoc('b', 'Title')
    const href = anchorHref(first.id, second.id, 'Part 1')
    second.title = 'Updated'
    expect(documentDestination([first, second], first, href)).toEqual({
      page: second,
      anchor: 'Part 1'
    })
    for (const bad of [
      '#%xx',
      'qon-doc:gone#one',
      'javascript:alert(1)',
      'file:///docs/a',
      'https://user@document.invalid/'
    ]) {
      expect(documentDestination([first, second], first, bad)).toBeNull()
    }
  })
  it('distinguishes repeated imports of the same book and refuses ambiguous paths', async () => {
    const files = [new File(['Chapter'], 'a.md'), new File(['# Two'], 'b.md')]
    const one = (await readDocumentFiles(files, 'en')).docs
    const two = (await readDocumentFiles(files, 'en')).docs
    const all = [...one, ...two]
    expect(documentDestination(all, two[0], 'b.md#two')?.page).toBe(two[1])
    const manual = { ...two[0], importGroup: undefined }
    expect(documentDestination(all, manual, 'b.md#two')).toBeNull()
    expect(
      documentDestination([...all, { ...one[1], sourcePath: 'https://[' }], one[0], 'b.md#two')
        ?.page
    ).toBe(one[1])
    expect(renderDocument({ ...one[0], markdown: '[Next](b.md#two)' })).toContain(
      'data-doc-link="b.md#two"'
    )
  })
})

describe('keyboard navigation', () => {
  it('ignores examples and chooses the link at the caret, including adjacent links', () => {
    const doc = createDoc(null, 'A')
    doc.markdown = '~~~\n[[sample]]\n~~~\n`[[code]]` [one](#a)[two](qon-doc:d#b)'
    for (const [word, result] of [
      ['sample', undefined],
      ['code', undefined],
      ['[two]', '[two](qon-doc:d#b)'],
      ['one', '[one](#a)']
    ] as const) {
      const at = doc.markdown.indexOf(word)
      expect(sourceLinkAt(doc, at, at)).toBe(result)
    }
    doc.format = 'html'
    doc.markdown =
      '<pre><a href="#x">sample</a></pre><a href="#old"><span data-qon-ref="qon:lexeme:z">target</span></a>'
    for (const word of ['sample', 'target']) {
      const at = doc.markdown.indexOf(word)
      expect(sourceLinkAt(doc, at, at)).toBe(
        word === 'sample' ? undefined : '<span data-qon-ref="qon:lexeme:z">target</span>'
      )
    }
  })
})

describe('single-click targets in document source', () => {
  it('keeps addresses, markup and images editable while allowing clicks on text', () => {
    const doc = createDoc(null, 'Sample')
    doc.markdown =
      '[Read here](qon-doc:next#topic) [[lexeme:word|label]] ![image](https://example.org/image.png) \\[literal](#test)'
    const click = (part: string): string | undefined => {
      const pos = doc.markdown.indexOf(part)
      expect(pos).toBeGreaterThanOrEqual(0)
      return sourceLinkAt(doc, pos, pos + 1, true)
    }
    expect(click('Read')).toBe('[Read here](qon-doc:next#topic)')
    expect(click('label')).toBe('[[lexeme:word|label]]')
    for (const part of ['[Read', 'next', 'word', 'image', 'literal'])
      expect(click(part)).toBeUndefined()
    const inside = doc.markdown.indexOf('next')
    expect(sourceLinkAt(doc, inside, inside)).toBe('[Read here](qon-doc:next#topic)')
    doc.format = 'html'
    doc.markdown =
      '<a href="#here"><em>Read</em></a><pre><a href="#a">code</a></pre><a href="#b"><span data-qon-ref="qon:lexeme:abc">word</span></a>'
    expect(click('Read')).toContain('href="#here"')
    expect(click('word')).toBe('<span data-qon-ref="qon:lexeme:abc">word</span>')
    for (const part of ['href', '<em', 'code', 'abc']) expect(click(part)).toBeUndefined()
  })
})
