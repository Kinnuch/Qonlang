import { texNotes, texNote } from './latexSyntax'
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { closesMarkdownFence, markdownFence } from './markdownTable'
import type { DocPage } from './model'

export type NoteKind = 'footnote' | 'sidenote'
export interface DocumentNote {
  kind: NoteKind
  id: string
  text: string
}
const definition = /^ {0,3}\[\^([\p{L}\p{M}\p{N}_.:-]{1,96})\]:[ \t]*(.+)$/u
const valid = /^[\p{L}\p{M}\p{N}_.:-]{1,96}$/u
const escape = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const clean = (value: string): string => value.trim().replace(/[\r\n]+/g, ' ')
type Page = Pick<DocPage, 'format' | 'markdown'>
function visitMarkdown(source: string, action: (line: string, index: number) => string): string {
  let fence: string | null = null
  return source
    .split('\n')
    .map((line, index) => {
      if (fence) {
        if (closesMarkdownFence(line, fence)) fence = null
        return line
      }
      fence = markdownFence(line)
      return fence ? line : action(line, index)
    })
    .join('\n')
}
export function markdownNotes(source: string): Map<string, DocumentNote> {
  const notes = new Map<string, DocumentNote>()
  if (!source.includes('[^')) return notes
  visitMarkdown(source, (line) => {
    const hit = definition.exec(line.trimEnd())
    if (hit && !notes.has(hit[1]))
      notes.set(hit[1], {
        id: hit[1],
        kind: hit[1].startsWith('side-') ? 'sidenote' : 'footnote',
        text: hit[2].trim()
      })
    return line
  })
  return notes
}
export function htmlNote(note: DocumentNote): string {
  return (
    '<span data-qon-note="' +
    note.kind +
    '" data-note-id="' +
    escape(note.id) +
    '">' +
    escape(clean(note.text)) +
    '</span>'
  )
}
export function readNote(node: Tree.Element): DocumentNote | undefined {
  if (node.tagName !== 'span') return
  const attr = (name: string): string => node.attrs.find((a) => a.name === name)?.value ?? ''
  const kind = attr('data-qon-note'),
    id = attr('data-note-id')
  if (
    (kind !== 'footnote' && kind !== 'sidenote') ||
    !valid.test(id) ||
    node.childNodes.some((n) => n.nodeName !== '#text')
  )
    return
  const text = node.childNodes.map((n) => (n as Tree.TextNode).value).join('')
  return { kind, id, text }
}
function htmlNotes(source: string): Array<DocumentNote & { start: number; end: number }> {
  const out: Array<DocumentNote & { start: number; end: number }> = []
  if (!source.includes('data-qon-note')) return out
  function visit(n: Tree.ChildNode, depth: number): void {
    if (
      depth > 128 ||
      !('tagName' in n) ||
      ['code', 'pre', 'script', 'style', 'template'].includes(n.tagName)
    )
      return
    const note = readNote(n),
      loc = n.sourceCodeLocation
    if (note && loc) {
      out.push({ ...note, start: loc.startOffset, end: loc.endOffset })
      return
    }
    for (const child of n.childNodes) visit(child, depth + 1)
  }
  for (const n of parseFragment(source, { sourceCodeLocationInfo: true }).childNodes) visit(n, 0)
  return out
}
export function notesIn(page: Page): Map<string, DocumentNote> {
  if (page.format === 'latex') return new Map(texNotes(page.markdown).map((n) => [n.id, n]))
  return page.format === 'html'
    ? new Map(htmlNotes(page.markdown).map((n) => [n.id, n]))
    : markdownNotes(page.markdown)
}
export function newNote(page: Page, kind: NoteKind, text: string): DocumentNote {
  const taken = notesIn(page)
  const prefix = kind === 'sidenote' ? 'side-' : ''
  let i = 1
  while (taken.has(prefix + i) || page.markdown.includes('[^' + prefix + i + ']')) i++
  return { kind, id: prefix + i, text: clean(text) }
}
export function appendDefinition(source: string, n: DocumentNote): string {
  return (
    source +
    (source.endsWith('\n\n') ? '' : source.endsWith('\n') ? '\n' : '\n\n') +
    '[^' +
    n.id +
    ']: ' +
    clean(n.text)
  )
}
export function changeNote(page: Page, id: string, text: string | null): string {
  const source = page.markdown
  if (page.format === 'latex') {
    const n = texNotes(source).find((n) => n.id === id)
    if (n && text === n.text) return source
    return n
      ? source.slice(0, n.start) +
          (text === null ? '' : texNote(n.kind, text)) +
          source.slice(n.end)
      : source
  }
  if (page.format === 'html') {
    let next = source
    for (const note of htmlNotes(source).reverse()) {
      if (note.id === id)
        next =
          next.slice(0, note.start) +
          (text === null ? '' : htmlNote({ ...note, text })) +
          next.slice(note.end)
    }
    return next
  }
  return visitMarkdown(source, (line) => {
    if (definition.exec(line)?.[1] === id)
      return text === null ? '' : '[^' + id + ']: ' + clean(text)
    if (text !== null) return line
    return line.replace(/\x60[^\x60]*\x60|\\.|\[\^[^\]\n]+\]/g, (part) =>
      part === '[^' + id + ']' ? '' : part
    )
  })
}

