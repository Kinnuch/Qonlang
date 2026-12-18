import { texArguments, texBody, texCommands, texNotes, untexText } from './latexSyntax'
import { htmlNote } from './documentNotes'
import { documentImage } from './documentMedia'
import { documentFontName } from './documentToolbar'

const esc = (s: string): string =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const sections: Record<string, number> = {
  part: 1,
  chapter: 1,
  section: 1,
  subsection: 2,
  subsubsection: 3,
  paragraph: 4,
  subparagraph: 5
}
const inlineTags: Record<string, string> = {
  textbf: 'strong',
  emph: 'em',
  textit: 'em',
  texttt: 'code',
  underline: 'u',
  sout: 's',
  textsuperscript: 'sup',
  textsubscript: 'sub',
  textnormal: 'span',
  textrm: 'span',
  textsf: 'span',
  mbox: 'span',
  fbox: 'span',
  caption: 'figcaption'
}
const mathEnvironments = new Set([
  'equation',
  'align',
  'alignat',
  'gather',
  'multline',
  'displaymath',
  'math'
])
const containers = new Set([
  'itemize',
  'enumerate',
  'description',
  'center',
  'quote',
  'quotation',
  'abstract',
  'flushleft',
  'flushright',
  'table',
  'figure',
  'exe',
  'examples'
])
const formula = (text: string): string =>
  '<span data-qon-formula="' + esc(text.trim()) + '"></span>'

