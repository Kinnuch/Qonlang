import { texTitle } from './latexSyntax'
import { MAX_DOCUMENT_IMAGE, documentImage } from './documentMedia'
import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import { createDoc, newId } from './factory'
import type { DocPage, DocFont, Id } from './model'
import {
  exportedDocumentFonts,
  fontIdentity,
  legacyPageStyles,
  editablePageStyles
} from './documentStyles'

type HtmlNode = DefaultTreeAdapterTypes.Node
type Element = DefaultTreeAdapterTypes.Element
function textOf(node: HtmlNode): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterTypes.TextNode).value
  return 'childNodes' in node ? node.childNodes.map(textOf).join('') : ''
}

function attrOf(el: Element, key: string): string {
  return el.attrs.find((attr) => attr.name === key)?.value ?? ''
}

const presentationAttributes = new Set([
  'data-kind',
  'data-id',
  'data-sub',
  'data-doc-class',
  'data-doc-anchor',
  'data-doc-link',
  'data-doc-word',
  'role',
  'tabindex',
  'target',
  'rel',
  'class',
  'id',
  'href'
])

// 只还原原页面的样式钩子和相对链接。应用内跳转必须交给当前工程的解析器重新核对。
function restorePresentation(el: Element, legacy: boolean): void {
  if (el.attrs.some((a) => a.name === 'data-qon-note-out')) {
    const kind = attrOf(el, 'data-note-kind'),
      id = attrOf(el, 'data-note-id'),
      text = attrOf(el, 'data-note-text')
    if (id && (kind === 'footnote' || kind === 'sidenote')) {
      el.tagName = el.nodeName = 'span'
      el.attrs = [
        { name: 'data-qon-note', value: kind },
        { name: 'data-note-id', value: id }
      ]
      el.childNodes = [{ nodeName: '#text', value: text, parentNode: el }]
      return
    }
  }
  const read = (key: string): string => attrOf(el, key)
  const ref = read('data-qon-ref'),
    kind = read('data-kind'),
    id = read('data-id'),
    sub = read('data-sub')
  const hooks = [
    ['class', read('data-doc-class') || read('class')],
    ['id', read('data-doc-anchor') || read('id')],
    ['href', read('data-doc-link') || (kind ? '' : read('href'))]
  ]
  el.attrs = el.attrs.filter((a) => !presentationAttributes.has(a.name))
  for (const [name, value] of hooks) {
    if (value) el.attrs.push({ name, value })
  }
  if (legacy && !ref && id && /^[a-z]+$/i.test(kind)) {
    const token =
      'qon:' +
      kind +
      ':' +
      encodeURIComponent(id) +
      (sub ? ':' + encodeURIComponent(JSON.stringify({ sub })) : '')
    const inline = el.tagName === 'a' && /(?:^|\s)(?:wl|qe)(?:\s|$)/.test(read('class'))
    el.attrs.push({ name: inline ? 'data-qon-inline' : 'data-qon-ref', value: token })
  }
}

