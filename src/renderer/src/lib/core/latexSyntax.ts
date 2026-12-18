/** TeX 源码的小型词法工具。只识别结构，从不执行控制序列。 */
export interface TexArgument {
  start: number
  end: number
  text: string
}
// 对每一段文本只建一次配对索引，未闭合的左括号也能在线性时间内处理。
export function texArguments(
  source: string
): (at: number, open?: string) => TexArgument | undefined {
  const endAt = new Map<number, number>(),
    curly: number[] = [],
    square: number[] = []
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '%') {
      const nl = source.indexOf('\n', i)
      if (nl < 0) break
      i = nl
      continue
    }
    if (c === '{') curly.push(i)
    else if (c === '[') square.push(i)
    else if (c === '}' || c === ']') {
      const start = (c === '}' ? curly : square).pop()
      if (start !== undefined) endAt.set(start, i + 1)
    }
  }
  return (at: number, open = '{'): TexArgument | undefined => {
    while (/[ \t\r\n]/.test(source[at] ?? '')) at++
    if (source[at] !== open) return
    const end = endAt.get(at)
    if (end !== undefined) return { start: at, end, text: source.slice(at + 1, end - 1) }
    return undefined
  }
}
const special: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}'
}
export function texText(text: string): string {
  return text.replace(/[\\{}%$#&_~^]/g, (c) => special[c] ?? '\\' + c)
}
export function untexText(text: string): string {
  return text.replace(
    /\\(?:text(backslash|asciitilde|asciicircum)\{\}|([{}%$#&_]))/g,
    (_, name: string, c: string) =>
      c ?? (name === 'backslash' ? '\\' : name === 'asciitilde' ? '~' : '^')
  )
}
export function texHref(href: string, label: string): string {
  return '\\href{' + texText(href) + '}{' + texText(label) + '}'
}

export function texNote(kind: 'footnote' | 'sidenote', text: string): string {
  return (kind === 'footnote' ? '\\footnote' : '\\marginpar') + '{' + texText(text) + '}'
}
export function texCommands(
  source: string,
  pattern: RegExp
): Array<{ name: string; start: number; end: number; args: TexArgument[] }> {
  const results: Array<{ name: string; start: number; end: number; args: TexArgument[] }> = []
  const arg = texArguments(source)
  const scan = /%[^\n]*|\\(?:[A-Za-z]+\*?|[^\n])/g
  for (let m = scan.exec(source); m; m = scan.exec(source)) {
    if (m[0][0] === '%') continue
    const name = m[0].slice(1)
    if (/^verb\*?$/.test(name)) {
      const sep = source[scan.lastIndex]
      if (sep && !/\s/.test(sep)) {
        const end = source.indexOf(sep, scan.lastIndex + 1)
        if (end >= 0) scan.lastIndex = end + 1
      }
      continue
    }
    if (name === 'begin') {
      const env = arg(scan.lastIndex)
      if (env && /^(?:verbatim\*?|lstlisting|comment|minted)$/.test(env.text)) {
        const tag = '\\end{' + env.text + '}',
          end = source.indexOf(tag, env.end)
        scan.lastIndex = end < 0 ? source.length : end + tag.length
        continue
      }
    }
    if (!pattern.test(name)) continue
    const opt = arg(scan.lastIndex, '[')
    const first = arg(opt?.end ?? scan.lastIndex)
    if (!first) continue
    const args = [first]
    if (['href', 'hyperlink', 'hypertarget'].includes(name)) {
      const second = arg(first.end)
      if (!second) continue
      args.push(second)
    }
    results.push({ name, start: m.index, end: args.at(-1)!.end, args })
    scan.lastIndex = args.at(-1)!.end
  }
  return results
}

export function texBody(source: string): { start: number; end: number } {
  const marks = texCommands(source, /^(begin|end)$/).filter((m) => m.args[0].text === 'document')
  const start = marks.find((m) => m.name === 'begin')?.end ?? 0
  const end = marks.find((m) => m.start >= start && m.name === 'end')?.start ?? source.length
  return { start, end }
}

export function texNotes(
  source: string
): Array<{ id: string; kind: 'footnote' | 'sidenote'; start: number; end: number; text: string }> {
  let foot = 0,
    side = 0
  const range = texBody(source)
  return texCommands(source, /^(footnote|marginpar)$/)
    .filter((n) => n.start >= range.start && n.start < range.end)
    .map(({ name, start, end, args }) => ({
      id: name === 'footnote' ? String(++foot) : 'side-' + ++side,
      kind: name === 'footnote' ? 'footnote' : 'sidenote',
      start,
      end,
      text: untexText(args[0].text)
    }))
}

export function texLinkAt(
  source: string,
  start: number,
  end: number,
  labelOnly = false
): string | undefined {
  for (const link of texCommands(source, /^(href|hyperlink|url|ref|pageref)$/)) {
    if (link.start > start) break
    const visible = link.args.at(-1)!
    if (
      start >= (labelOnly ? visible.start + 1 : link.start) &&
      end <= (labelOnly ? visible.end - 1 : link.end)
    )
      return source.slice(link.start, link.end)
  }
  return undefined
}

export function texPreamble(source: string, title = ''): string {
  if (/^[ \t]*\\documentclass\b/m.test(source)) return source
  const cjk = /[\p{Script=Han}]/u.test(source + title)
  const hasBody = texCommands(source, /^begin$/).some((t) => t.args[0].text === 'document')
  const header = [
    '% !TeX program = xelatex',
    '\\documentclass{' + (cjk ? 'ctexart' : 'article') + '}',
    '\\usepackage{fontspec}',
    '\\usepackage{amsmath,amssymb,graphicx,xcolor,hyperref}',
    ...(/\\begin\{exe\}/.test(source) ? ['\\usepackage{gb4e}', '\\noautomath'] : []),
    ...(title && !hasBody ? ['\\title{' + texText(title) + '}', '\\date{}'] : []),
    ...(hasBody ? [] : ['\\begin{document}', ...(title ? ['\\maketitle'] : [])]),
    ''
  ].join('\n')
  if (hasBody) return header + source
  return header + source + (source.endsWith('\n') ? '' : '\n') + '\\end{document}\n'
}

export function texTitle(source: string): string {
  const match = texCommands(source, /^(title|chapter|section)\*?$/)[0]
  return match
    ? untexText(match.args[0].text)
        .replace(/\\[A-Za-z]+\*?/g, '')
        .replace(/[{}]/g, '')
        .trim()
        .slice(0, 256)
    : ''
}
