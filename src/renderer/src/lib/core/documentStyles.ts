import { list, parse, type ChildNode } from 'postcss'
import type { DocFont, DocPage } from './model'
import { documentFontReferences } from './documentFontReferences'

const pageRoot = ':scope:is([data-doc-content],[data-doc-sample])'

// 样式只作用于当前正文。导入的类名、锚点不用作应用界面的 class、id。
function selectorForPage(source: string): string {
  if (/[{}\\<@]|\/\*/.test(source)) return ''
  const mapped = source
    .replace(/(^|[\s>+~,])(?:html|body|:root)(?=[\s>+~,.:#[]|$)/gi, '$1:scope')
    .replace(/:scope\s+(?:>\s*)?:scope/g, ':scope')
    .replace(/([.#])([\p{L}_-][\p{L}\p{N}_-]*)/gu, (_, prefix, value) =>
      prefix === '.' ? '[data-doc-class~="' + value + '"]' : '[data-doc-anchor="' + value + '"]'
    )
  // 限定层级，让正文中的 h2、表格等本页规则优先于应用的默认预览样式。
  return list
    .comma(mapped)
    .map((part) => (part.startsWith(':scope') ? pageRoot + part.slice(6) : pageRoot + ' ' + part))
    .join(', ')
}

function declarations(nodes: ChildNode[]): string {
  const parts: string[] = []
  for (const item of nodes) {
    if (item.type !== 'decl' || !/^[a-z-][a-z0-9_-]*$/i.test(item.prop)) continue
    const value = item.value.trim()
    // 正文不获取外部资源，也不能固定在应用工具栏上方。
    if (
      /[{};<>\\@]|\/\*|(?:url|image|image-set|cross-fade|element|attr|expression|paint)\s*\(/i.test(
        value
      )
    )
      continue
    if (
      /^(?:behavior|filter|backdrop-filter|cursor|-webkit-app-region|app-region)$/i.test(item.prop)
    )
      continue
    if (item.prop.toLowerCase() === 'position' && !/^(static|relative)$/i.test(value)) continue
    parts.push(item.prop + ':' + value + (item.important ? '!important' : ''))
  }
  return parts.join(';')
}

export function safeInlineStyle(style: string): string {
  if (!style.trim() || /[{}]/.test(style)) return ''
  try {
    return declarations(parse(style).nodes)
  } catch {
    return ''
  }
}

function styleRules(nodes: ChildNode[]): string {
  const result: string[] = []
  for (const node of nodes) {
    if (node.type === 'rule') {
      const selector = selectorForPage(node.selector)
      const body = declarations(node.nodes)
      if (selector && body) result.push(selector + '{' + body + '}')
    } else if (
      node.type === 'atrule' &&
      node.name === 'media' &&
      node.nodes &&
      /^[\w\s():.,%-]+$/.test(node.params)
    ) {
      result.push('@media ' + node.params + '{' + styleRules(node.nodes) + '}')
    }
  }
  return result.join('\n')
}

export function pageStyles(source?: string): { css: string; invalid: boolean } {
  if (!source?.trim()) return { css: '', invalid: false }
  try {
    const rules = styleRules(parse(source).nodes)
    return { css: rules ? '@scope ([data-doc-content]) {\n' + rules + '\n}' : '', invalid: false }
  } catch {
    return { css: '', invalid: true }
  }
}

// 只把当前选中页面用到的字族随文件导出，不能把项目里的其他字体一并带走。
export function usedDocumentFonts(
  docs: readonly Pick<DocPage, 'markdown' | 'css' | 'format'>[],
  fonts?: DocFont[]
): DocFont[] {
  if (!Array.isArray(fonts) || !fonts.length) return []
  const families = new Set<string>()
  for (const doc of docs)
    for (const family of documentFontReferences(doc).families) families.add(family)
  return fonts.filter(
    (f) =>
      typeof f?.family === 'string' &&
      families.has(f.family.toLowerCase()) &&
      documentFontStyles([f]) !== ''
  )
}

// 共用字体在项目里只存一份，字体名限定前缀，避免改变应用字体。
export function documentFontStyles(fonts?: DocFont[]): string {
  if (!Array.isArray(fonts)) return ''
  return fonts
    .flatMap((font) => {
      if (
        !font ||
        !/^QonDoc-[a-z0-9_-]+$/i.test(font.family) ||
        !/^data:font\/(?:otf|ttf|woff2?);base64,[a-z0-9+/]+=*$/i.test(font.source)
      )
        return []
      return [
        '@font-face{font-family:"' +
          font.family +
          '";font-style:' +
          (font.italic ? 'italic' : 'normal') +
          ';font-weight:' +
          (font.bold ? '700' : '400') +
          ';src:url("' +
          font.source +
          '")}'
      ]
    })
    .join('\n')
}

/** 导出时另存本页可编辑的样式。保留排版和模板标记，过滤策略与预览相同。 */
export function editablePageStyles(source?: string): string {
  if (!source?.trim()) return ''
  try {
    const root = parse(source)
    root.walk((node) => {
      if (node.type === 'comment') {
        if (!/^\s*Qonlang:(?:template=[\w-]+:v\d+|end-template)\s*$/.test(node.text)) node.remove()
      } else if (node.type === 'decl') {
        if (node.parent?.type !== 'rule' || !declarations([node])) node.remove()
      } else if (node.type === 'rule') {
        if (!selectorForPage(node.selector)) node.remove()
      } else if (
        node.type !== 'atrule' ||
        node.name !== 'media' ||
        !node.nodes ||
        !/^[\w\s():.,%-]+$/.test(node.params)
      )
        node.remove()
    })
    return root.toString()
  } catch {
    return ''
  }
}

/** 1.3.0 的导出只保存了供浏览器使用的样式。只对本应用的旧容器反解作用域。 */
export function legacyPageStyles(sheet: string): string {
  const start = sheet.indexOf('@scope ([data-doc-content])')
  if (start < 0) return ''
  try {
    const scope = parse(sheet.slice(start)).first
    if (
      scope?.type !== 'atrule' ||
      scope.name !== 'scope' ||
      scope.params !== '([data-doc-content])'
    )
      return ''
    scope.walkRules((rule) => {
      rule.selector = list
        .comma(rule.selector)
        .map((original) => {
          const part = original.trim()
          if (!part.startsWith(pageRoot)) return part
          const rest = part.slice(pageRoot.length)
          const selector = /^\s/.test(rest) ? rest.trimStart() : 'body' + rest
          return selector
            .replace(/\[data-doc-class~="([\p{L}\p{N}_-]+)"\]/gu, '.$1')
            .replace(/\[data-doc-anchor="([\p{L}\p{N}_-]+)"\]/gu, '#$1')
        })
        .join(', ')
    })
    return editablePageStyles((scope.nodes ?? []).map((node) => node.toString()).join('\n'))
  } catch {
    return ''
  }
}

export function fontIdentity(font: DocFont): string {
  return [font.family.toLowerCase(), Number(!!font.bold), Number(!!font.italic)].join('/')
}

/** 只接收导出器写出的本地 QonDoc 字体，按字族、字重、斜体去重。拒绝 URL 和其他格式。 */
export function exportedDocumentFonts(sheet: string): DocFont[] {
  const fonts: DocFont[] = []
  const pattern =
    /@font-face\{font-family:"(QonDoc-[a-z0-9_-]+)";font-style:(italic|normal);font-weight:(400|700);src:url\("(data:font\/(ttf|otf|woff2?);base64,([a-z0-9+/]+=*))"\)\}/gi
  for (const m of sheet.matchAll(pattern)) {
    const [, family, style, weight, source, format, bytes] = m
    if (bytes.length > 32 * 1024 * 1024 || bytes.length % 4 || fonts.length >= 32) continue
    const signature = (
      { ttf: '\x00\x01\x00\x00', otf: 'OTTO', woff: 'wOFF', woff2: 'wOF2' } as Record<
        string,
        string
      >
    )[format.toLowerCase()]
    try {
      if (!atob(bytes.slice(0, 8)).startsWith(signature)) continue
    } catch {
      continue
    }
    fonts.push({ family, source, bold: weight === '700', italic: style === 'italic' })
  }
  return fonts
}
