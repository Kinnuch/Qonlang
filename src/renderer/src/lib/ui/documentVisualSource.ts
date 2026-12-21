import {
  htmlNote,
  appendDefinition,
  markdownNotes,
  type DocumentNote
} from '$lib/core/documentNotes'
import {
  documentFormat,
  renderDocument,
  escapeDocumentText as escape
} from '$lib/core/documentFormat'
import type { DocPage } from '$lib/core/model'
import { projectLink, type MdOptions } from '$lib/core/markdown'
import { formulaSource } from './documentSource'
import { formatBookmark, formatAnchorLink } from '$lib/core/documentAnchors'
import { markdownFromTable } from './documentTableSource'
import {
  markdownFence,
  closesMarkdownFence,
  markdownHtmlTableEnd,
  markdownTableAt
} from '$lib/core/markdownTable'
import {
  markdownSpan,
  markdownScript,
  markdownFormula,
  markdownImage,
  markdownUrl,
  htmlProjectLink
} from '$lib/core/documentMarkdownSyntax'

type Page = Pick<DocPage, 'markdown' | 'format' | 'css' | 'sourcePath'>
type Block = { raw: string; separator: string }
type Snapshot = Block & { rendered: string }

// 按现有 Markdown 语法切出编辑块。未改动的块直接回填原文，保留空行、编号和表格写法。
export function markdownBlocks(source: string): Block[] {
  const lines = source.split(/\r?\n/)
  const blocks: Block[] = []
  let gap = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) {
      gap += line + '\n'
      continue
    }
    const start = i
    const fence = markdownFence(line)
    if (fence) {
      while (i + 1 < lines.length && !closesMarkdownFence(lines[++i], fence)) {
        /* 代码块中的空行和管道也是正文。 */
      }
    } else {
      const tableEnd = markdownHtmlTableEnd(lines, i) ?? markdownTableAt(lines, i)?.end
      if (tableEnd !== undefined) i = tableEnd - 1
      else {
        const group = [/^\s*[-*]\s+\S/, /^\s*\d+[.)]\s+\S/, /^>/].find((re) => re.test(line))
        if (group)
          while (i + 1 < lines.length && group.test(lines[i + 1]) && !markdownTableAt(lines, i + 1))
            i++
      }
    }
    blocks.push({ raw: lines.slice(start, i + 1).join('\n'), separator: gap })
    gap = ''
  }
  return blocks
}

function opening(
  el: HTMLElement,
  tag: string,
  source: string[],
  modified: Map<string, string>
): string {
  const id = el.dataset.docNode
  const original = id == null ? '' : (source[Number(id)] ?? '')
  if (original && original.match(/^<([\w-]+)/)?.[1].toLowerCase() === tag) {
    const updated = ['style', 'rowspan', 'colspan', 'href'].filter(
      (key) => (modified.get(id + '-' + key) ?? '') !== (el.getAttribute(key) ?? '')
    )
    if (!updated.length) return original
    // 只改动工具栏实际编辑的属性。原始标签在惰性模板中读取，脚本和资源不会加载。
    const template = document.createElement('template')
    template.innerHTML = original
    const base = template.content.firstElementChild
    if (base && base.localName === tag) {
      for (const key of updated) {
        if (el.hasAttribute(key)) base.setAttribute(key, el.getAttribute(key)!)
        else base.removeAttribute(key)
      }
      const close = '</' + tag + '>'
      return base.outerHTML.endsWith(close)
        ? base.outerHTML.slice(0, -close.length)
        : base.outerHTML
    }
  }
  let out = '<' + tag
  for (const name of ['style', 'rowspan', 'colspan', 'dir', 'start', 'href', 'src', 'alt']) {
    const value = el.getAttribute(name)
    if (value != null) out += ' ' + name + '="' + escape(value) + '"'
  }
  return out + '>'
}

