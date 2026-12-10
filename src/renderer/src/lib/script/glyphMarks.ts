import type { GlyphMark, GlyphMarkPosition, Script } from '$lib/core/model'
import { scriptCacheStamp } from './render'
import { hasScriptClusterSpacing, scriptClusterGap } from './spacing'

export const GLYPH_MARK_POSITIONS: readonly GlyphMarkPosition[] = [
  'above',
  'below',
  'overlay',
  'left',
  'right'
]
export function validGlyphMark(value: unknown): value is GlyphMark {
  if (!value || typeof value !== 'object') return false
  const mark = value as Partial<GlyphMark>
  return (
    GLYPH_MARK_POSITIONS.includes(mark.position as GlyphMarkPosition) &&
    (mark.x === undefined || Number.isFinite(mark.x)) &&
    (mark.y === undefined || Number.isFinite(mark.y))
  )
}

interface Trie {
  next: Map<string, Trie>
  glyph?: { text: string; mark?: GlyphMark }
}
interface Index {
  root: Trie
  markFirst: Set<string>
}
const indexes = new WeakMap<
  Script,
  { stamp: number; glyphs: Script['glyphs']; length: number; index: Index }
>()
function indexFor(script: Script): Index {
  const cached = indexes.get(script),
    stamp = scriptCacheStamp()
  if (
    cached &&
    cached.stamp === stamp &&
    cached.glyphs === script.glyphs &&
    cached.length === script.glyphs.length
  )
    return cached.index
  const index: Index = { root: { next: new Map() }, markFirst: new Set() }
  for (const glyph of script.glyphs) {
    if (!glyph.char || /\s/u.test(glyph.char)) continue
    let node = index.root
    for (const ch of glyph.char) {
      let next = node.next.get(ch)
      if (!next) {
        next = { next: new Map() }
        node.next.set(ch, next)
      }
      node = next
    }
    if (node.glyph) continue
    const mark = validGlyphMark(glyph.mark) ? { ...glyph.mark } : undefined
    node.glyph = { text: glyph.char, mark }
    if (mark) index.markFirst.add(String.fromCodePoint(glyph.char.codePointAt(0)!))
  }
  indexes.set(script, { stamp, glyphs: script.glyphs, length: script.glyphs.length, index })
  return index
}
function longest(index: Index, text: string, at: number): Trie['glyph'] {
  let node = index.root,
    found: Trie['glyph']
  while (at < text.length) {
    const char = String.fromCodePoint(text.codePointAt(at)!)
    const next = node.next.get(char)
    if (!next) break
    node = next
    at += char.length
    if (node.glyph) found = node.glyph
  }
  return found
}

