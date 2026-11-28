import { ui } from './ui.svelte'
import { t } from '$lib/i18n/index.svelte'
import { platform } from '$lib/platform'
import {
  SHORTCUT_ACTIONS,
  eventShortcut,
  formatShortcut,
  matchesBinding,
  normalizeShortcuts,
  resolvedShortcut,
  shortcutBindings as bindings,
  shortcutConflicts,
  nativeAccelerator,
  type ShortcutAction
} from '../../../../shared/shortcuts'

export const shortcutCapture = $state({ active: false })
export const shortcutMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export function shortcutBindings(id: ShortcutAction): readonly string[] {
  return bindings(id, normalizeShortcuts(ui.prefs.shortcuts, shortcutMac()))
}
export function matchesShortcut(id: ShortcutAction, event: KeyboardEvent): boolean {
  if (shortcutCapture.active || event.defaultPrevented) return false
  const config = normalizeShortcuts(ui.prefs.shortcuts, shortcutMac()),
    chord = eventShortcut(event)
  return (
    !!chord &&
    matchesBinding(id, event, config, shortcutMac()) &&
    !shortcutConflicts(id, chord, config, shortcutMac()).length
  )
}
export function defaultShortcut(id: ShortcutAction, event: KeyboardEvent): boolean {
  return matchesBinding(id, event, {}, shortcutMac())
}
export function shortcutLabel(id: ShortcutAction): string {
  return shortcutBindings(id)
    .map((key) => formatShortcut(key, shortcutMac()))
    .join(' / ')
}
export function shortcutAccelerator(id: ShortcutAction): string | undefined {
  return nativeAccelerator(id, normalizeShortcuts(ui.prefs.shortcuts, shortcutMac()))
}
export function shortcutAria(...ids: ShortcutAction[]): string {
  return ids
    .flatMap((id) => shortcutBindings(id))
    .map((key) =>
      resolvedShortcut(key, shortcutMac())
        .replace(/Ctrl\+/g, 'Control+')
        .replace(/(Up|Down|Left|Right)$/, 'Arrow$1')
    )
    .join(' ')
}
export function shortcutTitle(id: ShortcutAction, text: string): string {
  const label = shortcutLabel(id),
    base = text.replace(/\s*[（(](?:Ctrl|Cmd|⌘|F\d)[^）)]*[）)]/g, '')
  return base + (label ? ' (' + label + ')' : '')
}
export function actionLabel(id: ShortcutAction): string {
  return t(SHORTCUT_ACTIONS.find((action) => action.id === id)!.label)
}
export function setShortcutCapture(active: boolean): void {
  shortcutCapture.active = active
  void platform.setShortcutCapture(active).catch(() => {})
}
export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest(
      'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'
    )
  )
}
export function nativeTextShortcut(event: KeyboardEvent): boolean {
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