/** 编辑器只操作已净化的正文，渲染产生的词卡、分析文字和公式树从不写回工程。 */
export class VisualSource {
  private tags: string[] = []
  private attributes = new Map<string, string>()
  private blocks = new WeakMap<Node, Snapshot>()
  private suffix = ''
  private html: boolean
  constructor(root: HTMLElement, page: Page, opts: MdOptions) {
    this.html = documentFormat(page) === 'html'
    const options = { ...opts, visual: true, sourceTags: this.tags }
    root.innerHTML = renderDocument(page, options)
    if (!this.html) {
      // 空单元格的换行只服务于浏览器插入点，不是 Markdown 表格内容。
      for (const cell of root.querySelectorAll(
        'th:empty:not([data-doc-node]),td:empty:not([data-doc-node])'
      )) {
        cell.append(document.createElement('br'))
      }
      const parts = markdownBlocks(page.markdown)
      const nodes = Array.from(root.children)
      if (parts.length === nodes.length) {
        nodes.forEach((el, index) =>
          this.blocks.set(el, { ...parts[index], rendered: el.outerHTML })
        )
        this.suffix = page.markdown.match(/(?:\r?\n[ \t]*)+$/)?.[0] ?? ''
      }
    }
    for (const el of root.querySelectorAll<HTMLElement>('[data-doc-node]')) {
      for (const key of ['style', 'rowspan', 'colspan', 'href']) {
        const value = el.getAttribute(key)
        if (value != null) this.attributes.set(el.dataset.docNode + '-' + key, value)
      }
    }
  }

  /** 词库新增和撤销只更新受保护的具名链接，不重建编辑器或覆盖选区。
   * 只同步原本未修改的块快照，不吞掉同一段中尚未保存的输入。 */
  refreshWordLinks(root: HTMLElement, resolve: MdOptions['resolve']): void {
    if (!resolve) return
    for (const el of root.querySelectorAll<HTMLElement>('[data-doc-token]')) {
      const token = el.dataset.docToken
      if (
        !token ||
        token.startsWith('[[qon:') ||
        !el.querySelector('[data-doc-missing-word],.wl[data-kind="lexeme"]')
      )
        continue
      const html = projectLink(token.slice(2, -2), { resolve })
      if (html === el.innerHTML) continue
      let block = el
      while (block.parentElement && block.parentElement !== root) block = block.parentElement
      const saved = this.blocks.get(block)
      const clean = saved && saved.rendered === block.outerHTML
      el.innerHTML = html
      if (clean) saved.rendered = block.outerHTML
    }
  }

  /** 工具栏插入的片段也需要解析引用，但不从工程接收任意 DOM 属性。 */
  fragment(text: string, opts: MdOptions): string {
    return renderDocument({ format: 'html', markdown: text }, { ...opts, visual: true })
  }

  // 导入的原始属性只在编辑器内存里，表格 DOM 上没有 class、id 等原文。
  // 不能在用户改写一个单元格时顺带丢掉旧网页的样式钩子。
  private richTable(table: HTMLTableElement): boolean {
    if (!table.hasAttribute('data-doc-node')) return false
    for (const el of [table, ...table.querySelectorAll<HTMLElement>('[data-doc-node]')]) {
      const raw = this.tags[Number(el.dataset.docNode)]
      if (raw && /\s(?:class|id|dir|lang|title|data-[\w-]+)\s*=/i.test(raw)) return true
    }
    return false
  }

  /** 浏览器在单元格中按 Enter 会插入 div、p 或 br；由表格序列化器统一编码换行。 */
  private cellText(cell: HTMLTableCellElement): string {
    let out = '',
      previousBlock = false
    for (const node of cell.childNodes) {
      const block = node instanceof HTMLElement && /^(div|p)$/.test(node.localName)
      if (node !== cell.firstChild && (block || previousBlock)) out += '\n'
      out += this.serialize(node, false)
      previousBlock = block
    }
    return out
  }