export const NOTE_CSS =
  '.qon-note-ref{vertical-align:super;font-size:.76em;line-height:1.2;cursor:pointer;white-space:nowrap}.qon-sidenote{display:inline-block;vertical-align:baseline;font-size:.9em;padding:.25em .55em;border-inline-start:2px solid currentColor;margin-inline:.5em;overflow-wrap:anywhere}.qon-footnotes{clear:both;border-block-start:1px solid currentColor;margin-block-start:2em;padding-block-start:.65em;font-size:.9em}.qon-footnotes>div{padding-block:.3em;overflow-wrap:anywhere}.qon-footnotes a{margin-inline-start:.5em}@media(min-width:760px){.qon-sidenote{float:inline-end;clear:inline-end;inline-size:25%}}'

// 预览编号按引用顺序排列。定义不进入可编辑的显示文字，重复引用各有自己的回跳位置。
export class NoteRenderer {
  definitions: Map<string, DocumentNote>
  private foot = new Map<string, { note: DocumentNote; refs: number[]; number: number }>()
  private seen = new Map<string, number>()
  constructor(
    source: string,
    private visual: boolean,
    private exporting: boolean,
    private labels?: Record<NoteKind, string>
  ) {
    this.definitions = markdownNotes(source)
  }
  isDefinition(line: string): boolean {
    const hit = definition.exec(line)
    return !!hit && this.definitions.has(hit[1])
  }
  render(note: DocumentNote): string {
    const { id, kind, text } = note
    const count = (this.seen.get(id) ?? 0) + 1
    this.seen.set(id, count)
    const ref = 'qon-ref-' + id + '-' + count,
      dest = 'qon-foot-' + id
    const meta =
      ' data-note-id="' +
      escape(id) +
      '" data-note-kind="' +
      kind +
      '" data-note-text="' +
      escape(text) +
      '"'
    if (this.visual) {
      // 两类标注独立编号。类型名只在编辑时展示，保存仍使用原始 ID。
      const number = id.replace(/^side-/, '')
      const label = this.labels?.[kind] ?? kind
      const caption = label + ' ' + number
      return (
        '<span contenteditable="false" role="button" tabindex="0" class="qon-note-ref"' +
        meta +
        ' aria-label="' +
        escape(caption + ' · ' + text) +
        '">' +
        escape(caption) +
        '</span>'
      )
    }
    const attr = this.exporting ? ' data-qon-note-out=""' + meta : ''
    if (kind === 'sidenote')
      return (
        '<span' +
        attr +
        ' class="qon-sidenote"><sup>[' +
        escape(id.replace(/^side-/, '')) +
        ']</sup> ' +
        escape(text) +
        '</span>'
      )
    let info = this.foot.get(id)
    if (!info) {
      info = { note, refs: [], number: this.foot.size + 1 }
      this.foot.set(id, info)
    }
    info.refs.push(count)
    const number = info.number
    return (
      '<sup' +
      attr +
      ' class="qon-note-ref"><a data-note-point="' +
      ref +
      '" data-note-go="' +
      dest +
      '"' +
      (this.exporting ? ' id="' + ref + '"' : '') +
      ' href="#' +
      dest +
      '" title="' +
      escape(text) +
      '">[' +
      number +
      ']</a></sup>'
    )
  }
  footer(): string {
    if (!this.foot.size || this.visual) return ''
    let number = 0
    return (
      '<section data-qon-footnotes="" class="qon-footnotes">' +
      [...this.foot.values()]
        .map(({ note, refs }) => {
          const dest = 'qon-foot-' + note.id
          return (
            '<div data-note-point="' +
            dest +
            '"' +
            (this.exporting ? ' id="' + dest + '"' : '') +
            '><strong>' +
            ++number +
            '.</strong> ' +
            escape(note.text) +
            ' ' +
            refs
              .map((n) => {
                const back = 'qon-ref-' + note.id + '-' + n
                return (
                  '<a data-note-go="' +
                  back +
                  '" href="#' +
                  back +
                  '">↩' +
                  (refs.length > 1 ? n : '') +
                  '</a>'
                )
              })
              .join(' ') +
            '</div>'
          )
        })
        .join('') +
      '</section>'
    )
  }
}
