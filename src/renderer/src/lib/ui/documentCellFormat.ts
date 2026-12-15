import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import {
  markdownTableAt,
  markdownCellOffsets,
  markdownCellSpan,
  markdownFence,
  closesMarkdownFence,
  markdownHtmlTableEnd
} from '$lib/core/markdownTable'
import type { ScriptEdit } from './documentScriptTyping'

type Interval = [number, number]

// 只改动选中的文字，不把表格管道、分隔行、合并标记和表尾属性包进格式中。
function markdownText(source: string, start: number, end: number): Interval[] | null {
  const lines = source.split('\n'),
    offsets = [0],
    ranges: Interval[] = []
  for (const line of lines) offsets.push(offsets.at(-1)! + line.length + 1)
  let fence: string | null = null,
    hit = false
  for (let i = 0; i < lines.length && offsets[i] < end;) {
    const line = lines[i]
    if (fence || markdownFence(line)) {
      fence = fence ? (closesMarkdownFence(line, fence) ? null : fence) : markdownFence(line)
      i++
      continue
    }
    const legacy = markdownHtmlTableEnd(lines, i)
    if (legacy) {
      i = legacy
      continue
    }
    const table = markdownTableAt(lines, i)
    if (!table) {
      if (offsets[i] + line.length > start) ranges.push([offsets[i], offsets[i] + line.length])
      i++
      continue
    }
    if (offsets[table.end] - 1 > start) {
      hit = true
      for (let row = 0; row < table.rows.length; row++) {
        const y = i + row + Number(table.delimiter && row > 0)
        const base = offsets[y],
          raw = lines[y]
        if (base >= end || base + raw.length <= start) continue
        const cols = markdownCellOffsets(raw)
        const tail = /(\\*)\|\s*$/.exec(raw)
        const last = tail && tail[1].length % 2 === 0 ? tail.index + tail[1].length : raw.length
        for (const [col, x] of cols.entries()) {
          const span = markdownCellSpan(table, row, col)
          if (span?.colspan === 0) continue
          let left = x,
            right = cols[col + 1] === undefined ? last : cols[col + 1] - 1
          if (span) {
            // 解析器已判定这是合法合并，格式只作用于方括号内的正文。
            left = raw.indexOf('[', x) + 1
            right = raw.lastIndexOf(']{', right)
          }
          if (base + right <= start || base + left >= end) continue
          if (table.rows[row][col]?.includes('\n')) {
            // 每一段会分别渲染，不能让起止标记跨过换行。代码、公式及引用中的反斜杠仍属正文。
            const rawCell = raw.slice(left, right)
            const breaks =
              /`+[^`\n]+`+|\$\$[^$\n]+\$\$|\$(?:\\.|[^$\\\n])+\$|\[\[[^\]\n]+\]\]|<[\w-]+\s+[^<>\n]*>|\]\([^\s)\n]+\)|\\+ /g
            const initial = left
            for (const part of rawCell.matchAll(breaks)) {
              if (part[0] !== '\\\\ ') continue
              ranges.push([base + left, base + initial + part.index])
              left = initial + part.index + 3
            }
          }
          ranges.push([base + left, base + right])
        }
      }
    }
    i = table.end
  }
  return hit ? ranges : null
}

// HTML 中的换行不是列边界。通过解析器给出的原始偏移，保留单元格属性和嵌套标签。
function htmlText(source: string, start: number, end: number): Interval[] | null {
  if (!/<\/?(?:table|tr|td|th|thead|tbody|tfoot)\b/i.test(source.slice(start, end))) return null
  const ranges: Interval[] = []
  let hit = false
  function visit(node: DefaultTreeAdapterTypes.ChildNode, depth: number): void {
    const loc = node.sourceCodeLocation
    if (depth > 128 || (loc && (loc.endOffset <= start || loc.startOffset >= end))) return
    if (node.nodeName === '#text' && loc) {
      ranges.push([loc.startOffset, loc.endOffset])
      return
    }
    if (!('tagName' in node)) return
    if (node.tagName === 'table') hit = true
    if (
      ['style', 'script', 'pre', 'code', 'template'].includes(node.tagName) ||
      node.attrs.some((a) => a.name === 'data-qon-formula' || a.name === 'data-qon-inline')
    )
      return
    for (const child of node.childNodes) visit(child, depth + 1)
  }
  for (const node of parseFragment(source, { sourceCodeLocationInfo: true }).childNodes)
    visit(node, 0)
  return hit ? ranges.sort((a, b) => a[0] - b[0]) : null
}

export function formatCellSelection(
  source: string,
  start: number,
  end: number,
  html: boolean,
  format: (value: string) => string
): ScriptEdit | null {
  if (start === end || (!html && !source.includes('|'))) return null
  const ranges = html ? htmlText(source, start, end) : markdownText(source, start, end)
  if (!ranges) return null
  const pieces: string[] = []
  let at = start
  for (const [left, right] of ranges) {
    let a = Math.max(left, start),
      b = Math.min(right, end)
    if (a >= b) continue
    if (
      a === start &&
      b === end &&
      left <= start &&
      right >= end &&
      !html &&
      source.slice(start, end).trim() === source.slice(start, end)
    )
      return null
    while (a < b && /\s/.test(source[a])) a++
    while (b > a && /\s/.test(source[b - 1])) b--
    if (a >= b || a < at) continue
    pieces.push(source.slice(at, a), format(source.slice(a, b)))
    at = b
  }
  pieces.push(source.slice(at, end))
  const text = pieces.join('')
  return { from: start, to: end, text, start, end: start + text.length }
}
