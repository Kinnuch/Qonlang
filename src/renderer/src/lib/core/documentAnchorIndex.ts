import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5'

export type AnchorKind = 'heading' | 'bookmark'
export interface DocumentAnchor {
  key: string
  title: string
  level: number
  kind: AnchorKind
  ordinal: number
  duplicate: boolean
}
type Item = { key: string; title: string; level: number; kind: AnchorKind }
export const validBookmark = (name: string): boolean => /^[\p{L}\p{M}\p{N}_.:-]{1,96}$/u.test(name)
export const headingSlug = (value: string): string =>
  value
    .trim()
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-') || 'section'

// 作者手工写入的 ID 优先。重复小标题按正文顺序生成不同地址，重复的显式标记不擅自挑选。
export function numberAnchors(items: Item[]): DocumentAnchor[] {
  const counts = new Map<string, number>()
  for (const item of items) if (item.key) counts.set(item.key, (counts.get(item.key) ?? 0) + 1)
  const used = new Set(counts.keys()),
    cursors = new Map<string, number>()
  let heading = 0
  return items.map((item) => {
    let key = item.key
    if (!key) {
      const base = headingSlug(item.title)
      let index = cursors.get(base) ?? 0
      do {
        key = index === 0 ? base : base + '-' + index
        index++
      } while (used.has(key))
      used.add(key)
      cursors.set(base, index)
    }
    return {
      ...item,
      key,
      ordinal: item.kind === 'heading' ? heading++ : -1,
      duplicate: (counts.get(key) ?? 0) > 1
    }
  })
}

export function scanTargets(html: string): {
  root: DefaultTreeAdapterTypes.DocumentFragment
  targets: DocumentAnchor[]
  elements: DefaultTreeAdapterTypes.Element[]
  links: DefaultTreeAdapterTypes.Element[]
} {
  const elements: DefaultTreeAdapterTypes.Element[] = []
  const links: DefaultTreeAdapterTypes.Element[] = []
  const items: Item[] = []
  const root = parseFragment(html)
  type Node = DefaultTreeAdapterTypes.ChildNode
  const plain = (node: Node): string =>
    node.nodeName === '#text'
      ? (node as DefaultTreeAdapterTypes.TextNode).value
      : 'tagName' in node &&
          node.tagName === 'a' &&
          node.attrs.some((a) => a.name === 'data-doc-link' && a.value.startsWith('#')) &&
          node.childNodes.map(plain).join('').trim() === '#'
        ? ''
        : 'childNodes' in node
          ? node.childNodes.map(plain).join('')
          : ''
  function visit(node: Node): void {
    if (!('tagName' in node) || ['code', 'pre', 'script', 'style'].includes(node.tagName)) return
    const key = node.attrs.find((a) => a.name === 'data-doc-anchor')?.value ?? ''
    const level = /^h[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : 0
    if (
      node.tagName === 'a' &&
      node.attrs.some((a) => a.name === 'data-doc-link' && a.value.startsWith('#'))
    )
      links.push(node)
    if (level || key) {
      elements.push(node)
      const title = level ? plain(node).trim().replace(/\s+/g, ' ') : key
      items.push({ key, title: title || key, level, kind: level ? 'heading' : 'bookmark' })
    }
    for (const child of node.childNodes) visit(child)
  }
  for (const node of root.childNodes) visit(node)
  const targets = numberAnchors(items)
  return { root, targets, elements, links }
}

export function resolveFragment(
  entries: DocumentAnchor[],
  fragment: string
): DocumentAnchor | undefined {
  if (!fragment) return
  const match = entries.find((a) => a.key === fragment)
  if (match) return match.duplicate ? undefined : match
  const byName = entries.filter((a) => a.kind === 'heading' && a.title === fragment)
  if (byName.length) return byName.length === 1 && !byName[0].duplicate ? byName[0] : undefined
  if (!/[\p{L}\p{M}\p{N}_-]/u.test(fragment)) return
  return entries.find(
    (a) => !a.duplicate && a.kind === 'heading' && a.key === headingSlug(fragment)
  )
}

// 离线 HTML 使用单独的 ID 空间。应用内始终通过净化后的 data 属性解析，避免与界面本身重名。
export function exportDocumentAnchors(markup: string): string {
  if (!markup.includes('data-doc-link="#')) return markup
  const { root, targets, elements, links } = scanTargets(markup)
  for (const a of links) {
    const raw = a.attrs.find((x) => x.name === 'data-doc-link')!.value
    let key: string
    try {
      key = decodeURIComponent(raw.slice(1))
    } catch {
      continue
    }
    const target = resolveFragment(targets, key)
    if (!target) continue
    const index = targets.indexOf(target),
      el = elements[index]
    const id = 'qon-section-' + (index + 1)
    if (!el.attrs.some((x) => x.name === 'id')) el.attrs.push({ name: 'id', value: id })
    if (!el.attrs.some((x) => x.name === 'data-doc-anchor'))
      el.attrs.push({ name: 'data-doc-anchor', value: target.key })
    const href = a.attrs.find((x) => x.name === 'href')
    if (href) href.value = '#' + id
  }
  return serialize(root)
}
