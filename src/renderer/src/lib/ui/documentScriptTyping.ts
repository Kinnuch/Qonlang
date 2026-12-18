import { formatCellSelection } from './documentCellFormat'
import { markdownScript } from '$lib/core/documentMarkdownSyntax'
export type ScriptPosition = 'sup' | 'sub'

interface ScriptRun {
  kind: ScriptPosition
  markdown: boolean
  start: number
  end: number
}

export interface ScriptEdit {
  from: number
  to: number
  text: string
  start: number
  end: number
}

// 仅识别成对的标记。Markdown 旧文档中的裸标签继续可编辑，代码、公式和删除线中的符号不参与。
function scriptRuns(line: string, markdown: boolean): ScriptRun[] {
  const runs: ScriptRun[] = []
  const pattern = markdown
    ? /`[^`]*`|\$(?:\\.|[^$\\\n])+\$|\[\[[^\]\n]+\]\]|~~[^~\n]*~~|<(sup|sub)>(.*?)<\/\1>|(?<![\\^])\^(?!\^)((?:\\.|[^^\\\n])*)\^|(?<![\\~])~(?!~)((?:\\.|[^~\\\n])*)~/gi
    : /<(sup|sub)>(.*?)<\/\1>/gi
  for (const m of line.matchAll(pattern)) {
    if (!m[1] && m[3] === undefined && m[4] === undefined) continue
    const kind = m[1] ? (m[1].toLowerCase() as ScriptPosition) : m[3] !== undefined ? 'sup' : 'sub'
    const start = m.index + (m[1] ? 5 : 1)
    runs.push({ kind, start, end: start + (m[2] ?? m[3] ?? m[4]).length, markdown: !m[1] })
  }
  return runs
}

function runAt(source: string, at: number, markdown: boolean): ScriptRun | null {
  const start = at === 0 ? 0 : source.lastIndexOf('\n', at - 1) + 1
  const newline = source.indexOf('\n', at)
  const line = source.slice(start, newline === -1 ? undefined : newline)
  const run = scriptRuns(line, markdown).find(
    (item) => item.start <= at - start && item.end >= at - start
  )
  return run ? { ...run, start: run.start + start, end: run.end + start } : null
}

export function scriptAt(
  source: string,
  start: number,
  end = start,
  markdown = false
): ScriptPosition | null {
  const run = runAt(source, start, markdown)
  return run && end <= run.end ? run.kind : null
}

function wrap(
  body: string,
  kind: ScriptPosition | null,
  markdown: boolean,
  preserve = false
): string {
  if (!kind || !body) return body
  if (!markdown) return '<' + kind + '>' + body + '</' + kind + '>'
  if (!preserve) return markdownScript(body, kind)
  const mark = kind === 'sup' ? '^' : '~'
  return mark + body + mark
}

// 只剥掉完整且属于选区的上下标。不要全局删除正文里的波浪线或数学符号。
function unwrap(body: string, markdown: boolean): string {
  if (!markdown) return body.replace(/<\/?(?:sup|sub)>/gi, '')
  let out = '',
    at = 0
  for (const run of scriptRuns(body, true)) {
    out += body.slice(at, run.start - (run.markdown ? 1 : 5)) + body.slice(run.start, run.end)
    at = run.end + (run.markdown ? 1 : 6)
  }
  return out + body.slice(at)
}

/** 只替换必要的范围。切换部分选区时，左右两段保留原来的上标或下标。 */
export function scriptEdit(
  source: string,
  start: number,
  end: number,
  kind: ScriptPosition | null,
  inserted?: string,
  markdown = false
): ScriptEdit {
  if (inserted === undefined && start !== end) {
    const edit = formatCellSelection(source, start, end, !markdown, (text) =>
      wrap(unwrap(text, markdown), kind, markdown)
    )
    if (edit) return edit
  }
  const left = runAt(source, start, markdown)
  const right = start === end ? left : runAt(source, end, markdown)
  let from = left ? left.start - (left.markdown ? 1 : 5) : start
  let to = right ? right.end + (right.markdown ? 1 : 6) : end
  let before = left ? wrap(source.slice(left.start, start), left.kind, left.markdown, true) : ''
  let after = right ? wrap(source.slice(end, right.end), right.kind, right.markdown, true) : ''
  // 跨过两段标记时，选区中只包含一半的起止符也要跟着原格式去掉。
  let body = inserted ?? source.slice(start, end)
  if (inserted === undefined && markdown && start !== end) {
    const begin = left && end > left.end ? left.end + (left.markdown ? 1 : 6) : start
    const finish = right && start < right.start ? right.start - (right.markdown ? 1 : 5) : end
    if (begin <= finish)
      body =
        (left && begin > start ? source.slice(start, left.end) : '') +
        source.slice(begin, finish) +
        (right && finish < end ? source.slice(right.start, end) : '')
  }
  let formatted = body
    .split('\n')
    .map((line) => wrap(inserted === undefined ? unwrap(line, markdown) : line, kind, markdown))
    .join('\n')
  const mark = kind === 'sup' ? '^' : '~'
  const open = markdown ? mark : '<' + kind + '>',
    close = markdown ? mark : '</' + kind + '>'
  let opening = kind && formatted.startsWith(open) ? open.length : 0
  let closing = kind && formatted.endsWith(close) ? close.length : 0
  // 紧挨的同类标记应复用已有起止符，尤其不要把两个下标的交界写成删除线。
  if (markdown && kind && opening && before && left?.markdown && left.kind === kind) {
    before = before.slice(0, -1)
    formatted = formatted.slice(1)
    opening = 0
  }
  if (markdown && kind && closing && after && right?.markdown && right.kind === kind) {
    after = after.slice(1)
    formatted = formatted.slice(0, -1)
    closing = 0
  }
  if (markdown && kind && opening && !before && source[from - 1] === mark) {
    const previous = runAt(source, from - 1, true)
    if (previous?.markdown && previous.kind === kind && previous.end === from - 1) {
      from--
      formatted = formatted.slice(1)
      opening = 0
    }
  }
  if (markdown && kind && closing && !after && source[to] === mark) {
    const next = runAt(source, to + 1, true)
    if (next?.markdown && next.kind === kind && next.start === to + 1) {
      to++
      formatted = formatted.slice(0, -1)
      closing = 0
    }
  }
  const contentEnd = from + before.length + formatted.length - closing
  return {
    from,
    to,
    text: before + formatted + after,
    start: inserted === undefined ? from + before.length + opening : contentEnd,
    end: contentEnd
  }
}

/** 原生插入保留浏览器撤销记录。没有选区时，等第一个字符提交再生成标签。 */
export function applyEdit(field: HTMLTextAreaElement, edit: ScriptEdit): void {
  const top = field.scrollTop,
    left = field.scrollLeft
  const old = field.value.slice(edit.from, edit.to)
  if (old !== edit.text) {
    field.setSelectionRange(edit.from, edit.to)
    if (!field.ownerDocument.execCommand('insertText', false, edit.text)) {
      field.setRangeText(edit.text, edit.from, edit.to, 'end')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  field.setSelectionRange(edit.start, edit.end)
  field.scrollTop = top
  field.scrollLeft = left
}

interface TypingController {
  toggle: (kind: ScriptPosition) => void
  attach: (
    node: HTMLTextAreaElement,
    id: string
  ) => { update: (id: string) => void; destroy: () => void }
}

export function scriptTyping(show: (kind: ScriptPosition | null) => void): TypingController {
  let field: HTMLTextAreaElement | null = null
  let pending: { at: number; source: string; kind: ScriptPosition } | null = null
  let composing = false
  const markdown = (): boolean => field?.dataset.documentSource === 'markdown'
  function refresh(): void {
    if (!field || composing) return
    if (field.dataset.documentSource === 'latex') {
      pending = null
      show(null)
      return
    }
    const { selectionStart: start, selectionEnd: end, value } = field
    if (pending && (pending.at !== start || start !== end || value !== pending.source))
      pending = null
    show(pending?.kind ?? scriptAt(value, start, end, markdown()))
  }
  function toggle(kind: ScriptPosition): void {
    if (!field || field.readOnly || field.disabled || composing) return
    field.focus({ preventScroll: true })
    refresh()
    const { selectionStart: start, selectionEnd: end, value } = field
    const current = scriptAt(value, start, end, markdown())
    if (start !== end) {
      pending = null
      applyEdit(
        field,
        scriptEdit(value, start, end, current === kind ? null : kind, undefined, markdown())
      )
    } else if (pending?.kind === kind) {
      pending = null
    } else if (current === kind) {
      pending = null
      exitRun(field)
    } else pending = { at: start, source: value, kind }
    refresh()
  }
  function exitRun(node: HTMLTextAreaElement): void {
    const at = node.selectionStart
    const run = runAt(node.value, at, markdown())
    if (!run) return
    if (run.start === run.end || (at > run.start && at < run.end))
      applyEdit(node, scriptEdit(node.value, at, at, null, '', markdown()))
    else {
      const outside = at === run.start ? at - (run.markdown ? 1 : 5) : at + (run.markdown ? 1 : 6)
      node.setSelectionRange(outside, outside)
    }
  }
  function beforeInput(event: Event): void {
    const input = event as InputEvent
    if (
      !field ||
      field.dataset.documentSource === 'latex' ||
      composing ||
      input.isComposing ||
      !input.cancelable ||
      field.readOnly
    )
      return
    refresh()
    if (!pending || !input.inputType.startsWith('insert') || !input.data) return
    const { source, at, kind } = pending
    pending = null
    event.preventDefault()
    applyEdit(field, scriptEdit(source, at, at, kind, input.data, markdown()))
    refresh()
  }
  function onKey(event: KeyboardEvent): void {
    if (field?.dataset.documentSource === 'latex') return
    if (
      !field ||
      event.isComposing ||
      composing ||
      field.readOnly ||
      event.defaultPrevented ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    if (event.key === 'Escape' && pending) {
      pending = null
      refresh()
      event.preventDefault()
      return
    }
    if (field.selectionStart !== field.selectionEnd) return
    const at = field.selectionStart,
      run = runAt(field.value, at, markdown())
    if (!run) return
    const backward = event.key === 'ArrowLeft' || event.key === 'Backspace'
    const forward = event.key === 'ArrowRight' || event.key === 'Delete'
    if (
      (backward && at === run.start) ||
      (forward && at === run.end) ||
      event.key === 'Escape' ||
      event.key === 'Enter'
    ) {
      if (event.key !== 'Enter') event.preventDefault()
      pending = null
      exitRun(field)
      refresh()
    }
  }
  function startComposition(): void {
    refresh()
    composing = true
  }
  function endComposition(): void {
    composing = false
    if (!field || !pending) return
    const node = field,
      draft = pending
    // 等输入法提交最后一次 input；预编辑阶段不改 value 或选区。
    queueMicrotask(() => {
      if (field !== node || node.readOnly || pending !== draft || composing) return
      const { source, at, kind } = draft
      const value = node.value,
        end = at + value.length - source.length
      if (
        end > at &&
        value.slice(0, at) === source.slice(0, at) &&
        value.slice(end) === source.slice(at)
      ) {
        pending = null
        applyEdit(node, scriptEdit(value, at, end, kind, value.slice(at, end), markdown()))
      }
      refresh()
    })
  }
  function reset(): void {
    pending = null
    composing = false
    show(null)
  }
  return {
    toggle,
    attach(node, id) {
      field = node
      const sync = ['input', 'select', 'selectionchange', 'focus', 'pointerup', 'keyup']
      for (const name of sync) node.addEventListener(name, refresh)
      node.addEventListener('beforeinput', beforeInput)
      node.addEventListener('keydown', onKey)
      node.addEventListener('compositionstart', startComposition)
      node.addEventListener('compositionend', endComposition)
      return {
        update(next: string) {
          if (next !== id) {
            id = next
            reset()
          }
        },
        destroy() {
          for (const name of sync) node.removeEventListener(name, refresh)
          node.removeEventListener('beforeinput', beforeInput)
          node.removeEventListener('keydown', onKey)
          node.removeEventListener('compositionstart', startComposition)
          node.removeEventListener('compositionend', endComposition)
          field = null
          reset()
        }
      }
    }
  }
}
