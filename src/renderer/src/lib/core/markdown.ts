import type { DocumentScriptOptions } from './documentScripts'
import type { NoteRenderer, NoteKind } from './documentNotes'
import {
  markdownFence,
  closesMarkdownFence,
  markdownHtmlTableEnd,
  markdownTableAt,
  markdownCellSpan,
  type MarkdownTable
} from './markdownTable'
/**
 * 极简 Markdown → HTML：标题、段落、无序 / 有序列表、引用、代码块、行内代码 / 粗体 / 斜体 / 链接、表格。
 * `[[目标]]` 视为项目内链接，交给 resolve 回调决定链到哪一条、找没找到。
 */

/** 一条 `[[…]]` 解析出来的样子 */
export interface MdLink {
  /** 找到了：跳到哪个模块的哪一条（sub 再细一层，如阶段、槽位）；没找到就不填 */
  target?: { kind: string; id: string; sub?: string }
  /** 没写 `|显示文字` 时链接上写什么 */
  text: string
  /** 鼠标停上去的说明 */
  title?: string
  /** 未找到的具名词条。使用原始词头而非链接显示别名。 */
  missingWord?: string
  /** 词条、语素这些用数据字体 */
  data?: boolean
  /** 仅传递结构化的项目数据；标签和属性统一在渲染器生成。 */
  embed?: {
    caption?: string
    words?: { morphs: string; gloss: string }[]
    lines?: string[]
  }
}

export interface MdOptions {
  scripts?: DocumentScriptOptions
  notes?: NoteRenderer
  noteLabels?: Record<NoteKind, string>
  addressable?: boolean
  /** 仅项目文档可解析受限的富文本，手册仍沿用原有的 Markdown 排版。 */
  rich?: (html: string) => string
  visual?: boolean
  sourceTags?: string[]
  keepSource?: boolean
  exportLinks?: boolean

