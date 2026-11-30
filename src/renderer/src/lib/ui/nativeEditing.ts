import { eventShortcut, type ShortcutKeyEvent } from '../../../../shared/shortcuts'
import type { TextEditingState } from '$lib/platform/types'

/** 输入区保留系统编辑、光标移动和Option字符输入，不受应用快捷键重绑影响。 */
export function nativeTextShortcut(event: ShortcutKeyEvent): boolean {
  if (event.altKey && !event.ctrlKey && !event.metaKey) return true
  const key = eventShortcut(event)?.split('+').at(-1)
  return (
    !!(event.ctrlKey || event.metaKey) &&
    !!key &&
    [
      'A',
      'C',
      'X',
      'V',
      'Z',
      'Y',
      'Left',
      'Right',
      'Up',
      'Down',
      'Home',
      'End',
      'Backspace',
      'Delete'
    ].includes(key)
  )
}

/** 按实际继承边界识别编辑区；false岛不会被外层contenteditable误当作可编辑。 */
export function isEditableTarget(target: EventTarget | null): boolean {
  let element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  const doc = element?.ownerDocument
  while (element) {
    if (element.matches('input,textarea,select,[role="textbox"]')) return true
    const attribute = element.getAttribute('contenteditable')
    if (attribute !== null) {
      const value = attribute.trim().toLowerCase()
      if (value === 'false') return false
      if (value === '' || value === 'true' || value === 'plaintext-only') return true
    }
    element = element.parentElement
  }
  return doc?.designMode.toLowerCase() === 'on'
}

export function selectedTextCopy(
  event: ShortcutKeyEvent & { keyCode?: number },
  selectedText: boolean,
  mac: boolean
): boolean {
  if (!selectedText || event.keyCode === 229) return false
  return eventShortcut(event) === (mac ? 'Meta+C' : 'Ctrl+C')
}

/** 主进程仅收到两个布尔。焦点立即上报，选区只在是否有正文的状态变化时上报。 */
export function installTextEditingSync(
  publish: (state: TextEditingState) => void | Promise<void>,
  doc: Document = document,
  browser: Window = window
): () => void {
  let last: TextEditingState | null = null
  let disposed = false
  const send = (state: TextEditingState): void => {
    if (last?.editable === state.editable && last.selectedText === state.selectedText) return
    last = state
    const failed = (): void => {
      if (last === state) last = null
    }
    try {
      void Promise.resolve(publish(state)).catch(failed)
    } catch {
      failed()
    }
  }
  const sync = (): void => {
    if (disposed) return
    send({
      editable: isEditableTarget(doc.activeElement),
      selectedText: !!doc.getSelection()?.toString()
    })
  }
  const focusOut = (): void => {
    queueMicrotask(sync)
  }
  const clear = (): void => {
    send({ editable: false, selectedText: false })
  }
  doc.addEventListener('focusin', sync, true)
  doc.addEventListener('focusout', focusOut, true)
  doc.addEventListener('selectionchange', sync)
  browser.addEventListener('focus', sync)
  browser.addEventListener('pagehide', clear)
  sync()
  return () => {
    disposed = true
    doc.removeEventListener('focusin', sync, true)
    doc.removeEventListener('focusout', focusOut, true)
    doc.removeEventListener('selectionchange', sync)
    browser.removeEventListener('focus', sync)
    browser.removeEventListener('pagehide', clear)
    clear()
  }
}
