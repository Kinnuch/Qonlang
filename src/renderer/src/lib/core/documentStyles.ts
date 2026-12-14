import { list, parse, type ChildNode } from 'postcss'
import type { DocFont } from './model'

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
  const root = ':scope:is([data-doc-content],[data-doc-sample])'
  return list
    .comma(mapped)
    .map((part) => (part.startsWith(':scope') ? root + part.slice(6) : root + ' ' + part))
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
    if (item.prop === 'position' && !/^(static|relative)$/i.test(value)) continue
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