  /** 渲染带 {#id} 后缀的手册标题时，为锚点指定前缀。 */
  headingPrefix?: string
  /** 解析 `[[…]]` 里面那一截（含 `|显示文字`）；不给就一律画成「没找到」 */
  resolve?: (inner: string, existingBody?: boolean) => MdLink
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 放进属性里：再把引号也挡掉 */
const attr = (s: string): string => esc(s).replace(/"/g, '&quot;')

/** esc 的反操作：传给 resolve 的是用户原样写的字 */
const unesc = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** 只取当前工程已经解析过的目标，保留原 HTML 元素的文字和排版。 */
export function embedAttributes(reference: string, opts: MdOptions): string {
  if (!reference.startsWith('qon:')) return ''
  const link = opts.resolve?.(reference, true)
  if (!link?.target) return ''
  return targetAttributes(link.target, true) + ' role="link" tabindex="0"'
}

function targetAttributes(target: NonNullable<MdLink['target']>, embedded = false): string {
  const sub = target.sub ? ` data-sub="${attr(target.sub)}"` : ''
  const hover =
    embedded && (target.kind === 'lexeme' || target.kind === 'morpheme') ? ' data-doc-word' : ''
  return ` data-kind="${attr(target.kind)}" data-id="${attr(target.id)}"${sub}${hover}`
}

/** 嵌入可位于段落或表格单元里，采用行内元素，避免浏览器重组外层段落。 */
export function projectLink(inner: string, opts: MdOptions): string {
  if (opts.visual) {
    const body = projectLink(inner, { ...opts, visual: false })
    return (
      '<span contenteditable="false" data-doc-token="' +
      attr('[[' + inner + ']]') +
      '">' +
      body +
      '</span>'
    )
  }
  const [name, ...labels] = inner.split('|')
  const label = labels.join('|')
  const link = opts.resolve?.(inner) ?? { text: name.trim() }
  const txt = esc(label || link.text)
  const cls = 'wl' + (link.data ? ' data' : '')
  const title = link.title ? ` title="${attr(link.title)}"` : ''
  const ref = opts.exportLinks ? ' data-qon-inline="' + attr(inner) + '"' : ''
  if (!link.target) {
    const missing =
      link.missingWord && !opts.exportLinks
        ? ' data-doc-missing-word="' + attr(link.missingWord) + '"'
        : ''
    return '<span class="' + cls + ' missing"' + (missing || title) + ref + '>' + txt + '</span>'
  }
  const attrs = targetAttributes(link.target, name.startsWith('qon:')) + ref
  const embed = !label && link.embed
  if (!embed) return `<a class="${cls}"${attrs}${title} href="#">${txt}</a>`
  const caption = embed.caption ? `<span class="qe-caption">${esc(embed.caption)}</span>` : ''
  const words =
    embed.words
      ?.map(
        (w) =>
          `<span class="qe-word"><bdi>${esc(w.morphs)}</bdi><small>${esc(w.gloss)}</small></span>`
      )
      .join('') ?? ''
  const lines =
    embed.lines
      ?.filter(Boolean)
      .map((l) => `<span class="qe-line">${esc(l)}</span>`)
      .join('') ?? ''
  return `<a class="qe" href="#"${attrs}${title}>${caption}<bdi class="qe-primary">${txt}</bdi>${words ? '<span class="qe-analysis">' + words + '</span>' : ''}${lines}</a>`
}

export const EMBED_STYLES = `
.qe{display:block;break-inside:avoid;margin-block:.55em;padding:.45em .8em;border-inline-start:3px solid #819399;text-decoration:none;color:inherit;overflow-wrap:anywhere}
.qe-primary,.qe-line,.qe-caption{display:block;white-space:pre-wrap}
.qe-primary{font-weight:600}.qe-caption,.qe-word small{font-size:.86em;color:#555}
.qe-analysis{display:flex;flex-wrap:wrap;gap:.3em 1em;margin-block:.24em}.qe-word{display:inline-flex;flex-direction:column}
`

/** 只认成对的裸上下标。跳过链接属性，代码与项目数据还在占位符里。 */
function renderScriptTags(html: string): string {
  if (!/&lt;su[bp]&gt;/i.test(html)) return html
  const chunks: string[] = []
  const stack: { tag: string; index: number }[] = []
  let at = 0
  for (const match of html.matchAll(/<[^>]*>|&lt;(\/?)(su[bp])&gt;/gi)) {
    if (!match[2]) continue
    chunks.push(html.slice(at, match.index))
    at = match.index + match[0].length
    const tag = match[2].toLowerCase()
    const open = stack.at(-1)
    if (!match[1]) {
      stack.push({ tag, index: chunks.length })
      chunks.push(match[0])
    } else if (open?.tag === tag) {
      stack.pop()
      chunks[open.index] = '<' + tag + '>'
      chunks.push('</' + tag + '>')
    } else chunks.push(match[0])
  }
  return chunks.join('') + html.slice(at)
}

// 方括号内允许嵌套样式、链接或已保护的代码和引用。属性本身不能再被强调语法解释。
function bracketed(
  text: string,
  rich: (raw: string) => string,
  protect: (html: string) => string
): string {
  const chunks: string[] = [],
    opens: number[] = []
  let pos = 0
  for (const match of text.matchAll(
    /\[|\](?:\{style="([^"\n]*)"\}|\(((?:https?:\/\/|qon-doc:|#)[^)\s\0]+|(?:\.{0,2}\/)?[^:)\s\0]+?\.(?:html?|md|markdown)(?:#[^)\s\0]*)?)\))?/gi
  )) {
    chunks.push(text.slice(pos, match.index))
    pos = match.index + match[0].length
    if (match[0] === '[') {
      opens.push(chunks.length)
      chunks.push('[')
      continue
    }
    const index = opens.pop()
    if (index === undefined || (!match[1] && !match[2])) {
      chunks.push(match[0])
      continue
    }
    if (match[1]) {
      const span = rich('<span style="' + attr(match[1]) + '"></span>')
      if (!span.endsWith('</span>')) {
        chunks.push(match[0])
        continue
      }
      chunks[index] = protect(span.slice(0, -7))
      chunks.push(protect('</span>'))
    } else {
      const href = match[2]
      chunks[index] = protect(
        /^https?:\/\//i.test(href)
          ? '<a href="' + attr(href) + '" target="_blank" rel="noopener noreferrer">'
          : '<a href="' +
              (href.startsWith('#') ? attr(href) : '#') +
              '" data-doc-link="' +
              attr(href) +
              '">'
      )
      chunks.push(protect('</a>'))
    }
  }
  return chunks.join('') + text.slice(pos)
}

// 成对匹配强调符，先记录打开位置，只有闭合时才替换。部分选区叠加粗斜体不应留下孤立的星号。
function emphasis(source: string, documentMode: boolean): string {
  const chunks: string[] = []
  const stack: { mark: string; tag: string; at: number }[] = []
  let at = 0
  for (const match of source.matchAll(/\*+|_+|~+|\^+/g)) {
    const token = match[0],
      char = token[0]
    const prev = source[match.index - 1] ?? '',
      next = source[match.index + token.length] ?? ''
    chunks.push(source.slice(at, match.index))
    at = match.index + token.length
    if (
      (!documentMode && char !== '*' && token !== '~~') ||
      token.length > 3 ||
      (char === '_' && /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next) && !stack.length) ||
      ((char === '^' || char === '~') && token.length > 2)
    ) {
      chunks.push(token)
      continue
    }
    let left = token.length
    const canClose = prev && !/\s/.test(prev)
    const canOpen = next && !/\s/.test(next)
    while (left && canClose) {
      const open = stack.at(-1)
      if (!open || open.mark[0] !== char || open.mark.length > left) break
      if (char === '*' && left === 2 && open.mark.length === 1 && canOpen) break
      stack.pop()
      chunks[open.at] = '<' + open.tag + '>'
      chunks.push('</' + open.tag + '>')
      left -= open.mark.length
    }
    if (!canOpen || !left) {
      chunks.push(char.repeat(left))
      continue
    }
    while (left > 0) {
      const width = char === '^' ? 1 : Math.min(left, 2)
      const mark = char.repeat(width)
      const tag =
        mark === '~~'
          ? 'del'
          : char === '~'
            ? 'sub'
            : char === '^'
              ? 'sup'
              : width === 2
                ? 'strong'
                : 'em'
      stack.push({ mark, tag, at: chunks.length })
      chunks.push(mark)
      left -= width
    }
  }
  return chunks.join('') + source.slice(at)
}

function inline(text: string, opts: MdOptions): string {
  const parts: string[] = []
  const protect = (html: string): string => '\0' + (parts.push(html) - 1) + '\0'
  let s = text.replaceAll('\0', '�')
  if (opts.rich) {
    const rich = opts.rich
    // 优先匹配整段原子内容。Markdown 图片、公式和字体样式走与 HTML 相同的净化入口。
    s = s.replace(
      /`[^`]+`|!\[((?:\\.|[^\]\\\n])*)\]\((data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*)\)|(?<![\\$])\$(?![\s$])((?:\\.|[^$\\\n])+?)\$(?!\$)|<a\s[^>\n]*>.*?<\/a>|<img\s[^>\n]*>|<span data-qon-formula="[^"\n]*"><\/span>|<span style="[^"\n]*">|<\/?span>|<br\s*\/?>|<\/?(?:b|i|em|strong|u|s|del)>|\[\[(?!\[)([^\]\n]+)\]\]|\\[[\]*~^$_\\]/gi,
      (
        part,
        alt: string | undefined,
        url: string | undefined,
        tex: string | undefined,
        ref: string | undefined
      ) => {
        if (part.startsWith('`')) return protect('<code>' + esc(part.slice(1, -1)) + '</code>')
        if (part.startsWith('\\')) return protect(esc(part.slice(1)))
        if (url && alt !== undefined)
          return protect(
            rich(
              '<img src="' + attr(url) + '" alt="' + attr(alt.replace(/\\([\\[\]])/g, '$1')) + '">'
            ) || esc(alt)
          )
        if (tex !== undefined)
          return protect(rich('<span data-qon-formula="' + attr(tex) + '"></span>'))
        if (ref !== undefined) return protect(projectLink(ref, opts))
        if (/^<span style=/i.test(part))
          return protect(rich(part + '</span>').replace(/<\/span>$/, ''))
        if (/^<a\s|^<img|^<span data-/i.test(part)) return protect(rich(part))
        return protect(part.toLowerCase())
      }
    )
    if (opts.notes?.definitions.size)
      s = s.replace(/\[\^([\p{L}\p{M}\p{N}_.:-]{1,96})\]/gu, (raw, id: string) => {
        const note = opts.notes?.definitions.get(id)
        return note ? protect(opts.notes!.render(note)) : raw
      })
    s = s.replace(/\[\]\{#([\p{L}\p{M}\p{N}_.:-]{1,96})\}/gu, (_, id: string) =>
      protect(
        '<span data-doc-anchor="' +
          attr(id) +
          '" data-qon-bookmark="" title="' +
          attr(id) +
          '" contenteditable="false"></span>'
      )
    )
    s = esc(bracketed(s, rich, protect))
  } else {
    s = esc(s).replace(
      /`([^`]+)`|\[\[([^\]\n]+)\]\]/g,
      (_m, code: string | undefined, inner: string) =>
        protect(code === undefined ? projectLink(unesc(inner), opts) : '<code>' + code + '</code>')
    )
    s = s.replace(
      /\[([^\]\0]+)\]\((https?:\/\/[^)\s\0]+)\)/g,
      (_m, label: string, url: string) =>
        protect(
          '<a href="' + url.replace(/"/g, '&quot;') + '" target="_blank" rel="noopener noreferrer">'
        ) +
        label +
        protect('</a>')
    )
  }
  s = emphasis(s, !!opts.rich)
  return renderScriptTags(s).replace(/\0(\d+)\0/g, (_m, i: string) => parts[Number(i)])
}

export function mdToHtml(md: string, opts: MdOptions = {}): string {
  const lines = md.split(/\r?\n/)
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  let fence: string | null = null
  let codeBuf: string[] = []
  let quote: string[] = []

  const closeList = (): void => {
    if (list) {
      out.push(`</${list}>`)
      list = null
    }
  }
  const renderTable = (table: MarkdownTable): void => {
    out.push('<table>')
    for (const [r, row] of table.rows.entries()) {
      const heading = table.header && r === 0
      const tag = heading ? 'th' : 'td'
      if (heading) out.push('<thead>')
      else if (r === Number(table.header)) out.push('<tbody>')
      out.push('<tr>')
      for (const [c, cell] of row.entries()) {
        const span = markdownCellSpan(table, r, c)
        if (span?.colspan === 0) continue
        const styles: string[] = []
        if (!table.border) styles.push('border-style:none')
        if (table.align[c]) styles.push('text-align:' + table.align[c])
        const style = styles.length ? ' style="' + styles.join(';') + '"' : ''
        const colspan = span && span.colspan > 1 ? ' colspan="' + span.colspan + '"' : ''
        const rowspan = span && span.rowspan > 1 ? ' rowspan="' + span.rowspan + '"' : ''
        out.push(
          '<' +
            tag +
            style +
            colspan +
            rowspan +
            '>' +
            cell
              .split('\n')
              .map((part) => inline(part, opts))
              .join('<br>') +
            '</' +
            tag +
            '>'
        )
      }
      out.push('</tr>')
      if (heading) out.push('</thead>')
      else if (r === table.rows.length - 1) out.push('</tbody>')
    }
    out.push('</table>')
  }
  const flushQuote = (): void => {
    if (quote.length) {
      out.push(`<blockquote>${quote.map((q) => `<p>${inline(q, opts)}</p>`).join('')}</blockquote>`)
      quote = []
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trimEnd()
    if (fence) {
      if (closesMarkdownFence(line, fence)) {
        out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>')
        codeBuf = []
        fence = null
      } else codeBuf.push(raw)
      continue
    }
    fence = markdownFence(line)
    if (fence) {
      closeList()
      flushQuote()
      continue
    }
    if (opts.notes?.isDefinition(line)) {
      closeList()
      flushQuote()
      // 每个原始定义仍对应一个源码块，编辑相邻段落时保留空行和定义所在位置。
      if (opts.visual)
        out.push('<p data-note-definition="" hidden contenteditable="false">' + esc(raw) + '</p>')
      continue
    }
    const htmlEnd = opts.rich && markdownHtmlTableEnd(lines, i)
    if (opts.rich && htmlEnd) {
      closeList()
      flushQuote()
      out.push(opts.rich(lines.slice(i, htmlEnd).join('\n')))
      i = htmlEnd - 1
      continue
    }
    const table = markdownTableAt(lines, i)
    if (table) {
      closeList()
      flushQuote()
      renderTable(table)
      i = table.end - 1
      continue
    }
    if (
      opts.rich &&
      /^\s*<(?:table|pre|div|blockquote|ul|ol|p|h[1-6])\b[^>]*>.*<\/(?:table|pre|div|blockquote|ul|ol|p|h[1-6])>\s*$/i.test(
        line
      )
    ) {
      closeList()
      flushQuote()
      out.push(opts.rich(line))
      continue
    }
    const h = (opts.rich ? /^(#{1,6})\s+(.*)$/ : /^(#{1,5})\s+(.*)$/).exec(line)
    if (h) {
      closeList()
      flushQuote()
      const lv = h[1].length + (opts.rich ? 0 : 1)
      const named =
        opts.headingPrefix !== undefined
          ? /^(.*?)\s*\{#([\w-]+)\}\s*$/.exec(h[2])
          : opts.rich
            ? /^(.*?)\s+\{#([\p{L}\p{M}\p{N}_.:-]+)\}\s*$/u.exec(h[2])
            : null
      const anchor = !named
        ? ''
        : opts.headingPrefix !== undefined
          ? ' id="' + attr(opts.headingPrefix + named[2]) + '"'
          : ' data-doc-anchor="' + attr(named[2]) + '"'
      out.push('<h' + lv + anchor + '>' + inline(named?.[1] ?? h[2], opts) + '</h' + lv + '>')
      continue
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      closeList()
      flushQuote()
      out.push('<hr>')
      continue
    }
    const q = /^>\s?(.*)$/.exec(line)
    if (q) {
      closeList()
      quote.push(q[1])
      continue
    }
    flushQuote()
    const ul = /^\s*[-*]\s+(.*)$/.exec(line)
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (ul || ol) {
      const kind = ul ? 'ul' : 'ol'
      if (list !== kind) {
        closeList()
        out.push(`<${kind}>`)
        list = kind
      }
      out.push(`<li>${inline((ul ?? ol)![1], opts)}</li>`)
      continue
    }
    closeList()
    if (line.trim()) out.push(`<p>${inline(line, opts)}</p>`)
  }
  if (fence) out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`)
  closeList()
  flushQuote()
  return out.join('')
}
