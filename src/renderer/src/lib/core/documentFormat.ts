import { documentImage, renderFormula } from './documentMedia'
import { projectReadingHeight } from '../script/spacing'
/** 项目文档的格式与安全预览。parse5 只生成普通数据树，不创建 DOM、执行脚本或加载资源。 */
import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5'
import type { DocPage, DocFont } from './model'
import {
  documentFontStyles,
  pageStyles,
  safeInlineStyle,
  editablePageStyles,
  usedDocumentFonts
} from './documentStyles'
import { mdToHtml, projectLink, embedAttributes, EMBED_STYLES, type MdOptions } from './markdown'

type Node = DefaultTreeAdapterTypes.ChildNode
const tags = new Set(
  'p div section article main nav aside header footer details summary figure figcaption ruby rt rp cite time address h1 h2 h3 h4 h5 h6 span strong b bdi em i u s del sub sup small mark abbr br hr pre code kbd samp var q blockquote ul ol li dl dt dd table thead tbody tfoot tr td th caption a'.split(
    ' '
  )
)
const dropped = new Set(
  'script style iframe frame frameset object embed template noscript noembed noframes xmp plaintext svg math head title base link meta img picture source audio video track canvas form input button select textarea option'.split(
    ' '
  )
)
export const escapeDocumentText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const documentFormat = (doc: Pick<DocPage, 'format'>): 'markdown' | 'html' =>
  doc.format === 'html' ? 'html' : 'markdown'

function textWithLinks(text: string, opts: MdOptions): string {
  const out: string[] = []
  let at = 0
  for (const match of text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    out.push(
      escapeDocumentText(text.slice(at, match.index)),
      mdToHtml(match[0], opts).replace(/^<p>|<\/p>$/g, '')
    )
    at = match.index! + match[0].length
  }
  out.push(escapeDocumentText(text.slice(at)))
  return out.join('')
}