export interface ScriptMarkPart extends GlyphMark {
  text: string
  start: number
}
export interface ScriptTextPart {
  base: string
  start: number
  marks: ScriptMarkPart[]
  gapAfter: number
}
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** 在最终 Unicode 输出上分簇，不修改字符、次序或标记的 UTF-16 来源偏移。 */
export function layoutScriptText(script: Script, text: string): ScriptTextPart[] | null {
  if (!text) return null
  const index = indexFor(script),
    spacing = hasScriptClusterSpacing(script)
  if (
    !spacing &&
    (!index.markFirst.size || !Array.from(text).some((ch) => index.markFirst.has(ch)))
  )
    return null
  const native = segmenter.segment(text),
    clusters: ScriptTextPart[] = []
  let base: ScriptTextPart | undefined
  for (let start = 0; start < text.length;) {
    const glyph = longest(index, text, start)
    let end = glyph
      ? start + glyph.text.length
      : start + String.fromCodePoint(text.codePointAt(start)!).length
    // 字体自己的组合号、变体选择符、ZWJ 序列都随原生字素走；只有明确配置的附标才能拆出来。
    const grapheme = native.containing(end - 1)!
    const boundary = grapheme.index + grapheme.segment.length
    while (end < boundary && !longest(index, text, end)?.mark)
      end += String.fromCodePoint(text.codePointAt(end)!).length
    const token = text.slice(start, end)
    if (glyph?.mark && base) {
      base.marks.push({ ...glyph.mark, text: token, start })
    } else {
      const next: ScriptTextPart = { base: token, start, marks: [], gapAfter: 0 }
      const previous = clusters.at(-1)
      if (previous && spacing) previous.gapAfter = scriptClusterGap(script, previous.base, token)
      clusters.push(next)
      // 一行开头或空白后的附标照原样显示，不跨空格和换行借用底字。
      base = !glyph?.mark && !/\s/u.test(token) ? next : undefined
    }
    start = end
  }
  if (!clusters.some((c) => c.gapAfter || c.marks.length)) return null
  const parts: ScriptTextPart[] = []
  for (const cluster of clusters) {
    const previous = parts.at(-1)
    if (!cluster.marks.length && previous && !previous.marks.length && !previous.gapAfter) {
      previous.base += cluster.base
      previous.gapAfter = cluster.gapAfter
    } else parts.push(cluster)
  }
  return parts
}

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}
const escape = (text: string): string => text.replace(/[&<>"']/g, (ch) => entities[ch])
const em = (value: number): string => Number(value.toFixed(4)) + 'em'

function clusterHtml(part: ScriptTextPart): string {
  const gap = part.gapAfter ? 'margin-inline-end:' + em(part.gapAfter) : ''
  if (!part.marks.length)
    return gap ? `<span style="${gap}">${escape(part.base)}</span>` : escape(part.base)
  const left = part.marks.filter((m) => m.position === 'left').length
  const right = part.marks.filter((m) => m.position === 'right').length
  let nAbove = 0,
    nBelow = 0,
    nLeft = 0,
    nRight = 0,
    top = 0,
    bottom = 0
  const col = left + 1
  const marks = part.marks
    .map((mark) => {
      const x = mark.x ?? 0,
        y = mark.y ?? 0,
        position = mark.position
      let style: string
      if (position === 'left' || position === 'right') {
        const sideCol = position === 'left' ? col - ++nLeft : col + ++nRight
        style = `grid-area:1/${sideCol};align-self:center;transform:translate(${em(x / 0.65)},${em(y / 0.65)})`
      } else {
        let anchor = '50%',
          align = -50,
          dy = y
        if (position === 'above') {
          anchor = '0%'
          align = -100
          dy -= 0.65 * nAbove++
          top = Math.max(top, 0.65 - dy)
        }
        if (position === 'below') {
          anchor = '100%'
          align = 0
          dy += 0.65 * nBelow++
          bottom = Math.max(bottom, 0.65 + dy)
        }
        style = `position:absolute;grid-area:1/${col}/2/${col + 1};left:50%;top:${anchor};transform:translate(calc(-50% + ${em(x / 0.65)}),calc(${align}% + ${em(dy / 0.65)}))`
      }
      return `<span data-script-mark="${position}" data-script-start="${mark.start}" style="font-size:.65em;line-height:1;white-space:pre;${style}">${escape(mark.text)}</span>`
    })
    .join('')
  // 仅附标簇固定物理方位；簇间距仍继承外围的 RTL / 竖排逻辑方向。
  const box = `display:inline-grid;position:relative;writing-mode:horizontal-tb;direction:ltr;vertical-align:baseline;line-height:1;grid-template-columns:repeat(${1 + left + right},max-content);padding-top:${em(top)};padding-bottom:${em(bottom)}`
  return `<span data-script-cluster style="${gap}"><span style="${box}"><span data-script-base style="grid-area:1/${col};white-space:pre">${escape(part.base)}</span>${marks}</span></span>`
}

export function scriptPartsHtml(parts: ScriptTextPart[]): string {
  return parts.map(clusterHtml).join('')
}

/** 应用内和可打印 HTML 共用渲染，所有用户字符只作为转义文本输出。 */
export function scriptTextHtml(script: Script, text: string): string {
  const parts = layoutScriptText(script, text)
  return (
    (script.importedKerning && !script.projectKerningLookups?.length
      ? '<span data-script-text style="font-kerning:none">'
      : '<span data-script-text>') +
    (parts ? scriptPartsHtml(parts) : escape(text)) +
    '</span>'
  )
}
