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

/** 表格一行拆成格子：写成 \\| 的竖线是格子里的内容，不当分隔 */
function splitRow(row: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < row.length; i++) {
    const c = row[i]
    if (c === '\\' && row[i + 1] === '|') {
      cur += '|'
      i++
    } else if (c === '|') {
      out.push(cur.trim())
      cur = ''
    } else cur += c
  }
  out.push(cur.trim())
  return out
}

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
  if (!link.target) return '<span class="' + cls + ' missing"' + title + ref + '>' + txt + '</span>'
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

function inline(text: string, opts: MdOptions): string {
  // 先保护代码和已转义的项目内容，避免其 *、~、方括号被后续格式规则二次解释。
  const protectedParts: string[] = []
  const protect = (html: string): string => '\0' + (protectedParts.push(html) - 1) + '\0'
  let s = text.replaceAll('\0', '�')
  // 代码、图片和公式的属性里可能有 Markdown 符号。富文本只识别工具栏使用的格式。
  if (opts.rich) {
    const rich = opts.rich
    s = s.replace(
      /`[^`]+`|<a\s[^>\n]*>.*?<\/a>|<img\s[^>\n]*>|<span data-qon-formula="[^"\n]*"><\/span>|<span style="[^"\n]*">|<\/?span>|<br\s*\/?>|<\/?(?:b|i|em|strong|u|s|del)>/gi,
      (part) => {
        if (part.startsWith('`')) return protect('<code>' + esc(part.slice(1, -1)) + '</code>')
        if (/^<span style=/i.test(part))
          return protect(rich(part + '</span>').replace(/<\/span>$/, ''))
        if (/^<a\s|^<img|^<span data-/i.test(part)) return protect(rich(part))
        return protect(part.toLowerCase())
      }
    )
  }
  s = esc(s).replace(
    /`([^`]+)`|\[\[([^\]\n]+)\]\]/g,
    (_m, code: string | undefined, inner: string) =>
      protect(code === undefined ? projectLink(unesc(inner), opts) : '<code>' + code + '</code>')
  )
  s = s.replace(
    /\[([^\]\0]+)\]\((https?:\/\/[^)\s\0]+)\)/g,
    (_match, label: string, url: string) =>
      `<a href="${url.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>`
  )
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  return renderScriptTags(s).replace(/\0(\d+)\0/g, (_m, i: string) => protectedParts[Number(i)])
}

export function mdToHtml(md: string, opts: MdOptions = {}): string {
  const lines = md.split(/\r?\n/)
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  let inCode = false
  let codeBuf: string[] = []
  let table: string[][] | null = null
  let quote: string[] = []

  const closeList = (): void => {
    if (list) {
      out.push(`</${list}>`)
      list = null
    }
  }
  const flushTable = (): void => {
    if (!table) return
    const [head, ...body] = table
    out.push('<table>')
    out.push(
      '<thead><tr>' + head.map((c) => `<th>${inline(c, opts)}</th>`).join('') + '</tr></thead>'
    )
    if (body.length)
      out.push(
        '<tbody>' +
          body
            .map((r) => '<tr>' + r.map((c) => `<td>${inline(c, opts)}</td>`).join('') + '</tr>')
            .join('') +
          '</tbody>'
      )
    out.push('</table>')
    table = null
  }
  const flushQuote = (): void => {
    if (quote.length) {
      out.push(`<blockquote>${quote.map((q) => `<p>${inline(q, opts)}</p>`).join('')}</blockquote>`)
      quote = []
    }
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (inCode) {
      if (/^```/.test(line)) {
        out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`)
        codeBuf = []
        inCode = false
      } else codeBuf.push(raw)
      continue
    }
    if (/^```/.test(line)) {
      closeList()
      flushTable()
      flushQuote()
      inCode = true
      continue
    }
    // 表格：以 | 开头
    if (/^\s*\|.*\|\s*$/.test(line)) {
      closeList()
      flushQuote()
      const cells = splitRow(line.trim().slice(1, -1))
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue // 分隔行
      if (!table) table = []
      table.push(cells)
      continue
    }
    flushTable()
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
        opts.headingPrefix === undefined ? null : /^(.*?)\s*\{#([\w-]+)\}\s*$/.exec(h[2])
      const anchor = named ? ' id="' + attr(opts.headingPrefix + named[2]) + '"' : ''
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
  if (inCode) out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`)
  closeList()
  flushTable()
  flushQuote()
  return out.join('')
}
