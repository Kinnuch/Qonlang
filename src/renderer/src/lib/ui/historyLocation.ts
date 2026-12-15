import type { NavEntry } from '$lib/state/ui.svelte'

export interface HistoryLocation extends NavEntry {
  windowId?: number
  languageId: string | null
  inspectorOpen: boolean
  inspectorScroll: number
  field?: { selector: string; group: string | null; inspector?: boolean }
}
export const historyLocationKey = (location: HistoryLocation | null): string =>
  location
    ? JSON.stringify([location.section, location.languageId, location.windowId ?? 0, location.view])
    : ''

/** 离开页面后不能把尚未提交的旧改动记到新页面；同一事件里的新增/删除可更新对象选择。 */
export function refineHistoryLocation(
  previous: HistoryLocation | null,
  current: HistoryLocation | null
): HistoryLocation | null {
  if (
    !previous ||
    !current ||
    previous.section !== current.section ||
    previous.languageId !== current.languageId ||
    previous.windowId !== current.windowId
  )
    return previous
  const sameObject =
    previous.view?.kind === current.view?.kind &&
    previous.view?.id === current.view?.id &&
    previous.view?.glyph === current.view?.glyph
  return { ...current, field: current.field ?? (sameObject ? previous.field : undefined) }
}

const attr = (key: string, value: string): string => `[${key}=${JSON.stringify(value)}]`

/** 只看当前视图的轻量位置和活动 DOM，不读写或遍历项目数据。 */
export function captureHistoryLocation(
  entry: NavEntry,
  languageId: string | null,
  inspectorOpen: boolean
): HistoryLocation {
  const location: HistoryLocation = {
    ...entry,
    view: entry.view ? { ...entry.view } : null,
    languageId,
    inspectorOpen,
    inspectorScroll: 0
  }
  if (typeof document === 'undefined') return location
  const list = document.querySelector<HTMLElement>(attr('data-nav-scroll', entry.section))
  if (list) location.scroll = list.scrollTop
  const inspector = document.getElementById('inspector-slot')
  location.inspectorScroll = inspector?.scrollTop ?? 0
  const element = document.activeElement
  if (!(element instanceof HTMLElement) || !element.closest('#inspector-slot,.page'))
    return location
  const row = element.closest<HTMLElement>('tr[data-id],.item[data-id]')
  if (row?.dataset.id && location.view?.kind) location.view.id = row.dataset.id
  const sense = element.closest<HTMLElement>('[data-sense-id]')
  const groupElement = sense ?? row
  const group = sense
    ? attr('data-sense-id', sense.dataset.senseId!)
    : row
      ? row.tagName.toLowerCase() + attr('data-id', row.dataset.id!)
      : null
  if (element.id) location.field = { selector: attr('id', element.id), group }
  else {
    const scope = groupElement ?? element.closest<HTMLElement>('#inspector-slot,.page')!
    const prefix = group ?? (scope.id ? attr('id', scope.id) : '.page')
    const path: string[] = []
    let child: HTMLElement | null = element
    while (child && child !== scope && path.length < 12) {
      let index = 1
      for (
        let previous = child.previousElementSibling;
        previous;
        previous = previous.previousElementSibling
      )
        if (previous.tagName === child.tagName) index++
      path.unshift(
        child.dataset.localizedLanguage
          ? attr('data-localized-language', child.dataset.localizedLanguage)
          : `${child.tagName.toLowerCase()}:nth-of-type(${index})`
      )
      child = child.parentElement
    }
    if (child === scope) location.field = { selector: [prefix, ...path].join(' > '), group }
  }
  if (location.field && inspector?.contains(element)) location.field.inspector = true
  return location
}

let highlight: HTMLElement | null = null
let highlightTimer: ReturnType<typeof setTimeout> | undefined
/** 页面/portal 可能下一帧才挂载；新跳转或用户输入会取消旧定位，不抢文本焦点。 */
export function restoreHistoryField(location: HistoryLocation, isCurrent: () => boolean): void {
  if (typeof document === 'undefined') return
  let cancelled = false,
    frame = 0,
    attempts = 20
  const stop = (): void => {
    cancelled = true
    cancelAnimationFrame(frame)
    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
      document.removeEventListener(type, stop, true)
  }
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
    document.addEventListener(type, stop, { capture: true, passive: true })
  const apply = (): void => {
    if (cancelled || !isCurrent()) return stop()
    const row = location.view?.id
      ? document.querySelector<HTMLElement>(attr('data-id', location.view.id))
      : null
    const field = location.field
      ? document.querySelector<HTMLElement>(location.field.selector)
      : null
    const group = location.field?.group
      ? document.querySelector<HTMLElement>(location.field.group)
      : null
    const inspector = document.getElementById('inspector-slot')
    if ((!field || !field.getClientRects().length) && --attempts > 0) {
      frame = requestAnimationFrame(apply)
      return
    }
    if (inspector) inspector.scrollTop = location.inspectorScroll
    const target = field?.getClientRects().length ? field : (group ?? row ?? inspector)
    if (target) {
      if (highlight) highlight.removeAttribute('data-history-highlight')
      clearTimeout(highlightTimer)
      highlight = target
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      target.setAttribute('data-history-highlight', 'true')
      highlightTimer = setTimeout(() => {
        target.removeAttribute('data-history-highlight')
        if (highlight === target) highlight = null
      }, 1600)
    }
    stop()
  }
  frame = requestAnimationFrame(apply)
}
