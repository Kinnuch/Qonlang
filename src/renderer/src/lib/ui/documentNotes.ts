import { texNote } from '$lib/core/latexSyntax'
import type { DocPage } from '$lib/core/model'
import {
  appendDefinition,
  changeNote,
  htmlNote,
  newNote,
  type NoteKind
} from '$lib/core/documentNotes'
import type { VisualEditor } from './documentVisual'
import { applyEdit } from './documentScriptTyping'
import { flashOn } from './flash'
export function applyDocumentNote({
  page,
  kind,
  noteId,
  value,
  visual,
  field,
  change
}: {
  page: DocPage
  kind: NoteKind
  noteId?: string
  value: string | null
  visual?: VisualEditor
  field?: HTMLTextAreaElement
  change: (source: string) => void
}): void {
  if (noteId) {
    change(changeNote(page, noteId, value))
    return
  }
  if (!value?.trim()) return
  const note = newNote(page, kind, value)
  if (visual) {
    visual.execute({ kind: 'insert', value: htmlNote(note), afterSelection: true })
    return
  }
  if (!field || field.value !== page.markdown) return
  const at = field.selectionEnd,
    token =
      page.format === 'latex'
        ? texNote(kind, value)
        : page.format === 'html'
          ? htmlNote(note)
          : '[^' + note.id + ']'
  const next = page.markdown.slice(0, at) + token + page.markdown.slice(at)
  const text =
    page.format === 'html' || page.format === 'latex' ? next : appendDefinition(next, note)
  field.focus({ preventScroll: true })
  applyEdit(field, {
    from: at,
    to: field.value.length,
    text: text.slice(at),
    start: at + token.length,
    end: at + token.length
  })
}
// 每个引用分别记住出发位置，多个引用指向同一脚注也可以逐一返回。
const refOffsets = new WeakMap<HTMLElement, number>()
export function noteClick(
  event: MouseEvent,
  onedit?: (kind: NoteKind, id: string) => void
): boolean {
  if (!(event.target instanceof Element)) return false
  const link = event.target.closest<HTMLElement>('[data-note-go],[data-note-kind]')
  if (!link) return false
  event.preventDefault()
  if (link.dataset.noteGo) {
    const pane = link.closest<HTMLElement>('[data-tour="docs-preview"]')
    const target =
      pane &&
      [...pane.querySelectorAll<HTMLElement>('[data-note-point]')].find(
        (n) => n.dataset.notePoint === link.dataset.noteGo
      )
    if (pane && target) {
      const paneTop = pane.getBoundingClientRect().top
      if (link.dataset.notePoint) refOffsets.set(link, link.getBoundingClientRect().top - paneTop)
      const offset = refOffsets.get(target) ?? Math.min(80, pane.clientHeight * 0.25)
      pane.scrollTop += target.getBoundingClientRect().top - paneTop - offset
      flashOn(target, false).update(true)
    }
  } else if (link.dataset.noteId)
    onedit?.(link.dataset.noteKind === 'footnote' ? 'footnote' : 'sidenote', link.dataset.noteId)
  return true
}
