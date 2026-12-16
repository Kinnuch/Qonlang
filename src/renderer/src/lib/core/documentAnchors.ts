import {
  scanTargets,
  resolveFragment,
  validBookmark,
  type DocumentAnchor
} from './documentAnchorIndex'
export { validBookmark, type DocumentAnchor } from './documentAnchorIndex'
import type { DocPage, Id } from './model'
import { escapeDocumentText, renderDocument } from './documentFormat'
import { markdownUrl } from './documentMarkdownSyntax'

const cache = new WeakMap<
  DocPage,
  { source: string; format: DocPage['format']; targets: DocumentAnchor[] }
>()
export function documentAnchors(page: DocPage): DocumentAnchor[] {
  const previous = cache.get(page)
  if (previous?.source === page.markdown && previous.format === page.format) return previous.targets
  const { targets } = scanTargets(renderDocument(page, { addressable: true }))
  cache.set(page, { source: page.markdown, format: page.format, targets })
  return targets
}

export function findDocumentAnchor(page: DocPage, fragment: string): DocumentAnchor | undefined {
  return resolveFragment(documentAnchors(page), fragment)
}
// 有些旧网页改短了标题，正文却沿用旧地址。只在链接文字与唯一标题完全相符，
// 且是旧地址的完整末段时恢复，不做近似搜索或按顺序挑选。
export function linkedAnchor(
  page: DocPage,
  fragment: string,
  label: string
): DocumentAnchor | undefined {
  const original = findDocumentAnchor(page, fragment)
  if (original) return original
  const text = label.trim().normalize('NFC')
  if ([...text].length < 2 || !fragment.normalize('NFC').endsWith(text)) return
  const all = documentAnchors(page)
  if (all.some((a) => a.key === fragment)) return
  const exact = all.filter((a) => a.kind === 'heading' && (a.key === text || a.title === text))
  return exact.length === 1 && !exact[0].duplicate ? exact[0] : undefined
}
export function anchorHref(current: Id, target: Id, key: string): string {
  return (
    (current === target ? '' : 'qon-doc:' + encodeURIComponent(target)) +
    '#' +
    encodeURIComponent(key)
  )
}
export function formatAnchorLink(href: string, label: string, html: boolean): string {
  return html
    ? '<a href="' + escapeDocumentText(href) + '">' + escapeDocumentText(label) + '</a>'
    : markdownUrl(label, href)
}
export function formatBookmark(name: string, html: boolean): string {
  if (!validBookmark(name)) return ''
  return html ? '<span id="' + name + '" data-qon-bookmark=""></span>' : '[]{#' + name + '}'
}
export function anchorNode(root: HTMLElement, page: DocPage, key: string): HTMLElement | undefined {
  const anchors = [...root.querySelectorAll<HTMLElement>('[data-doc-anchor]')].filter(
    (n) => n.dataset.docAnchor === key && !n.closest('code,pre')
  )
  if (anchors.length) return anchors.length === 1 ? anchors[0] : undefined
  const item = findDocumentAnchor(page, key)
  if (!item || item.kind !== 'heading') return undefined
  return [...root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].filter(
    (n) => !n.closest('code,pre')
  )[item.ordinal]
}
