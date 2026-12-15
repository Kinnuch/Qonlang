export type ScriptPosition = 'sup' | 'sub'

interface ScriptRun {
  kind: ScriptPosition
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

// 工具栏只改动当前行的简单上下标，光标落在标签源码里时仍可按普通文本编辑。
function runAt(source: string, at: number): ScriptRun | null {
  const start = source.lastIndexOf('\n', at - 1) + 1
  const newline = source.indexOf('\n', at)
  const line = source.slice(start, newline === -1 ? undefined : newline)
  if (!line.includes('<')) return null
  for (const m of line.matchAll(/<(sup|sub)>(.*?)<\/\1>/gi)) {
    const left = start + m.index + 5
    if (left > at) break
    if (left + m[2].length >= at)
      return { kind: m[1].toLowerCase() as ScriptPosition, start: left, end: left + m[2].length }
  }
  return null
}

export function scriptAt(source: string, start: number, end = start): ScriptPosition | null {
  const run = runAt(source, start)
  return run && end <= run.end ? run.kind : null
}

function wrap(body: string, kind: ScriptPosition | null): string {
  return kind && body ? '<' + kind + '>' + body + '</' + kind + '>' : body
}

/** 只替换必要的范围。切换部分选区时，左右两段保留原来的上标或下标。 */
export function scriptEdit(
  source: string,
  start: number,
  end: number,
  kind: ScriptPosition | null,
  inserted?: string
): ScriptEdit {
  const left = runAt(source, start)
  const right = start === end ? left : runAt(source, end)
  const from = left ? left.start - 5 : start
  const to = right ? right.end + 6 : end
  const before = left ? wrap(source.slice(left.start, start), left.kind) : ''
  const after = right ? wrap(source.slice(end, right.end), right.kind) : ''
  const body = inserted ?? source.slice(start, end).replace(/<\/?(?:sup|sub)>/gi, '')
  const formatted = body
    .split('\n')
    .map((line) => wrap(line, kind))
    .join('\n')
  const opening = kind && formatted.startsWith('<' + kind + '>') ? 5 : 0
  const closing = kind && formatted.endsWith('</' + kind + '>') ? 6 : 0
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
  function refresh(): void {
    if (!field || composing) return
    const { selectionStart: start, selectionEnd: end, value } = field
    if (pending && (pending.at !== start || start !== end || value !== pending.source))
      pending = null
    show(pending?.kind ?? scriptAt(value, start, end))
  }
  function toggle(kind: ScriptPosition): void {
    if (!field || field.readOnly || field.disabled || composing) return
    field.focus({ preventScroll: true })
    refresh()
    const { selectionStart: start, selectionEnd: end, value } = field
    const current = scriptAt(value, start, end)
    if (start !== end) {
      pending = null
      applyEdit(field, scriptEdit(value, start, end, current === kind ? null : kind))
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
    const run = runAt(node.value, at)
    if (!run) return
    if (run.start === run.end || (at > run.start && at < run.end))
      applyEdit(node, scriptEdit(node.value, at, at, null, ''))
    else {
      const outside = at === run.start ? at - 5 : at + 6
      node.setSelectionRange(outside, outside)
    }
  }
  function beforeInput(event: Event): void {
    const input = event as InputEvent
    if (!field || composing || input.isComposing || !input.cancelable || field.readOnly) return
    refresh()
    if (!pending || !input.inputType.startsWith('insert') || !input.data) return
    const { source, at, kind } = pending
    pending = null
    event.preventDefault()
    applyEdit(field, scriptEdit(source, at, at, kind, input.data))
    refresh()
  }
  function onKey(event: KeyboardEvent): void {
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
      run = runAt(field.value, at)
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
        applyEdit(node, scriptEdit(value, at, end, kind, value.slice(at, end)))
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
