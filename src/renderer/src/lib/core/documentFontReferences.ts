import { parseFragment } from 'parse5'
import { parse, type Declaration, type Root } from 'postcss'
import type { DocPage } from './model'
import { mdToHtml } from './markdown'

type Page = Pick<DocPage, 'markdown' | 'css' | 'format'>
interface Inline {
  start: number
  end: number
  sheet: Root
  source: string
}

function stylesheet(source: string): Root | undefined {
  try {
    return parse(source)
  } catch {
    return undefined
  }
}

// 以解析器给出的原文偏移量替换真正的 style 属性。正文、示例代码和注释里出现的属性字样不参与。
function inlineStyles(doc: Page): Inline[] {
  if (doc.format === 'latex' || !/\bstyle\s*=/i.test(doc.markdown)) return []
  const html =
    doc.format === 'html' ? doc.markdown : mdToHtml(doc.markdown, { rich: (value) => value })
  const stack = parseFragment(html, { sourceCodeLocationInfo: true }).childNodes.slice()
  const inline: Inline[] = []
  while (stack.length) {
    const node = stack.pop()!
    if (
      !('tagName' in node) ||
      node.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      /^(?:script|style|iframe|object|embed|template|noscript|input|img|form|textarea|button|select|audio|video|canvas)$/.test(
        node.tagName
      )
    )
      continue
    for (const child of node.childNodes) stack.push(child)
    const loc = node.sourceCodeLocation?.attrs?.style
    const source = node.attrs.find((a) => a.name === 'style')?.value
    if (!loc || !source || !/(?:font|--)/i.test(source)) continue
    const sheet = stylesheet(source)
    if (sheet) inline.push({ start: loc.startOffset, end: loc.endOffset, sheet, source })
  }
  return inline
}

const familyName = /^QonDoc-[a-z0-9_-]+$/i
const tokens = /\/\*[\s\S]*?\*\/|"[^"]*"|'[^']*'|var\(\s*(--[\w-]+)|\bQonDoc-[a-z0-9_-]+/gi

/** 仅追踪 font / font-family 和被这两者实际引用的变量。不能收集全页 CSS 中碰巧同名的文本。 */
export function documentFontReferences(
  doc: Page,
  rename: ReadonlyMap<string, string> = new Map()
): {
  families: Set<string>
  css?: string
  markdown: string
} {
  const families = new Set<string>()
  const { css, markdown } = doc
  if (!/QonDoc-/i.test(css ?? '') && !/QonDoc-/i.test(markdown)) return { families, css, markdown }
  const sheet = css ? stylesheet(css) : undefined
  const inline = inlineStyles(doc)
  const variables = new Map<string, Declaration[]>()
  const active = new Set<Declaration>()
  for (const root of [sheet, ...inline.map((x) => x.sheet)]) {
    if (!root) continue
    root.walkDecls((decl) => {
      if (root === sheet && decl.parent?.type !== 'rule') return
      if (root !== sheet && decl.parent !== root) return
      for (
        let parent: Declaration['parent'] | Root['parent'] = decl.parent;
        parent;
        parent = parent.parent
      ) {
        if (parent.type === 'atrule' && parent.name !== 'media') return
      }
      if (/^(?:font-family|font)$/i.test(decl.prop)) active.add(decl)
      else if (decl.prop.startsWith('--')) {
        const refs = variables.get(decl.prop) ?? []
        refs.push(decl)
        variables.set(decl.prop, refs)
      }
    })
  }
  for (const decl of active) {
    const value = decl.raws.value?.raw ?? decl.value
    const next = value.replace(
      tokens,
      (token: string, variable: string | undefined, offset: number) => {
        if (variable) {
          for (const item of variables.get(variable) ?? []) active.add(item)
          return token
        }
        const quote = token[0] === '"' || token[0] === "'" ? token[0] : ''
        const name = quote ? token.slice(1, -1) : token
        if (!familyName.test(name)) return token
        const rest = value.slice(offset + token.length).replace(/^\s*(?:\/\*[\s\S]*?\*\/\s*)*/, '')
        if (rest && !/^[,)]/.test(rest)) return token
        if (!quote && offset && !/[\s,]/.test(value[offset - 1])) return token
        const key = name.toLowerCase()
        families.add(key)
        return rename.has(key) ? quote + rename.get(key) + quote : token
      }
    )
    if (next !== value) decl.value = next
  }
  if (!rename.size) return { families, css, markdown }
  let body = markdown
  if (doc.format === 'html') {
    for (const attr of inline.sort((a, b) => b.start - a.start)) {
      const updated = attr.sheet.toString()
      if (updated === attr.source) continue
      const encoded = updated
        .replaceAll('&', '&amp;')
        .replaceAll('"', '&quot;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
      body = body.slice(0, attr.start) + 'style="' + encoded + '"' + body.slice(attr.end)
    }
  }
  return { families, css: sheet?.toString() ?? css, markdown: body }
}