/** 只输出本模块写死的标签与属性。导入页的样式钩子使用独立的属性名称，事件、资源与链接目标都需重新校验。 */
export function safeDocumentHtml(source: string, opts: MdOptions = {}, styled = false): string {
  const root = parseFragment(source, { sourceCodeLocationInfo: !!opts.sourceTags })
  // 原始标签保留在内存中。可视化编辑器只拿到原有属性和未显示片段的序号。
  const preservePart = (loc?: { startOffset: number; endOffset: number } | null): string =>
    opts.sourceTags && loc
      ? '<!--qon-source-' +
        (opts.sourceTags.push(source.slice(loc.startOffset, loc.endOffset)) - 1) +
        '-->'
      : ''
  const preserve = (node: Node): string => preservePart(node.sourceCodeLocation)
  const walk = (node: Node, links = true, depth = 0, snapshot = false): string => {
    if (depth > 128) return preserve(node)
    if (node.nodeName === '#text')
      return links && !opts.keepSource
        ? textWithLinks((node as DefaultTreeAdapterTypes.TextNode).value, opts)
        : escapeDocumentText((node as DefaultTreeAdapterTypes.TextNode).value)
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml')
      return preserve(node)
    const tag = node.tagName
    const value = (name: string): string =>
      node.attrs.find((attr) => attr.name === name)?.value ?? ''
    // 在其他工程中暂时找不到原引用时，保留静态的卡片和标记，但不启用跳转。
    const token = value('data-qon-inline')
    const inline = (tag === 'a' || tag === 'span') && token && !/[\]\r\n]/.test(token) ? token : ''
    if (inline) {
      const link = opts.resolve?.(inline)
      if (link?.target) return projectLink(inline, { ...opts, resolve: () => link })
      snapshot = true
    }
    if (tag === 'img' && documentImage(value('src'))) {
      return '<img src="' + value('src') + '" alt="' + escapeDocumentText(value('alt')) + '">'
    }
    if (dropped.has(tag)) return preserve(node)
    if (tag === 'span' && value('data-qon-formula')) {
      const tex = value('data-qon-formula')
      if (opts.keepSource)
        return (
          '<span data-qon-formula="' +
          escapeDocumentText(tex).replace(/\r?\n/g, '&#10;') +
          '"></span>'
        )
      const math = renderFormula(tex)
      return (
        '<span data-qon-formula="' +
        escapeDocumentText(tex) +
        '"' +
        (opts.visual ? ' contenteditable="false"' : '') +
        '>' +
        (math || escapeDocumentText(tex)) +
        '</span>'
      )
    }
    const children = node.childNodes
      .map((child) =>
        walk(
          child,
          links && tag !== 'code' && tag !== 'pre' && tag !== 'a' && !snapshot,
          depth + 1,
          snapshot
        )
      )
      .join('')
    if (!tags.has(tag))
      return (
        preservePart(node.sourceCodeLocation?.startTag) +
        children +
        preservePart(node.sourceCodeLocation?.endTag)
      )
    const embed = embedAttributes(value('data-qon-ref'), opts)
    let attrs = embed
    if (opts.exportLinks && /^qon:[a-z]+:[^\]\r\n]+$/i.test(value('data-qon-ref')))
      attrs += ' data-qon-ref="' + escapeDocumentText(value('data-qon-ref')) + '"'
    if (opts.exportLinks && inline) attrs += ' data-qon-inline="' + escapeDocumentText(inline) + '"'
    if (snapshot) {
      const names = value('class')
        .split(/\s+/)
        .filter((name) =>
          /^(?:qe(?:-primary|-word|-line|-caption|-analysis)?|wl|missing|data)$/.test(name)
        )
      if (names.length) attrs += ' class="' + names.join(' ') + '"'
    }
    const loc = node.sourceCodeLocation?.startTag
    if (opts.sourceTags && loc)
      attrs +=
        ' data-doc-node="' +
        (opts.sourceTags.push(source.slice(loc.startOffset, loc.endOffset)) - 1) +
        '"'
    if (tag === 'a' && !embed && !snapshot) {
      const href = value('href')
      try {
        const url = new URL(href)
        if (
          (url.protocol === 'https:' || url.protocol === 'http:') &&
          !url.username &&
          !url.password
        )
          attrs += ` href="${escapeDocumentText(url.href)}" target="_blank" rel="noopener noreferrer"`
      } catch {
        if (styled && href && !/^[a-z][a-z0-9+.-]*:/i.test(href.trim()) && !/\p{Cc}/u.test(href)) {
          attrs += ' href="#" data-doc-link="' + escapeDocumentText(href) + '"'
        }
      }
    }
    if (styled) {
      for (const [name, target] of [
        ['id', 'data-doc-anchor'],
        ['class', 'data-doc-class'],
        ['title', 'title'],
        ['lang', 'lang']
      ]) {
        if (value(name)) attrs += ' ' + target + '="' + escapeDocumentText(value(name)) + '"'
      }
    }
    if (value('style')) {
      let style = safeInlineStyle(value('style'))
      if (!styled)
        style = style
          .split(';')
          .filter((part) =>
            /^(?:color|background-color|font-(?:weight|family|style|size)|text-align|text-decoration|vertical-align|border(?:-style)?):/i.test(
              part
            )
          )
          .join(';')
      if (style) attrs += ' style="' + escapeDocumentText(style) + '"'
    }
    if (tag === 'td' || tag === 'th')
      for (const name of ['colspan', 'rowspan']) {
        const n = value(name)
        if (/^[1-9]\d?$/.test(n)) attrs += ` ${name}="${n}"`
      }
    if (tag === 'ol' && /^-?\d{1,6}$/.test(value('start'))) attrs += ` start="${value('start')}"`
    if (/^(?:ltr|rtl|auto)$/.test(value('dir'))) attrs += ` dir="${value('dir')}"`
    return tag === 'br' || tag === 'hr' ? `<${tag}>` : `<${tag}${attrs}>${children}</${tag}>`
  }
  return root.childNodes.map((node) => walk(node)).join('')
}

export function renderDocument(
  doc: Pick<DocPage, 'format' | 'markdown' | 'css' | 'sourcePath'>,
  opts: MdOptions = {}
): string {
  return documentFormat(doc) === 'html'
    ? safeDocumentHtml(doc.markdown, opts, !!(doc.css || doc.sourcePath))
    : mdToHtml(doc.markdown, { ...opts, rich: (raw) => safeDocumentHtml(raw, opts) })
}

