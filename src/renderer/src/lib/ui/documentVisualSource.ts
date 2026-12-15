import {
  documentFormat,
  renderDocument,
  escapeDocumentText as escape
} from '$lib/core/documentFormat'
import type { DocPage } from '$lib/core/model'
import type { MdOptions } from '$lib/core/markdown'
import { formulaSource } from './documentSource'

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
    if (/^```/.test(line)) {
      while (i + 1 < lines.length && !/^```/.test(lines[++i])) {
        /* 代码块中的空行也是正文 */
      }
    } else {
      const group = [/^\s*[-*]\s+\S/, /^\s*\d+[.)]\s+\S/, /^>/, /^\s*\|.*\|\s*$/].find((re) =>
        re.test(line)
      )
      if (group) while (i + 1 < lines.length && group.test(lines[i + 1])) i++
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

  /** 工具栏插入的片段也需要解析引用，但不从工程接收任意 DOM 属性。 */
  fragment(text: string, opts: MdOptions): string {
    return renderDocument({ format: 'html', markdown: text }, { ...opts, visual: true })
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
    if (node.dataset.docToken) return html ? escape(node.dataset.docToken) : node.dataset.docToken
    if (node.dataset.qonFormula) return formulaSource(node.dataset.qonFormula)
    const tag = node.localName
    const contents = (asHtml: boolean): string =>
      [...node.childNodes].map((c) => this.serialize(c, asHtml)).join('')
    if (node.hasAttribute('data-doc-typing')) {
      const inner = contents(html).replace('\u200b', '')
      return inner ? '<span style="' + escape(node.style.cssText) + '">' + inner + '</span>' : ''
    }
    if (!html) {
      if (
        tag === 'table' ||
        (/^(?:p|div|h[1-6]|ul|ol|blockquote)$/.test(tag) &&
          node.querySelector(
            'a:not([data-kind]) > *, b i, i b, strong em, em strong, b em, strong i, i strong, em b, table'
          ))
      )
        return this.serialize(node, true).replace(/\r?\n/g, '&#10;')
      if (tag === 'pre') return '```\n' + (node.textContent ?? '') + '\n```'
      if (tag === 'code') return '`' + node.textContent + '`'
      if (tag === 'hr') return '---'
      if (tag === 'br') return '<br>'
      if (tag === 'img') return this.serialize(node, true)
      const inner = contents(false)
      if ((tag === 'div' || tag === 'p') && !node.hasAttribute('style'))
        return inner === '<br>' ? '' : inner
      if (/^h[1-6]$/.test(tag)) return '#'.repeat(Number(tag[1])) + ' ' + inner
      if (tag === 'b' || tag === 'strong')
        return inner.includes('*') ? '<strong>' + inner + '</strong>' : '**' + inner + '**'
      if (tag === 'i' || tag === 'em')
        return inner.includes('*') ? '<em>' + inner + '</em>' : '*' + inner + '*'
      if (tag === 'a' && node.childElementCount) return this.serialize(node, true)
      if (tag === 'a')
        return '[' + inner + '](' + (node.getAttribute('href') ?? '').replaceAll(')', '%29') + ')'
      if (tag === 'ul' || tag === 'ol') {
        if (node.querySelector('ul,ol'))
          return this.serialize(node, true).replace(/\r?\n/g, '&#10;')
        return [...node.children]
          .map((child, i) => (tag === 'ul' ? '- ' : i + 1 + '. ') + this.serialize(child, false))
          .join('\n')
      }
      if (tag === 'li') return inner
      if (tag === 'blockquote')
        return [...node.childNodes].map((c) => '> ' + this.serialize(c, false)).join('\n')
      if (tag === 'span' && !node.style.cssText) return inner
      if (tag === 'span')
        return '<span style="' + escape(node.style.cssText) + '">' + inner + '</span>'
    }
    if (tag === 'font') {
      const styles = [node.style.cssText]
      if (node.getAttribute('face')) styles.push('font-family:' + node.getAttribute('face'))
      if (node.getAttribute('color')) styles.push('color:' + node.getAttribute('color'))
      return '<span style="' + escape(styles.join(';')) + '">' + contents(html) + '</span>'
    }
    const start = opening(node, tag, this.tags, this.attributes)
    if (['br', 'hr', 'img'].includes(tag)) return start
    return start + contents(html) + '</' + tag + '>'
  }
  read(root: HTMLElement): string {
    if (this.html) return [...root.childNodes].map((n) => this.serialize(n, true)).join('')
    let out = '',
      previousBlock = false
    for (const child of root.childNodes) {
      const block = this.blocks.get(child)
      const isBlock =
        child instanceof HTMLElement &&
        /^(p|div|ul|ol|h[1-6]|pre|blockquote|hr|table)$/.test(child.localName)
      const value =
        block && child instanceof HTMLElement && block.rendered === child.outerHTML
          ? block.raw
          : this.serialize(child, false)
      if (child !== root.firstChild && (isBlock || previousBlock)) out += '\n'
      out += (block?.separator ?? '') + value
      previousBlock = isBlock
    }
    return out + this.suffix
  }
}
