import { texLinkAt } from './latexSyntax'
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { closesMarkdownFence, markdownFence } from './markdownTable'
import { documentFormat } from './documentFormat'
import type { DocPage } from './model'

// 单击只跟随可见标签，快捷键允许光标位于整个链接内。优先命中内层的项目记录，代码示例和标签属性中的文字不参与。
export function sourceLinkAt(
  page: Pick<DocPage, 'markdown' | 'format'>,
  start: number,
  end: number,
  labelOnly = false
): string | undefined {
  const source = page.markdown
  if (page.format === 'latex') return texLinkAt(source, start, end, labelOnly)
  const contains = (a: number, b: number): boolean => a <= start && end <= b
  function token(text: string, base: number, markdown: boolean): string | undefined {
    const pattern = markdown
      ? /\x60[^\x60]*\x60|\\.|\[\[[^\]\n]+\]\]|!?\[(?:\\.|[^\]\\\n])+\]\([^)\s]+\)|<a\b[^>]*>.*?<\/a>/gi
      : /\[\[[^\]\n]+\]\]/g
    const found = [...text.matchAll(pattern)].filter((m) =>
      contains(base + m.index, base + m.index + m[0].length)
    )
    const hit = found.find((m) => base + m.index === start) ?? found[0]
    if (!hit || hit[0].startsWith('\x60') || hit[0].startsWith('\\')) return
    const raw = hit[0]
    if (raw.startsWith('!')) return
    if (labelOnly) {
      // 点击标签文字才打开。保留地址、属性和定界符的光标定位，键盘快捷键仍能打开整个链接。
      const at = start - base - hit.index
      if (raw.startsWith('[[')) {
        const bar = raw.indexOf('|')
        if (at < (bar < 0 ? 2 : bar + 1) || at >= raw.length - 2) return
      } else if (raw.startsWith('[')) {
        if (at < 1 || at >= raw.lastIndexOf('](')) return
      } else if (
        at <= raw.indexOf('>') ||
        at >= raw.lastIndexOf('</') ||
        raw.lastIndexOf('<', at) > raw.lastIndexOf('>', at)
      )
        return
    }
    return raw
  }
  if (documentFormat(page) === 'markdown') {
    const a = source.lastIndexOf('\n', start - 1) + 1
    let fence: string | null = null
    for (const line of source.slice(0, a).split('\n')) {
      if (!fence) fence = markdownFence(line)
      else if (closesMarkdownFence(line, fence)) fence = null
    }
    if (fence) return
    const b = source.indexOf('\n', start)
    const line = source.slice(a, b < 0 ? source.length : b)
    if (markdownFence(line)) return
    return token(line, a, true)
  }
  const root = parseFragment(source, { sourceCodeLocationInfo: true })
  let result: string | undefined
  function visit(n: Tree.ChildNode, depth: number, inside?: string): void {
    const loc = n.sourceCodeLocation
    if (depth > 128 || (loc && !contains(loc.startOffset, loc.endOffset))) return
    if ('tagName' in n) {
      if (
        ['pre', 'code', 'script', 'style', 'template', 'iframe', 'object', 'noscript'].includes(
          n.tagName
        )
      )
        return
      const link =
        n.tagName === 'a' ||
        n.attrs.some((a) => a.name === 'data-qon-ref' || a.name === 'data-qon-inline')
      const current = link && loc ? source.slice(loc.startOffset, loc.endOffset) : inside
      if (!labelOnly && current) result = current
      for (const c of n.childNodes) visit(c, depth + 1, current)
    } else if (n.nodeName === '#text' && loc) {
      result =
        inside ??
        token(source.slice(loc.startOffset, loc.endOffset), loc.startOffset, false) ??
        result
    }
  }
  for (const n of root.childNodes) visit(n, 0)
  return result
}
