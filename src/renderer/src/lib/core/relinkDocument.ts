import { texCommands, untexText, texText } from '$lib/core/latexSyntax'
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { parseDocEmbed, formatDocEmbed } from '$lib/core/docEmbeds'
import { docLink } from '$lib/core/docLinks'
import { documentDestination } from '$lib/core/documentImport'
import { closesMarkdownFence, markdownFence } from '$lib/core/markdownTable'
import type { DocPage, Project } from './model'

/** 只改正文里的目标 ID，保留源格式、显示文字、示例代码和注释。 */
export function relinkDocument(
  doc: DocPage,
  source: DocPage,
  p: Project,
  ids: Map<string, string>
): number {
  let changed = 0
  function href(raw: string): string {
    const direct = /^qon-doc:([^#\s/?]+)(#.*)?$/i.exec(raw)
    if (direct) {
      try {
        const id = ids.get('doc\0' + decodeURIComponent(direct[1]))
        if (id) {
          changed++
          return 'qon-doc:' + encodeURIComponent(id) + (direct[2] ?? '')
        }
      } catch {
        /* 损坏的旧链接保持原文。 */
      }
    } else if (source.sourcePath && !/^(?:#|[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) {
      const hit = documentDestination(p.docs, source, raw)
      const id = hit && ids.get('doc\0' + hit.page.id)
      if (id) {
        changed++
        return (
          'qon-doc:' +
          encodeURIComponent(id) +
          (hit.anchor ? '#' + encodeURIComponent(hit.anchor) : '')
        )
      }
    }
    return raw
  }
  function token(inner: string): string {
    const target = parseDocEmbed(inner)
    if (target) {
      const id = ids.get(target.kind + '\0' + target.id)
      if (!id) return inner
      changed++
      return inner.replace(
        /^(qon:[^:]+:)[^:|]+/,
        (_, prefix: string) => prefix + encodeURIComponent(id)
      )
    }
    if (inner.startsWith('qon:')) return inner
    const { hit, ref } = docLink(p, inner, source.languageId)
    const id = hit && ids.get(hit.kind + '\0' + hit.id)
    if (!hit || !id) return inner
    changed++
    return (
      formatDocEmbed(hit.kind, id, { linkOnly: true }).slice(2, -2) + '|' + (ref.label || ref.name)
    )
  }
  function html(input: string): string {
    const root = parseFragment(input, { sourceCodeLocationInfo: true })
    const changes: { start: number; end: number; replacement: string }[] = []
    function walk(node: Tree.ChildNode, depth: number): void {
      const loc = node.sourceCodeLocation
      if (depth > 128 || !loc) return
      if ('tagName' in node) {
        if (
          ['code', 'pre', 'script', 'style', 'template', 'textarea', 'noscript'].includes(
            node.tagName
          )
        )
          return
        for (const attr of node.attrs) {
          const pos = node.sourceCodeLocation?.attrs?.[attr.name]
          if (!pos) continue
          const before = attr.value
          const after =
            attr.name === 'href' && node.tagName === 'a'
              ? href(before)
              : attr.name === 'data-qon-inline' || attr.name === 'data-qon-ref'
                ? token(before)
                : before
          if (after !== before)
            changes.push({
              start: pos.startOffset,
              end: pos.endOffset,
              replacement:
                attr.name +
                '="' +
                after.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') +
                '"'
            })
        }
        for (const child of node.childNodes) walk(child, depth + 1)
      } else if (node.nodeName === '#text') {
        const before = input.slice(loc.startOffset, loc.endOffset)
        const after = before.replace(
          /\[\[([^\]\n]+)\]\]/g,
          (_, inner: string) => '[[' + token(inner) + ']]'
        )
        if (after !== before)
          changes.push({ start: loc.startOffset, end: loc.endOffset, replacement: after })
      }
    }
    for (const child of root.childNodes) walk(child, 0)
    let at = 0,
      out = ''
    for (const edit of changes.sort((a, b) => a.start - b.start)) {
      out += input.slice(at, edit.start) + edit.replacement
      at = edit.end
    }
    return out + input.slice(at)
  }
  if (doc.format === 'latex') {
    for (const item of texCommands(doc.markdown, /^href$/).reverse()) {
      const arg = item.args[0],
        raw = untexText(arg.text)
      const replaced = raw.startsWith('qon:') ? token(raw) : href(raw)
      if (replaced !== raw)
        doc.markdown =
          doc.markdown.slice(0, arg.start + 1) + texText(replaced) + doc.markdown.slice(arg.end - 1)
    }
  } else if (doc.format === 'html') doc.markdown = html(doc.markdown)
  else {
    let fence: string | null = null
    doc.markdown = doc.markdown
      .split('\n')
      .map((line) => {
        if (fence) {
          if (closesMarkdownFence(line, fence)) fence = null
          return line
        }
        fence = markdownFence(line)
        if (fence) return line
        return line.replace(
          /\x60[^\x60]*\x60|\\.|\[\[([^\]\n]+)\]\]|!?\[(?:\\.|[^\]\\\n])+\]\(([^)\s]+)\)|<a\b[^>]*>.*?<\/a>/gi,
          (raw, inner: string | undefined, url: string | undefined) => {
            if (inner !== undefined) return '[[' + token(inner) + ']]'
            if (url !== undefined && !raw.startsWith('!'))
              return raw.slice(0, -url.length - 1) + href(url) + ')'
            return raw.startsWith('<') ? html(raw) : raw
          }
        )
      })
      .join('\n')
  }
  return changed
}
