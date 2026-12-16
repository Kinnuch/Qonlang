import { describe, expect, it } from 'vitest'
import { appendDefinition, changeNote, newNote, notesIn, htmlNote } from '$lib/core/documentNotes'
import { renderDocument, documentHtmlPage, documentMarkdown } from '$lib/core/documentFormat'
import { importDocumentSource } from '$lib/core/documentImport'
import { createDoc } from '$lib/core/factory'
describe('document notes', () => {
  it('numbers by appearance, ignores fenced and inline code and preserves literal text', () => {
    const page = createDoc(null, 'Demo')
    page.markdown =
      'A[^x] B[^side-1] C[^x] `[^x]`\n\n~~~\n[^xx]: Code\n~~~\n\n[^x]: test & <img src=x>\n[^side-1]: 注解'
    expect(notesIn(page).size).toBe(2)
    const html = renderDocument(page)
    expect(html.match(/data-note-go="qon-foot-x"/g)).toHaveLength(2)
    expect(html).toContain('qon-ref-x-2')
    expect(html.match(/class="qon-footnotes"/g)).toHaveLength(1)
    expect(html).toContain('qon-sidenote')
    expect(html).toContain('<code>[^x]</code>')
    expect(html).toContain('&lt;img src=x&gt;')
    expect(html).not.toContain('<img')
    expect(renderDocument(page, { visual: true })).toContain('data-note-definition')
    expect(changeNote(page, 'x', null)).toContain('`[^x]`')
    expect(changeNote(page, 'x', 'Edited')).toContain('[^x]: Edited')
  })
  it.each(['markdown', 'html'] as const)(
    'preserves native %s notes across export, import, editing and deletion',
    (format) => {
      const page = createDoc(null, 'Demo')
      page.format = format
      const n = newNote(page, 'footnote', '第一条 <test> & "quotes"')
      page.markdown =
        format === 'html' ? '<p>A' + htmlNote(n) + '</p>' : appendDefinition('A[^1]', n)
      const side = newNote(page, 'sidenote', 'side conversation')
      page.markdown =
        format === 'html'
          ? page.markdown + '<p>B' + htmlNote(side) + '</p>'
          : appendDefinition(page.markdown + '\n\nB[^side-1]', side)
      expect(newNote(page, 'footnote', 'new').id).toBe('2')
      expect(notesIn(page).size).toBe(2)
      expect(documentMarkdown(page)).toContain('[^side-1]: side conversation')
      const out = documentHtmlPage(page)
      expect(out).toContain('id="qon-foot-1"')
      const imported = importDocumentSource('back.html', out, null)
      expect(notesIn(imported).get('1')?.text).toBe(n.text)
      expect(notesIn(imported).get('side-1')?.text).toBe(side.text)
      expect(renderDocument(imported).match(/data-qon-footnotes/g)).toHaveLength(1)
      imported.markdown = changeNote(imported, '1', 'changed')
      expect(notesIn(imported).get('1')?.text).toBe('changed')
      imported.markdown = changeNote(imported, '1', null)
      expect(notesIn(imported).size).toBe(1)
      expect(imported.markdown).not.toContain('qon-ref-1')
    }
  )
})

describe('visual note labels', () => {
  it.each(['markdown', 'html'] as const)(
    'distinguishes adjacent %s notes with the same number and escapes hover text',
    (format) => {
      const doc = createDoc(null, 'Test')
      doc.format = format
      doc.markdown =
        format === 'markdown'
          ? 'A[^1][^side-1]\n\n[^1]: first <img> & "text"\n[^side-1]: second'
          : '<p>A<span data-qon-note="footnote" data-note-id="1">first &lt;img&gt; &amp; "text"</span><span data-qon-note="sidenote" data-note-id="side-1">second</span></p>'
      const original = doc.markdown
      const html = renderDocument(doc, {
        visual: true,
        noteLabels: { footnote: '脚注', sidenote: '旁注' }
      })
      expect(html).toContain('>脚注 1</span>')
      expect(html).toContain('>旁注 1</span>')
      expect(html).toContain('data-note-text="first &lt;img&gt; &amp; &quot;text&quot;"')
      expect(html).not.toContain('<img>')
      expect(html.match(/role="button" tabindex="0"/g)).toHaveLength(2)
      expect(renderDocument(doc)).not.toContain('data-note-kind')
      expect(doc.markdown).toBe(original)
    }
  )
})