/** 只生成结构化预览，保留用户源码。输出仍统一经过文档白名单过滤。 */
export function latexPreview(
  source: string,
  images: Readonly<Record<string, string>> = {}
): string {
  const notes = new Map(texNotes(source).map((n) => [n.start, n]))
  const meta = new Map(
    texCommands(source, /^(title|author|date)$/).map((x) => [x.name, x.args[0].text])
  )
  const { start: from, end: stop } = texBody(source)
  const body = source.slice(from, stop)
  // 平衡参数与嵌套环境都设上限，残缺指令按普通文本原样显示。
  let work = Math.max(4096, source.length * 20)
  const display = (s: string, offset: number, depth = 0): string => {
    if (depth > 32 || (work -= s.length) < 0) return esc(s)
    let out = '',
      i = 0
    const arg = texArguments(s)
    const nested = (text: string, at: number): string => display(text, offset + at, depth + 1)
    const token = /\\(?:[A-Za-z@]+\*?|[^\n])|%[^\n]*|\$\$?|\n[ \t]*\n+|[{}~]/g
    while (i < s.length) {
      token.lastIndex = i
      const m = token.exec(s)
      if (!m) {
        out += esc(s.slice(i))
        break
      }
      out += esc(s.slice(i, m.index))
      i = token.lastIndex
      const raw = m[0],
        start = m.index
      if (raw[0] === '%') continue
      if (raw[0] === '\n') {
        out += '<br><br>'
        continue
      }
      if (raw === '~') {
        out += '&nbsp;'
        continue
      }
      if (raw === '{') {
        const group = arg(start)
        if (group) {
          out += nested(group.text, group.start + 1)
          i = group.end
        } else out += '{'
        continue
      }
      if (raw === '}') {
        out += '}'
        continue
      }
      if (raw[0] === '$' || raw === '\\(' || raw === '\\[') {
        const close = raw === '\\(' ? '\\)' : raw === '\\[' ? '\\]' : raw
        let end = s.indexOf(close, i)
        while (end > 0 && s[end - 1] === '\\') end = s.indexOf(close, end + close.length)
        if (end < 0) {
          out += esc(raw)
          continue
        }
        const block = raw === '$$' || raw === '\\['
        out +=
          (block ? '<div style="text-align:center">' : '') +
          formula(s.slice(i, end)) +
          (block ? '</div>' : '')
        i = end + close.length
        continue
      }
      const name = raw.slice(1).replace(/\*$/, '')
      if (name === '\\' || name === 'newline' || name === 'linebreak') {
        out += '<br>'
        continue
      }
      if (name === 'par' || name === 'newpage' || name === 'clearpage') {
        out += '<br><br>'
        continue
      }
      if (name === 'hrule') {
        out += '<hr>'
        continue
      }
      if (
        [
          'noindent',
          'centering',
          'smallskip',
          'medskip',
          'bigskip',
          'ex',
          'gll',
          'glt',
          'selectfont'
        ].includes(name)
      )
        continue
      if (['%', '$', '#', '&', '_', '{', '}', ' '].includes(name)) {
        out += esc(name)
        continue
      }
      if (name === 'textbackslash' || name === 'textasciitilde' || name === 'textasciicircum') {
        out += name === 'textbackslash' ? '\\' : name === 'textasciitilde' ? '~' : '^'
        if (s.startsWith('{}', i)) i += 2
        continue
      }
      if (name === 'maketitle') {
        for (const k of ['title', 'author', 'date']) {
          const text = meta.get(k)
          if (text) {
            const tag = k === 'title' ? 'h1' : 'p'
            out +=
              '<' + tag + ' style="text-align:center">' + esc(untexText(text)) + '</' + tag + '>'
          }
        }
        continue
      }
      if (name === 'verb' && s[i] && !/\s/.test(s[i])) {
        const end = s.indexOf(s[i], i + 1)
        if (end !== -1) {
          out += '<code>' + esc(s.slice(i + 1, end)) + '</code>'
          i = end + 1
          continue
        }
      }
      if (name === 'item') {
        out += '• '
        continue
      }
      const option = arg(i, '[')
      const a = arg(option?.end ?? i)
      if (!a) {
        out += esc(raw)
        continue
      }
      const plain = untexText(a.text)
      const b = (): ReturnType<typeof arg> => arg(a.end)
      if (name === 'begin') {
        const env = plain.replace(/\*$/, '')
        const ending = '\\end{' + plain + '}'
        let end = s.indexOf(ending, a.end)
        if (end < 0 || plain.length > 40) {
          out += esc(raw)
          continue
        }
        if (env !== 'verbatim') {
          const opening = '\\begin{' + plain + '}'
          let at = a.end
          for (let level = 0; level < 32; level++) {
            const inner = s.indexOf(opening, at)
            if (inner < 0 || inner >= end) break
            const next = s.indexOf(ending, end + ending.length)
            if (next < 0) break
            at = inner + opening.length
            end = next
          }
        }
        i = end + ending.length
        if (env === 'comment') continue
        const content = s.slice(a.end, end)
        if (env === 'verbatim' || env === 'lstlisting') {
          out +=
            '<pre><code>' + esc(content.replace(/^\n/, '').replace(/\n$/, '')) + '</code></pre>'
          continue
        }
        if (mathEnvironments.has(env)) {
          const math = content.replace(/\\label\{([^{}\r\n]+)\}/g, (_, id: string) => {
            out += '<span id="' + esc(untexText(id)) + '" data-qon-bookmark=""></span>'
            return ''
          })
          const text = ['align', 'alignat', 'gather'].includes(env)
            ? '\\begin{aligned}' + math + '\\end{aligned}'
            : math
          out += '<div style="text-align:center">' + formula(text) + '</div>'
          continue
        }
        if (env === 'tabular' || env === 'tabularx' || env === 'longtable') {
          const width = env === 'tabularx' ? arg(a.end) : undefined
          const spec = arg(width?.end ?? a.end)
          if (!spec) {
            out += '<pre>' + esc(s.slice(start, i)) + '</pre>'
            continue
          }
          const borders = spec.text.includes('|')
          const cols = spec.text.match(/[lcrX]/g) ?? []
          const table = s.slice(spec.end, end)
          const rows = table.matchAll(/(?<!\\)\\\\(?:\[[^\]\n]*\])?|$/g)
          out += '<table><tbody>'
          let at = spec.end
          for (const boundary of rows) {
            const row = table.slice(at - spec.end, boundary.index)
            const clean = row.replace(/\\(?:hline|toprule|midrule|bottomrule)\b/g, (x) =>
              ' '.repeat(x.length)
            )
            if (clean.trim() || (boundary[0] && cols.length === 1)) {
              out += '<tr>'
              let col = 0,
                pos = at
              for (const cell of clean.split(/(?<!\\)&/g)) {
                const tag = /^\s*\\textbf\{/.test(cell) ? 'th' : 'td'
                const align = cols[col] === 'r' ? 'right' : cols[col] === 'c' ? 'center' : 'left'
                out +=
                  '<' +
                  tag +
                  ' style="text-align:' +
                  align +
                  (borders ? '' : ' ;border:none') +
                  '">' +
                  nested(cell, pos) +
                  '</' +
                  tag +
                  '>'
                col++
                pos += cell.length + 1
              }
              out += '</tr>'
            }
            at = spec.end + boundary.index + boundary[0].length
          }
          out += '</tbody></table>'
          continue
        }
        if (env === 'enumerate' || env === 'itemize' || env === 'description') {
          const tag = env === 'enumerate' ? 'ol' : 'ul'
          out += '<' + tag + '>'
          let nesting = 0,
            last = -1
          for (const hit of content.matchAll(/\\(begin|end|item)\b/g)) {
            if (hit[1] === 'begin') nesting++
            else if (hit[1] === 'end') nesting--
            else if (!nesting) {
              if (last >= 0)
                out += '<li>' + nested(content.slice(last, hit.index), a.end + last) + '</li>'
              last = hit.index + hit[0].length
            }
          }
          if (last >= 0) out += '<li>' + nested(content.slice(last), a.end + last) + '</li>'
          out += '</' + tag + '>'
          continue
        }
        if (containers.has(env)) {
          const tag = ['quote', 'quotation'].includes(env) ? 'blockquote' : 'div'
          const style = ['center', 'flushleft', 'flushright'].includes(env)
            ? ' style="text-align:' + env.replace('flush', '') + '"'
            : ''
          out += '<' + tag + style + '>' + nested(content, a.end) + '</' + tag + '>'
        } else out += '<pre>' + esc(s.slice(start, i)) + '</pre>'
        continue
      }
      if (
        [
          'title',
          'author',
          'date',
          'documentclass',
          'usepackage',
          'bibliography',
          'bibliographystyle'
        ].includes(name)
      ) {
        i = a.end
        continue
      }
      if (Object.hasOwn(sections, name) || Object.hasOwn(inlineTags, name)) {
        const tag = Object.hasOwn(sections, name) ? 'h' + sections[name] : inlineTags[name]
        out += '<' + tag + '>' + nested(a.text, a.start + 1) + '</' + tag + '>'
        i = a.end
        continue
      }
      if (name === 'textcolor' || name === 'colorbox') {
        const body = b()
        if (body) {
          const color = option?.text === 'HTML' ? '#' + plain : plain
          const style = /^(?:#[a-fA-F0-9]{6}|[a-zA-Z]+)$/.test(color)
            ? ' style="' + (name === 'colorbox' ? 'background-color' : 'color') + ':' + color + '"'
            : ''
          out += '<span' + style + '>' + nested(body.text, body.start + 1) + '</span>'
          i = body.end
          continue
        }
      }
      if (name === 'fontsize' || name === 'fontspec') {
        const tail = name === 'fontsize' ? b() : undefined
        const lead = tail?.end ?? a.end
        const rest = s.slice(lead).replace(/^\s*\\selectfont\b\s*/, '')
        const style =
          name === 'fontspec' && documentFontName(plain)
            ? 'font-family:' + plain
            : name === 'fontsize' && /^\d+(?:\.\d+)?(?:pt|px)?$/.test(plain)
              ? 'font-size:' + parseFloat(plain) + 'pt'
              : ''
        out +=
          '<span style="' + esc(style) + '">' + nested(rest, s.length - rest.length) + '</span>'
        i = s.length
        continue
      }
      if (name === 'label' || name === 'hypertarget') {
        const target = name === 'hypertarget' ? b() : undefined
        out += '<span id="' + esc(plain) + '" data-qon-bookmark=""></span>'
        if (target) out += nested(target.text, target.start + 1)
        i = target?.end ?? a.end
        continue
      }
      if (['href', 'hyperlink', 'url', 'ref', 'pageref'].includes(name)) {
        const text = name === 'href' || name === 'hyperlink' ? b() : undefined
        const href = ['ref', 'pageref', 'hyperlink'].includes(name) ? '#' + plain : plain
        const content = text ? nested(text.text, text.start + 1) : esc(plain)
        const attr = href.startsWith('qon:') ? 'data-qon-inline' : 'href'
        out += '<a ' + attr + '="' + esc(href) + '">' + content + '</a>'
        i = text?.end ?? a.end
        continue
      }
      if (name === 'footnote' || name === 'marginpar') {
        const note = notes.get(offset + start)
        out += note ? htmlNote(note) : '<sup>' + esc(plain) + '</sup>'
        i = a.end
        continue
      }
      if (name === 'includegraphics') {
        const src = Object.hasOwn(images, plain) ? images[plain] : ''
        out +=
          src && documentImage(src)
            ? '<img alt="' + esc(plain) + '" src="' + src + '">'
            : '<code>' + esc(plain) + '</code>'
        i = a.end
        continue
      }
      // 未知命令只以文字显示，不调用外部引擎、宏包、文件或网络。
      out += '<code>' + esc(s.slice(start, a.end)) + '</code>'
      i = a.end
    }
    return out
  }
  return display(body, from).replace(/(?:<br>){2,}(?=<(?:h[1-6]|ul|ol|pre|table|div)[ >])/g, '')
}