  private serialize(node: Node, html: boolean): string {
    if (node.nodeType === Node.COMMENT_NODE) {
      const index = /^qon-source-(\d+)$/.exec(node.nodeValue ?? '')
      return index ? (this.tags[Number(index[1])] ?? '') : ''
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue ?? ''
      return html
        ? escape(value).replaceAll('&quot;', '"').replaceAll('\u00a0', '&nbsp;')
        : value.replace(/\u00a0/g, ' ')
    }
    if (!(node instanceof HTMLElement)) return ''
    if (node.hasAttribute('data-qon-script-source'))
      return html
        ? escape(node.dataset.qonScriptSource ?? '')
        : (node.dataset.qonScriptSource ?? '')
    if (node.hasAttribute('data-note-definition')) return node.textContent ?? ''
    if (node.dataset.noteKind && node.dataset.noteId) {
      const note: DocumentNote = {
        kind: node.dataset.noteKind === 'footnote' ? 'footnote' : 'sidenote',
        id: node.dataset.noteId,
        text: node.dataset.noteText ?? ''
      }
      return html ? htmlNote(note) : '[^' + note.id + ']'
    }
    if (node.hasAttribute('data-qon-bookmark') && node.dataset.docAnchor)
      return formatBookmark(node.dataset.docAnchor, html)
    if (node.dataset.docToken) {
      if (!html) return node.dataset.docToken
      const label = node.querySelector('.qe-primary,.wl')?.textContent ?? node.textContent ?? ''
      return htmlProjectLink(node.dataset.docToken, label)
    }
    if (node.dataset.qonFormula)
      return html
        ? formulaSource(node.dataset.qonFormula)
        : markdownFormula(node.dataset.qonFormula)
    const tag = node.localName
    const contents = (asHtml: boolean): string =>
      [...node.childNodes].map((c) => this.serialize(c, asHtml)).join('')
    const styled = (body: string, style: string): string =>
      !body || !style
        ? body
        : html
          ? '<span style="' + escape(style) + '">' + body + '</span>'
          : markdownSpan(body, style)
    if (node.hasAttribute('data-doc-typing'))
      return styled(contents(html).replace('\u200b', ''), node.style.cssText)
    if (tag === 'font') {
      const styles = [node.style.cssText]
      if (node.getAttribute('face')) styles.push('font-family:' + node.getAttribute('face'))
      if (node.getAttribute('color')) styles.push('color:' + node.getAttribute('color'))
      return styled(contents(html), styles.filter(Boolean).join(';'))
    }
    if (!html) {
      if (node instanceof HTMLTableElement) {
        const table = this.richTable(node)
          ? null
          : markdownFromTable(node, (cell) => this.cellText(cell))
        // 只为原有的复杂 HTML 表格保留无法无损表示的属性与嵌套结构。
        return table ?? this.serialize(node, true).replace(/\r?\n/g, '&#10;')
      }
      if (tag === 'pre') {
        const text = node.textContent ?? ''
        let length = 3
        for (const match of text.matchAll(/^`+/gm)) length = Math.max(length, match[0].length + 1)
        const fence = '`'.repeat(length)
        return fence + '\n' + text + '\n' + fence
      }
      if (tag === 'code') return '`' + node.textContent + '`'
      if (tag === 'hr') return '---'
      if (tag === 'br') {
        if (!node.nextSibling) return ''
        return node.closest('td,th') ? '\n' : '  \n'
      }
      if (tag === 'img')
        return markdownImage(node.getAttribute('alt') ?? '', node.getAttribute('src') ?? '')
      if (tag === 'ul' || tag === 'ol') {
        const begin = tag === 'ol' ? Number(node.getAttribute('start') ?? 1) : 1
        return [...node.children]
          .map((child, i) => {
            const prefix = tag === 'ul' ? '- ' : i + begin + '. '
            return (
              prefix +
              this.serialize(child, false).replaceAll('\n', '\n' + ' '.repeat(prefix.length))
            )
          })
          .join('\n')
      }
      if (tag === 'blockquote')
        return [...node.childNodes].map((c) => '> ' + this.serialize(c, false)).join('\n')
      const inner = contents(false)
      if (tag === 'a') {
        const href = node.dataset.docLink || node.getAttribute('href')
        return href ? markdownUrl(inner, href, node.childElementCount > 0) : inner
      }
      if (tag === 'span') return styled(inner, node.style.cssText)
      if (tag === 'sup' || tag === 'sub') return inner ? markdownScript(inner, tag) : ''
      if (/^h[1-6]$/.test(tag))
        return (
          '#'.repeat(Number(tag[1])) +
          ' ' +
          inner +
          (node.dataset.docAnchor ? ' {#' + node.dataset.docAnchor + '}' : '')
        )
      if (tag === 'b' || tag === 'strong') return inner ? '**' + inner + '**' : ''
      if (tag === 'i' || tag === 'em') {
        const mark = node.closest('strong,b') || node.querySelector('strong,b') ? '_' : '*'
        return inner ? mark + inner + mark : ''
      }
      if (tag === 'del' || tag === 's') return inner ? '~~' + inner + '~~' : ''
      if (tag === 'u') return styled(inner, 'text-decoration:underline')
      if (node.hasAttribute('data-doc-node') && !/^(?:p|div|li)$/.test(tag))
        return this.serialize(node, true).replace(/\r?\n/g, '&#10;')
      return inner
    }
    if (tag === 'a' && node.dataset.docLink && !node.hasAttribute('data-doc-node'))
      return formatAnchorLink(node.dataset.docLink, node.textContent ?? '', true)
    const start = opening(node, tag, this.tags, this.attributes)
    // Chromium 的列表命令有时把列表塞进旧段落，浏览器重新解析时会多出两个空段落。
    if (tag === 'p' && node.querySelector(':scope > :is(ol,ul,table,pre,div)')) {
      if (/^<p\s*>$/i.test(start) && node.childNodes.length === 1) return contents(true)
      return start.replace(/^<p\b/i, '<div') + contents(true) + '</div>'
    }
    if (['br', 'hr', 'img'].includes(tag)) return start
    return start + contents(html) + '</' + tag + '>'
  }
  read(root: HTMLElement): string {
    if (this.html) return [...root.childNodes].map((n) => this.serialize(n, true)).join('')
    let out = '',
      previousBlock = false,
      previousTable = false
    for (const child of root.childNodes) {
      const block = this.blocks.get(child)
      const isBlock =
        child instanceof HTMLElement &&
        /^(p|div|ul|ol|h[1-6]|pre|blockquote|hr|table)$/.test(child.localName)
      const value =
        block && child instanceof HTMLElement && block.rendered === child.outerHTML
          ? block.raw
          : this.serialize(child, false)
      const isTable = child instanceof HTMLTableElement
      const gap = block?.separator ?? ''
      if (child !== root.firstChild && (isBlock || previousBlock)) {
        out += '\n'
        // 新插入的表格与相邻段落分开，尤其不能把后方含竖线的句子或下一张表吸作末行。
        if (!gap && (previousTable || (isTable && !block))) out += '\n'
      }
      out += gap + value
      previousTable = isTable && !block
      previousBlock = isBlock
    }
    out += this.suffix
    const buttons = root.querySelectorAll<HTMLElement>('[data-note-kind][data-note-id]')
    if (buttons.length) {
      const existing = markdownNotes(out)
      for (const el of buttons) {
        const id = el.dataset.noteId!
        if (existing.has(id)) continue
        const note: DocumentNote = {
          id,
          text: el.dataset.noteText ?? '',
          kind: el.dataset.noteKind === 'footnote' ? 'footnote' : 'sidenote'
        }
        out = appendDefinition(out, note)
        existing.set(id, note)
      }
    }
    return out
  }
}
