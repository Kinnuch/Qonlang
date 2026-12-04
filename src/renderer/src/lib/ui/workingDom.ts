import type { WorkspaceEditor, WorkspaceView } from '../../../../shared/workspace'

export function workingEditor(
  element: Element | null = document.activeElement
): WorkspaceEditor | null {
  if (!(element instanceof HTMLElement) || !element.closest('.page,#inspector-slot,.topbar'))
    return null
  if (
    !(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) ||
    (element instanceof HTMLInputElement && element.type === 'password')
  )
    return null
  let selector = element.id ? `[id=${JSON.stringify(element.id)}]` : ''
  if (!selector) {
    const group = element.closest<HTMLElement>('[data-sense-id]'),
      root = group ?? element.closest<HTMLElement>('#inspector-slot,.page,.topbar')!
    const prefix = group
      ? `[data-sense-id=${JSON.stringify(group.dataset.senseId)}]`
      : root.id
        ? `[id=${JSON.stringify(root.id)}]`
        : root.matches('.topbar')
          ? '.topbar'
          : '.page'
    const path: string[] = []
    let node: HTMLElement | null = element
    while (node && node !== root && path.length < 12) {
      let index = 1
      for (let prior = node.previousElementSibling; prior; prior = prior.previousElementSibling)
        if (prior.tagName === node.tagName) index++
      path.unshift(
        node.dataset.localizedLanguage
          ? `[data-localized-language=${JSON.stringify(node.dataset.localizedLanguage)}]`
          : `${node.tagName.toLowerCase()}:nth-of-type(${index})`
      )
      node = node.parentElement
    }
    if (node !== root) return null
    selector = [prefix, ...path].join(' > ')
  }
  return {
    selector,
    start: element.selectionStart,
    end: element.selectionEnd,
    direction: element.selectionDirection ?? 'none',
    top: element.scrollTop,
    left: element.scrollLeft
  }
}
export function workingScrolls(): WorkspaceView['scrolls'] {
  return [...document.querySelectorAll<HTMLElement>('[data-working-scroll]')].map((node) => ({
    key: node.dataset.workingScroll!,
    top: node.scrollTop,
    left: node.scrollLeft
  }))
}
/** 文本选区和滚动是位置，不写回正文；用户的新输入优先于尚未完成的恢复。 */
export function restoreWorkingDom(
  view: WorkspaceView,
  isCurrent: () => boolean,
  options: { focus?: boolean } = {}
): void {
  let frame = 0,
    remaining = 18,
    settle = 3,
    stopped = false,
    focused = false
  const stop = (): void => {
    stopped = true
    cancelAnimationFrame(frame)
    for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart'])
      document.removeEventListener(type, stop, true)
  }
  for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart'])
    document.addEventListener(type, stop, { capture: true, passive: true })
  const apply = (): void => {
    if (stopped || !isCurrent()) return stop()
    let ready = true
    for (const scroll of view.scrolls) {
      const node = document.querySelector<HTMLElement>(
        `[data-working-scroll=${JSON.stringify(scroll.key)}]`
      )
      if (!node) {
        ready = false
        continue
      }
      node.scrollTop = scroll.top
      node.scrollLeft = scroll.left
      if (Math.abs(node.scrollTop - scroll.top) > 2 && node.scrollHeight > node.clientHeight)
        ready = false
    }
    const inspector = document.getElementById('inspector-slot')
    if (inspector) inspector.scrollTop = view.inspectorScroll
    const editor = view.editor ? document.querySelector(view.editor.selector) : null
    if (
      view.editor &&
      editor instanceof HTMLElement &&
      editor.getClientRects().length &&
      (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) &&
      !(editor instanceof HTMLInputElement && editor.type === 'password')
    ) {
      if (!focused) {
        if (options.focus !== false) editor.focus({ preventScroll: true })
        if (view.editor.start !== null && view.editor.end !== null)
          try {
            editor.setSelectionRange(
              Math.min(view.editor.start, editor.value.length),
              Math.min(view.editor.end, editor.value.length),
              view.editor.direction
            )
          } catch {
            /* 数字输入没有文本选区。 */
          }
        focused = true
      }
      editor.scrollTop = view.editor.top
      editor.scrollLeft = view.editor.left
    } else if (view.editor) ready = false
    if (view.view?.settingsAnchor) {
      const target = document.querySelector<HTMLElement>(
          `[data-settings-section=${JSON.stringify(view.view.settingsAnchor)}]`
        ),
        main = document.querySelector<HTMLElement>('[data-working-scroll="shell-main"]')
      if (target && main)
        main.scrollTop +=
          target.getBoundingClientRect().top -
          main.getBoundingClientRect().top -
          Number(view.view.settingsOffset ?? 0)
    }
    if (--settle > 0 || (!ready && --remaining > 0)) frame = requestAnimationFrame(apply)
    else stop()
  }
  frame = requestAnimationFrame(apply)
}
