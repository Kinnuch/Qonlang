/** 工具栏的 Markdown 写法。行内样式使用带属性的方括号，数学公式用 TeX 定界符。 */
export function markdownSpan(body: string, style: string): string {
  return '[' + body + ']{style="' + style.replace(/"/g, "'").replace(/[\r\n]/g, ' ') + '"}'
}

export function markdownScript(body: string, kind: 'sup' | 'sub'): string {
  const mark = kind === 'sup' ? '^' : '~'
  return mark + body.replaceAll(mark, '\\' + mark) + mark
}

export function markdownFormula(value: string): string {
  return (
    '$' +
    value
      .trim()
      .replace(/\r?\n/g, ' ')
      .replace(/(?<!\\)\$/g, '\\$') +
    '$'
  )
}

function labelText(value: string): string {
  return value.replace(/([\\[\]])/g, '\\$1').replace(/\r?\n/g, ' ')
}

export function markdownImage(alt: string, src: string): string {
  return '![' + labelText(alt) + '](' + src + ')'
}

export function markdownUrl(label: string, url: string, formatted = false): string {
  return (
    '[' +
    (formatted ? label : labelText(label)) +
    '](' +
    url.replaceAll('(', '%28').replaceAll(')', '%29') +
    ')'
  )
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** HTML 正文中只存项目引用的属性和可读文字，显示时按当前工程重新解析。 */
export function htmlProjectLink(token: string, label?: string): string {
  const inner = token.startsWith('[[') && token.endsWith(']]') ? token.slice(2, -2) : token
  const text = label || inner.split('|').slice(1).join('|') || inner.split('|')[0]
  return '<a data-qon-inline="' + escapeHtml(inner) + '">' + escapeHtml(text) + '</a>'
}
