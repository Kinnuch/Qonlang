import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import type { DocPage } from './model'
import type { MdOptions } from './markdown'
import { renderDocument } from './documentFormat'
import { documentImage } from './documentMedia'
import { texText, texPreamble, texNote } from './latexSyntax'
import { zipFiles } from '../export/zip'

export function latexImageName(url: string, index: number): string {
  return (
    'figure-' +
    index +
    '.' +
    (url.startsWith('data:image/jpeg;') ? 'jpg' : url.slice(11, url.indexOf(';')))
  )
}

/** 跨格式导出读取已经净化的排版树，普通文字按 TeX 转义。LaTeX 全文则保留原始导言和宏。 */
export function documentLatex(
  page: DocPage,
  options: MdOptions = {}
): { source: string; images: Record<string, string> } {
  if (page.format === 'latex') {
    const images: Record<string, string> = {}
    for (const [name, data] of Object.entries(page.latexImages ?? {})) {
      if (
        /^(?:[\p{L}\p{N}_. -]+\/)*[\p{L}\p{N}_. -]+\.(?:png|jpe?g|webp|gif)$/iu.test(name) &&
        !name.split('/').some((n) => n === '.' || n === '..') &&
        page.markdown.includes('{' + name + '}') &&
        documentImage(data)
      )
        images[name] = data
    }
    return { source: texPreamble(page.markdown, page.sourcePath ? '' : page.title), images }
  }
  const images: Record<string, string> = {}
  const html = renderDocument(page, { ...options, exportLinks: true })
  const walk = (node: Tree.ChildNode, depth: number): string => {
    if (depth > 120) return ''
    if (node.nodeName === '#text') return texText((node as Tree.TextNode).value)
    if (!('tagName' in node)) return ''
    const attr = (name: string): string => node.attrs.find((a) => a.name === name)?.value ?? ''
    const has = (name: string): boolean => node.attrs.some((a) => a.name === name)
    if (has('data-qon-footnotes')) return ''
    if (has('data-qon-note-out'))
      return texNote(
        attr('data-note-kind') === 'sidenote' ? 'sidenote' : 'footnote',
        attr('data-note-text')
      )
    if (attr('data-qon-formula')) return '\\(' + attr('data-qon-formula') + '\\)'
    if (node.tagName === 'img' && documentImage(attr('src'))) {
      const src = attr('src'),
        name = latexImageName(src, Object.keys(images).length + 1)
      images[name] = src
      return '\\includegraphics[width=\\linewidth]{' + name + '}'
    }
    const tag = node.tagName
    if (tag === 'tr')
      return (
        node.childNodes
          .filter((c) => 'tagName' in c && ['td', 'th'].includes(c.tagName))
          .map((c) => walk(c, depth + 1).trim())
          .join(' & ') + ' \\\\\n'
      )
    const content = node.childNodes.map((c) => walk(c, depth + 1)).join('')
    if (/^h[1-6]$/.test(tag))
      return (
        '\n\\' +
        ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph', 'subparagraph'][
          Number(tag[1]) - 1
        ] +
        '{' +
        content +
        '}\n'
      )
    if (tag === 'a') {
      const href = attr('data-doc-link') || attr('href')
      if (href.startsWith('#') && href.length > 1)
        return '\\hyperlink{' + texText(href.slice(1)) + '}{' + content + '}'
      if (/^(?:https?:|qon-doc:)/i.test(href))
        return '\\href{' + texText(href) + '}{' + content + '}'
    }
    if (has('data-qon-bookmark')) return '\\hypertarget{' + texText(attr('data-doc-anchor')) + '}{}'
    if (tag === 'table') {
      const rows = node.childNodes
        .flatMap((n) =>
          'tagName' in n && ['thead', 'tbody', 'tfoot'].includes(n.tagName) ? n.childNodes : [n]
        )
        .filter((r): r is Tree.Element => 'tagName' in r && r.tagName === 'tr')
      const cols = Math.max(
        1,
        ...rows
          .slice(0, 10000)
          .map(
            (r) =>
              r.childNodes.filter((c) => 'tagName' in c && ['td', 'th'].includes(c.tagName)).length
          )
      )
      return '\n\\begin{tabular}{' + 'l'.repeat(cols) + '}\n' + content + '\\end{tabular}\n'
    }
    if (tag === 'br') return '\\\\\n'
    if (tag === 'li') return '\\item ' + content.trim() + '\n'
    const inline: Record<string, string> = {
      strong: 'textbf',
      b: 'textbf',
      th: 'textbf',
      i: 'textit',
      em: 'emph',
      code: 'texttt',
      u: 'underline',
      sup: 'textsuperscript',
      sub: 'textsubscript'
    }
    if (Object.hasOwn(inline, tag)) return '\\' + inline[tag] + '{' + content + '}'
    const block: Record<string, string> = { ol: 'enumerate', ul: 'itemize', blockquote: 'quote' }
    if (Object.hasOwn(block, tag))
      return '\n\\begin{' + block[tag] + '}\n' + content + '\\end{' + block[tag] + '}\n'
    return content + (['div', 'p', 'section', 'pre'].includes(tag) ? '\n\n' : '')
  }
  const body = parseFragment(html)
    .childNodes.map((n) => walk(n, 0))
    .join('')
    .trim()
  return { source: texPreamble(body, page.sourcePath ? '' : page.title), images }
}

export function latexProjectZip(data: ReturnType<typeof documentLatex>): Uint8Array {
  const files: Record<string, string | Uint8Array> = { 'main.tex': data.source }
  for (const [name, image] of Object.entries(data.images)) {
    if (!documentImage(image)) continue
    files[name] = Uint8Array.from(atob(image.split(',')[1]), (c) => c.charCodeAt(0))
  }
  return zipFiles(files)
}