function bodyOf(
  source: string,
  styles: ReadonlyMap<string, string>,
  acceptedFonts: DocFont[]
): { title: string; markdown: string; css: string; origin?: string } {
  const html = parse(source)
  let title = '',
    heading = '',
    redirect = ''
  let body: Element | undefined
  const css: string[] = []
  let authored: string | undefined
  let restricted = false
  function visit(node: HtmlNode, depth: number): void {
    if (depth > 128 || !('childNodes' in node)) return
    if ('tagName' in node) {
      const attr = (name: string): string => node.attrs.find((a) => a.name === name)?.value ?? ''
      if (node.tagName === 'title') title ||= textOf(node).trim()
      if (node.tagName === 'h1') heading ||= textOf(node).trim()
      if (node.tagName === 'body') body = node
      if (node.tagName === 'style') {
        css.push(textOf(node))
        if (node.attrs.some((a) => a.name === 'data-qon-css')) authored = attr('data-qon-css')
      }
      if (
        node.tagName === 'meta' &&
        attr('http-equiv').toLowerCase() === 'content-security-policy' &&
        attr('content').includes("default-src 'none'")
      )
        restricted = true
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
  const elements = body?.childNodes.filter((el): el is Element => 'tagName' in el) ?? []
  const wrapper = elements[0]
  if (
    restricted &&
    elements.length === 1 &&
    wrapper.tagName === 'div' &&
    wrapper.attrs.some((a) => a.name === 'data-doc-content')
  ) {
    const modern = attrOf(wrapper, 'data-qon-document') === '1'
    const legacy =
      !modern &&
      css.some((s) => s.startsWith('@page{size:A4;margin:20mm}') && s.includes('.qe-primary'))
    if (modern || legacy) {
      wrapper.childNodes = wrapper.childNodes.filter(
        (node) =>
          !(
            'tagName' in node &&
            node.tagName === 'section' &&
            node.attrs.some((a) => a.name === 'data-qon-footnotes')
          )
      )
      const stack = wrapper.childNodes.slice()
      while (stack.length) {
        const child = stack.pop()!
        if (!('tagName' in child)) continue
        const raw = child.attrs.find((a) => a.name === 'data-qon-script-source')?.value
        if (raw !== undefined && child.tagName === 'span' && child.parentNode) {
          const parent = child.parentNode,
            index = parent.childNodes.indexOf(child)
          if (index >= 0)
            parent.childNodes[index] = { nodeName: '#text', value: raw, parentNode: parent }
          continue
        }
        restorePresentation(child, legacy)
        for (const node of child.childNodes) stack.push(node)
      }
      for (const sheet of css) acceptedFonts.push(...exportedDocumentFonts(sheet))
      const origin = attrOf(wrapper, 'data-qon-origin')
      const stylesheet =
        modern && authored !== undefined
          ? editablePageStyles(authored)
          : legacyPageStyles(css.join('\n'))
      return {
        title: title || heading,
        markdown: serialize(wrapper).trim(),
        css: stylesheet,
        origin: /^https?:\/\/[^/\s@?#]+(?:\/[^\s?#]*)?$/i.test(origin) ? origin : undefined
      }
    }
  }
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
  styles: ReadonlyMap<string, string> = new Map(),
  acceptedFonts: DocFont[] = []
): DocPage {
  const name = filename.split(/[\\/]/).at(-1) ?? filename
  if (!/\.(?:md|markdown|html?|tex|latex)$/i.test(name))
    throw new Error('Unsupported document extension')
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const doc = createDoc(languageId, name.replace(/\.[^.]+$/, '') || name)
  doc.sourcePath = filename
  if (/\.(?:la)?tex$/i.test(name)) {
    doc.format = 'latex'
    doc.markdown = text
    doc.title = texTitle(text) || doc.title
  } else if (/\.html?$/i.test(name)) {
    const parsed = bodyOf(text, styles, acceptedFonts)
    if (parsed.origin) doc.sourcePath = parsed.origin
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

export interface DocumentBatch {
  docs: DocPage[]
  errors: string[]
  fontsByPage: Map<Id, DocFont[]>
}

export function selectedDocumentFonts(
  pages: DocPage[],
  fontsByPage: Map<Id, DocFont[]>,
  existing: DocFont[] = []
): DocFont[] {
  const fonts = new Map(existing.map((f) => [fontIdentity(f), f]))
  for (const page of pages)
    for (const face of fontsByPage.get(page.id) ?? []) {
      const key = fontIdentity(face)
      if (!fonts.has(key)) fonts.set(key, face)
    }
  return [...fonts.values()]
}

export async function readDocumentFiles(
  files: File[],
  language: Id | null,
  report?: (done: number) => void,
  signal?: AbortSignal
): Promise<DocumentBatch> {
  const docs: DocPage[] = [],
    errors: string[] = []
  const images = new Map<string, string>()
  const styles = new Map<string, string>()
  const group = files.length > 1 ? newId() : undefined
  const fontsByPage = new Map<Id, DocFont[]>(),
    pool = new Map<string, DocFont>()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let done = 0
  for (const file of [...files].sort(
    (a, b) => Number(/\.css$/i.test(b.name)) - Number(/\.css$/i.test(a.name))
  )) {
    signal?.throwIfAborted()
    try {
      const buffer = await file.arrayBuffer()
      signal?.throwIfAborted()
      if (/\.(?:png|jpg|jpeg|gif|webp)$/i.test(file.name)) {
        if (buffer.byteLength > MAX_DOCUMENT_IMAGE) throw new Error('image size')
        const bytes = new Uint8Array(buffer)
        const chunks: string[] = []
        for (let i = 0; i < bytes.length; i += 8192)
          chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
        const url =
          'data:image/' +
          file.name.split('.').at(-1)!.toLowerCase().replace(/^jpg$/, 'jpeg') +
          ';base64,' +
          btoa(chunks.join(''))
        if (!documentImage(url) || images.has(file.name))
          throw new Error('invalid or ambiguous image')
        images.set(file.name, url)
        report?.(++done)
        continue
      }
      const text = decoder.decode(buffer)
      if (/\.css$/i.test(file.name)) styles.set(file.name, text)
      else {
        const faces: DocFont[] = []
        const doc = importDocumentSource(file.name, text, language, styles, faces)
        if (group) doc.importGroup = group
        if (faces.length)
          fontsByPage.set(
            doc.id,
            faces.map((face) => {
              const key = fontIdentity(face)
              const known = pool.get(key)
              if (known && known.source === face.source) return known
              pool.set(key, face)
              return face
            })
          )
        docs.push(doc)
      }
    } catch {
      signal?.throwIfAborted()
      errors.push(file.name)
    }
    report?.(++done)
  }
  signal?.throwIfAborted()
  const used = new Set<string>()
  for (const doc of docs) {
    if (doc.format !== 'latex') continue
    for (const hit of doc.markdown.matchAll(
      /\\includegraphics(?:\[[^\]\n]*\])?\{([^{}\r\n]+)\}/g
    )) {
      const path = hit[1],
        base = path.split('/').at(-1)!
      const data = images.get(base)
      if (
        data &&
        /^(?:[\p{L}\p{N}_. -]+\/)*[\p{L}\p{N}_. -]+$/u.test(path) &&
        !path.split('/').some((p) => p === '.' || p === '..')
      ) {
        ;(doc.latexImages ??= {})[path] = data
        used.add(base)
      }
    }
  }
  for (const key of images.keys()) if (!used.has(key)) errors.push(key)
  if (!docs.length && !errors.length) errors.push(...styles.keys())
  return { docs, errors, fontsByPage }
}

export function documentDestination(
  docs: DocPage[],
  current: DocPage,
  link: string
): { page: DocPage; anchor: string } | null {
  try {
    const href = link.trim()
    if (!href || /\p{Cc}/u.test(href)) return null
    if (href.startsWith('#')) return { page: current, anchor: decodeURIComponent(href.slice(1)) }
    const direct = /^qon-doc:([^#\s/?]+)(?:#([^\s]*))?$/i.exec(href)
    if (direct) {
      const id = decodeURIComponent(direct[1])
      const page = docs.find((d) => d.id === id)
      return page ? { page, anchor: decodeURIComponent(direct[2] ?? '') } : null
    }
    const root = 'https://document.invalid/'
    const from = new URL(current.sourcePath || current.id, root)
    const target = new URL(href, from)
    if (!/^https?:$/.test(target.protocol) || target.username || target.password) return null
    const anchor = decodeURIComponent(target.hash.slice(1))
    const key = (url: URL): string =>
      url.origin + url.pathname.replace(/\/index\.html?$/i, '/') + url.search
    if (key(target) === key(from)) return { page: current, anchor }
    // 文件名、导入路径甚至整本书都可能重复。先找同批、同语言、同目录，仍重复时拒绝猜测。
    let candidates = docs.filter((d) => {
      if (!d.sourcePath) return false
      try {
        return key(new URL(d.sourcePath, root)) === key(target)
      } catch {
        return false
      }
    })
    for (const predicate of [
      (d: DocPage) => !!current.importGroup && d.importGroup === current.importGroup,
      (d: DocPage) => d.languageId === current.languageId,
      (d: DocPage) => d.folderId === current.folderId
    ]) {
      const preferred = candidates.filter(predicate)
      if (preferred.length) candidates = preferred
    }
    return candidates.length === 1 ? { page: candidates[0], anchor } : null
  } catch {
    return null
  }
}
