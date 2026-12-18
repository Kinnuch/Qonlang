import { describe, it, expect } from 'vitest'
import { createDoc, createProject } from '$lib/core/factory'
import {
  documentFormat,
  renderDocument,
  documentHtmlPage,
  documentMarkdown,
  documentTextLines
} from '$lib/core/documentFormat'
import { documentLatex, latexProjectZip } from '$lib/core/documentLatex'
import { documentAnchors } from '$lib/core/documentAnchors'
import { sourceLinkAt } from '$lib/core/documentSourceLink'
import { changeNote, notesIn } from '$lib/core/documentNotes'
import { importDocumentSource, readDocumentFiles } from '$lib/core/documentImport'
import {
  projectFromFolder,
  projectToFolder,
  serializeProject,
  parseProject
} from '$lib/core/serialize'
import {
  texPreamble,
  texText,
  texHref,
  texBody,
  texLinkAt,
  texTitle,
  untexText
} from '$lib/core/latexSyntax'
import { latexEdit, latexTableAt } from '$lib/ui/documentLatexSource'
import type { InsertCommand } from '$lib/ui/documentSource'
import { formatDocEmbed } from '$lib/core/docEmbeds'

const tex = String.raw
const sample = tex`\documentclass{article}
\title{A \& B}
\usepackage{amsmath,hyperref}
\begin{document}
\maketitle
\section[short]{Main}
\label{one}
\textbf{bold \emph{inside}} $\frac{1}{2}$ \footnote{word}
\marginpar{side}
\begin{enumerate}
\item First
\item Second
\end{enumerate}
\begin{tabular}{|l|r|} left & right \\[2pt] a \& b & d\footnote{table note} \\ \end{tabular}
\ref{one}
\end{document}`
const make = (markdown: string) => ({
  ...createDoc(null, 'test'),
  format: 'latex' as const,
  markdown
})
const png = 'data:image/png;base64,iVBORw0KGgo='
describe('LaTeX 文档', () => {
  it('按源码保存、集中预览并导出带有标题、数学、表格、注释和链接的全文', () => {
    const d = importDocumentSource('article.tex', sample, null)
    expect(documentFormat(d)).toBe('latex')
    expect(d.title).toBe('A & B')
    const html = renderDocument(d)
    for (const part of [
      '<h1',
      '<strong>bold <em>inside</em></strong>',
      '<math',
      '<ol>',
      '<table>',
      'a &amp; b',
      'table note',
      'qon-footnotes',
      'qon-sidenote',
      'data-doc-link="#one"'
    ])
      expect(html).toContain(part)
    expect(documentAnchors(d).some((x) => x.key === 'one')).toBe(true)
    expect(documentHtmlPage(d).match(/<h1\b/g)).toHaveLength(2)
    expect(documentMarkdown(d)).toContain('**bold *inside***')
    expect(documentTextLines(d).join(' ')).toContain('First')
    expect(documentLatex(d).source).toEqual(sample)
    expect(
      texBody(tex`\documentclass{article}\begin{document}x\end{document}`).start
    ).toBeGreaterThan(0)
    expect(renderDocument(make(tex`\documentclass{article}\begin{document}x\end{document}`))).toBe(
      'x'
    )
  })
  it('不识别注释、行内代码、代码块中的伪指令，不执行外部宏或资源', () => {
    const body = tex`one % \end{document}
\verb|\end{document}| \verb|\footnote{fake}|
\begin{lstlisting}\footnote{fake2}\end{lstlisting}
\input{secret.tex}\write18{touch bad}\includegraphics{http://bad/test.png}
\href{javascript:alert(1)}{No}<script>alert(1)</script>
\footnote{real}done`
    const d = make(body),
      html = renderDocument(d)
    expect(d.markdown).toBe(body)
    expect(html).toContain('done')
    expect(html).not.toMatch(/<script|<img|href="javascript:/)
    expect([...notesIn(d).values()].map((n) => n.text)).toEqual(['real'])
    expect(renderDocument(make('{'.repeat(8000)))).toHaveLength(8000)
    expect(texTitle(tex`\section[brief]{Full}`)).toBe('Full')
  })
  it('脚注修改、删除不改变相邻命令', () => {
    const d = make(tex`A\footnote{see \emph{italic}} B\marginpar{margin}`)
    expect(changeNote(d, '1', 'see \\emph{italic}')).toBe(d.markdown)
    expect(changeNote(d, '1', '50%')).toBe(tex`A\footnote{50\%} B\marginpar{margin}`)
    expect(changeNote(d, 'side-1', null)).toBe(tex`A\footnote{see \emph{italic}} B`)
  })
  it('原文、相对图片和名称随单文件与文件夹工程一起往返', async () => {
    const source = tex`\includegraphics[width=\linewidth]{images/fig.png}`
    const result = await readDocumentFiles(
      [
        new File([source], 'note.latex'),
        new File([Uint8Array.from(atob(png.split(',')[1]), (c) => c.charCodeAt(0))], 'fig.png')
      ],
      null
    )
    expect(result.errors).toEqual([])
    const d = result.docs[0]
    expect(renderDocument(d)).toContain(png)
    const p = createProject({ name: 'TeX', template: 'blank', appVersion: '1.4.0', uiLocale: 'zh' })
    p.docs = [d]
    const files = projectToFolder(p)
    expect(Object.keys(files).some((path) => path.endsWith('.tex'))).toBe(true)
    for (const q of [projectFromFolder(files), parseProject(serializeProject(p))]) {
      expect(q.docs[0]).toMatchObject({
        format: 'latex',
        markdown: source,
        latexImages: { 'images/fig.png': png }
      })
    }
    const bytes = latexProjectZip(documentLatex(d))
    expect([...bytes.slice(0, 2)]).toEqual([80, 75])
    const zip = new TextDecoder().decode(bytes)
    expect(zip).toContain('main.tex')
    expect(zip).toContain('images/fig.png')
  })
  it('LaTeX 表格仅修改受支持的矩形表，保留列顺序和选区', () => {
    const edit = latexEdit('', 0, 0, {
      kind: 'table',
      rows: 2,
      columns: 3,
      header: true,
      border: true
    })!
    expect(edit.text).toContain('\\begin{tabular}{|l|l|l|}')
    expect(edit.text[edit.start]).toBe('}')
    const next = latexEdit(edit.text, edit.start, edit.end, {
      kind: 'tableEdit',
      action: 'rowBelow'
    })!
    expect(latexTableAt(next.text, next.start)?.cells).toHaveLength(3)
    expect(latexTableAt(sample, sample.indexOf('left'))).toBeNull()
    expect(
      latexEdit('', 0, 0, { kind: 'table', rows: 700, columns: 800, header: false, border: false })
    ).toBeNull()
  })
  it.each<[InsertCommand, string]>([
    [{ kind: 'heading', level: 2 }, '\\subsection{'],
    [{ kind: 'bold' }, '\\textbf{'],
    [{ kind: 'italic' }, '\\textit{'],
    [{ kind: 'sup' }, '\\textsuperscript{'],
    [{ kind: 'sub' }, '\\textsubscript{'],
    [{ kind: 'font', value: 'Gentium Plus' }, '\\fontspec{'],
    [{ kind: 'size', value: 16 }, '\\fontsize{12pt}'],
    [{ kind: 'color', value: '#112233' }, '\\textcolor[HTML]{112233}'],
    [{ kind: 'background', value: '#abcdef' }, '\\colorbox[HTML]{ABCDEF}'],
    [{ kind: 'ul' }, '\\begin{itemize}'],
    [{ kind: 'ol' }, '\\begin{enumerate}'],
    [{ kind: 'code' }, '\\begin{verbatim}'],
    [{ kind: 'url', url: 'https://example.org/a_b' }, '\\href{'],
    [{ kind: 'formula', value: 'a^2' }, '\\(a^2\\)'],
    [{ kind: 'footnote' }, '\\footnote{'],
    [{ kind: 'sidenote' }, '\\marginpar{']
  ])('工具使用对应命令 %o', (command, part) => {
    const edit = latexEdit('A B C', 2, 3, command)!
    expect(edit.text).toContain(part)
    expect(edit.from).toBe(2)
    expect(edit.to).toBe(3)
    expect(edit.start).toBeLessThanOrEqual(edit.end)
    expect(edit.end).toBeLessThanOrEqual(edit.from + edit.text.length)
  })
  it('包含特殊字符的项目引用和跳转位置原样往返', () => {
    const token = formatDocEmbed('lexeme', 'a_b', { linkOnly: true })
    const link = latexEdit('', 0, 0, { kind: 'insert', value: token, label: 'c&d' })!.text
    const d = make(link)
    expect(sourceLinkAt(d, 0, link.length)).toBe(link)
    expect(texLinkAt(link, link.indexOf('href'), link.indexOf('href'), true)).toBeUndefined()
    expect(
      renderDocument(d, {
        resolve: (inner) => ({ text: inner, target: { kind: 'lexeme', id: 'a_b' } })
      })
    ).toContain('data-id="a_b"')
    expect(documentMarkdown(d)).toBe(token)
    expect(untexText(texText('a_#%{}&~^\\$'))).toBe('a_#%{}&~^\\$')
    expect(texHref('https://example.org', 'a&b')).toContain('a\\&b')
  })
  it('组合导言不重复包裹，其他格式的表格图片只写一次', () => {
    expect(
      texPreamble(tex`\begin{document}ABC\end{document}`).match(/\\begin\{document\}/g)
    ).toHaveLength(1)
    const data = documentLatex({
      ...make('<table><tr><td><img src="' + png + '"></td></tr></table>'),
      format: 'html'
    })
    expect(Object.keys(data.images)).toEqual(['figure-1.png'])
    expect(data.source).toContain('figure-1.png')
  })
})