/** HTML 导出只含净化过的正文；标题也转义，不让文档标题进入HTML语法。 */
export function documentHtmlPage(
  doc: Pick<DocPage, 'title' | 'format' | 'markdown' | 'css' | 'sourcePath'>,
  opts: MdOptions = {},
  lineHeight?: number,
  fonts?: DocFont[]
): string {
  const leading = projectReadingHeight(lineHeight) ?? 1.6
  const css = editablePageStyles(doc.css)
  // 正文保留净化后的展示内容，编辑用属性不进入活动样式表。只带上本页实际用到的字体。
  const rendered = renderDocument(doc, { ...opts, exportLinks: true })
  const faceStyles = documentFontStyles(
    usedDocumentFonts([{ markdown: rendered, css, format: 'html' }], fonts)
  )
  const origin =
    doc.sourcePath &&
    /^https?:\/\//i.test(doc.sourcePath) &&
    !/^https?:\/\/[^/]*@/i.test(doc.sourcePath)
      ? ' data-qon-origin="' + escapeDocumentText(doc.sourcePath.split(/[?#]/)[0]) + '"'
      : ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:"><title>${escapeDocumentText(doc.title)}</title><style>@page{size:A4;margin:20mm}body{font-family:'Gentium Plus','Noto Serif SC',serif;font-size:11pt;line-height:${leading};padding:24px}img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #999;padding:3px 8px}code{font-family:Consolas,monospace;background:#f2f2f2;padding:0 3px}pre{background:#f4f4f4;padding:8px;white-space:pre-wrap}blockquote{border-inline-start:3px solid #bbb;margin:0;padding-inline-start:10px;color:#555}a{color:inherit}.wl{text-decoration:none;border-bottom:1px solid #bbb}${EMBED_STYLES}${faceStyles}</style><style data-qon-css="${escapeDocumentText(css)}">${pageStyles(doc.css).css}</style></head><body><div data-doc-content data-qon-document="1"${origin}>${doc.sourcePath ? '' : '<h1>' + escapeDocumentText(doc.title) + '</h1>'}${rendered}</div></body></html>`
}

/** HTML 页导出 Markdown：按安全正文的结构转换，项目链接原样留下；不执行用户HTML。 */
export function documentMarkdown(doc: Pick<DocPage, 'format' | 'markdown'>): string {
  if (documentFormat(doc) === 'markdown') return doc.markdown
  const walk = (node: Node, depth = 0): string => {
    if (depth > 128) return ''
    if (node.nodeName === '#text') return (node as DefaultTreeAdapterTypes.TextNode).value
    if (
      'tagName' in node &&
      (node.tagName === 'img' ||
        node.tagName === 'table' ||
        (node.tagName === 'span' &&
          node.attrs.some((a) => a.name === 'data-qon-formula' || a.name === 'style')))
    ) {
      const markup = safeDocumentHtml(serializeOuter(node), { keepSource: true })
      return node.tagName === 'table' ? '\n\n' + markup.replace(/\r?\n/g, '&#10;') + '\n\n' : markup
    }
    if (
      !('tagName' in node) ||
      node.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      dropped.has(node.tagName)
    )
      return ''
    const body = node.childNodes.map((child) => walk(child, depth + 1)).join('')
    if (/^h[1-6]$/.test(node.tagName)) return `\n${'#'.repeat(Number(node.tagName[1]))} ${body}\n`
    if (node.tagName === 'sup' || node.tagName === 'sub')
      return '<' + node.tagName + '>' + body + '</' + node.tagName + '>'
    if (node.tagName === 'strong' || node.tagName === 'b') return `**${body}**`
    if (node.tagName === 'em' || node.tagName === 'i') return `*${body}*`
    if (node.tagName === 'pre') return `\n\`\`\`\n${body}\n\`\`\`\n`
    if (node.tagName === 'code') return body
    if (node.tagName === 'ol' || node.tagName === 'ul')
      return (
        node.childNodes
          .filter((c) => 'tagName' in c && c.tagName === 'li')
          .map((li, i) => (node.tagName === 'ol' ? i + 1 + '. ' : '- ') + walk(li, depth + 1))
          .join('\n') + '\n\n'
      )
    if (node.tagName === 'a') {
      const href = node.attrs.find((a) => a.name === 'href')?.value
      if (href && /^https?:\/\/[^\s]+$/i.test(href))
        return '[' + body + '](' + href.replaceAll(')', '%29') + ')'
    }
    if (node.tagName === 'br') return '\n'
    if (['p', 'div', 'blockquote', 'tr', 'section', 'article'].includes(node.tagName))
      return `${body}\n\n`
    if (node.tagName === 'td' || node.tagName === 'th') return `${body} | `
    return body
  }
  return parseFragment(doc.markdown)
    .childNodes.map((node) => walk(node))
    .join('')
    .trim()
}

/** 词条例句检索只读HTML可见文字，不把标签或属性误当作造语正文。 */
export function documentTextLines(doc: Pick<DocPage, 'format' | 'markdown'>): string[] {
  if (documentFormat(doc) === 'markdown') return doc.markdown.split(/\n+/)
  const root = parseFragment(safeDocumentHtml(doc.markdown))
  const text = (node: Node): string =>
    node.nodeName === '#text'
      ? (node as DefaultTreeAdapterTypes.TextNode).value
      : 'childNodes' in node
        ? node.childNodes.map(text).join('') +
          ('tagName' in node &&
          [
            'p',
            'div',
            'li',
            'tr',
            'section',
            'article',
            'h1',
            'h2',
            'h3',
            'h4',
            'h5',
            'h6',
            'br'
          ].includes(node.tagName)
            ? '\n'
            : '')
        : ''
  return root.childNodes.map(text).join('').split(/\n+/)
}
