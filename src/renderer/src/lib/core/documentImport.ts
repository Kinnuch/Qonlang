import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import { createDoc } from './factory'
import type { DocPage, Id } from './model'

type HtmlNode = DefaultTreeAdapterTypes.Node
type Element = DefaultTreeAdapterTypes.Element
function textOf(node: HtmlNode): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterTypes.TextNode).value
  return 'childNodes' in node ? node.childNodes.map(textOf).join('') : ''
}

function bodyOf(
  source: string,
  styles: ReadonlyMap<string, string>
): { title: string; markdown: string; css: string } {
  const html = parse(source)
  let title = '',
    heading = '',
    redirect = ''
  let body: Element | undefined
  const css: string[] = []
  function visit(node: HtmlNode, depth: number): void {
    if (depth > 128 || !('childNodes' in node)) return
    if ('tagName' in node) {
      const attr = (name: string): string => node.attrs.find((a) => a.name === name)?.value ?? ''
      if (node.tagName === 'title') title ||= textOf(node).trim()
      if (node.tagName === 'h1') heading ||= textOf(node).trim()
      if (node.tagName === 'body') body = node
      if (node.tagName === 'style') css.push(textOf(node))
      if (
        node.tagName === 'link' &&
        attr('rel').toLowerCase().split(/\s+/).includes('stylesheet')
      ) {
        const name = attr('href').split(/[?#]/)[0].split('/').at(-1)
        if (name && styles.has(name)) css.push(styles.get(name)!)
      }
      if (node.tagName === 'meta' && attr('http-equiv').toLowerCase() === 'refresh')
        redirect = attr('content').match(/;\s*url\s*=\s*(https?:\/\/[^\s"'<>]+)/i)?.[1] ?? ''
    }
    node.childNodes = node.childNodes.filter((child) => {
      if (
        'tagName' in child &&
        ['script', 'noscript', 'iframe', 'object', 'embed', 'template'].includes(child.tagName)
      )
        return false
      visit(child, depth + 1)
      return !('tagName' in child && child.tagName === 'style')
    }) as typeof node.childNodes
  }
  visit(html, 0)
  let markdown = body ? serialize(body).trim() : ''
  // 跳转页面保留为可以手动打开的静态链接。
  if (!markdown && redirect) {
    const url = redirect.replace(/&/g, '&amp;')
    markdown = '<p><a href="' + url + '">' + url + '</a></p>'
  }
  return { title: title || heading, markdown, css: css.join('\n') }
}

export function importDocumentSource(
  filename: string,
  source: string,
  languageId: Id | null,
  styles: ReadonlyMap<string, string> = new Map()
): DocPage {
  const name = filename.split(/[\\/]/).at(-1) ?? filename
  if (!/\.(?:md|markdown|html?)$/i.test(name)) throw new Error('Unsupported document extension')
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const doc = createDoc(languageId, name.replace(/\.[^.]+$/, '') || name)
  doc.sourcePath = filename
  if (/\.html?$/i.test(name)) {
    const parsed = bodyOf(text, styles)
    doc.format = 'html'
    doc.title = parsed.title || doc.title
    doc.markdown = parsed.markdown
    if (parsed.css.trim()) doc.css = parsed.css
  } else {
    doc.format = 'markdown'
    doc.markdown = text
    doc.title = text.match(/^\s*#\s+([^\n]+)/)?.[1]?.trim() || doc.title
  }
  return doc
}

export async function readDocumentFiles(
  files: File[],
  language: Id | null
): Promise<{ docs: DocPage[]; errors: string[] }> {
  const docs: DocPage[] = [],
    errors: string[] = []
  const styles = new Map<string, string>()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (const file of [...files].sort(
    (a, b) => Number(/\.css$/i.test(b.name)) - Number(/\.css$/i.test(a.name))
  )) {
    try {
      const text = decoder.decode(await file.arrayBuffer())
      if (/\.css$/i.test(file.name)) styles.set(file.name, text)
      else docs.push(importDocumentSource(file.name, text, language, styles))
    } catch {
      errors.push(file.name)
    }
  }
  if (!docs.length && !errors.length) errors.push(...styles.keys())
  return { docs, errors }
}

export function documentDestination(
  docs: DocPage[],
  current: DocPage,
  link: string
): { page: DocPage; anchor: string } | null {
  try {
    const root = 'https://document.invalid/'
    const from = new URL(current.sourcePath || current.id, root)
    const target = new URL(link, from)
    if (!/^https?:$/.test(target.protocol) || target.username || target.password) return null
    const anchor = decodeURIComponent(target.hash.slice(1))
    const key = (url: URL): string => url.origin + url.pathname.replace(/\/index\.html?$/i, '/')
    if (key(target) === key(from)) return { page: current, anchor }
    const page = docs.find((d) => d.sourcePath && key(new URL(d.sourcePath, root)) === key(target))
    return page ? { page, anchor } : null
  } catch {
    return null
  }
}
