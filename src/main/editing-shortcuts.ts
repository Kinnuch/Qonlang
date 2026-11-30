import type { WebContents } from 'electron'
import {
  eventShortcut,
  nativeAccelerator,
  resolvedShortcut,
  shortcutBindings,
  type ShortcutAction,
  type ShortcutKeyEvent,
  type ShortcutOverrides
} from '../shared/shortcuts'

export interface TextEditingState {
  editable: boolean
  selectedText: boolean
}
const editingContexts = new WeakMap<WebContents, TextEditingState>()
const nativeEditingKeys = new Set([
  'Meta+A',
  'Meta+C',
  'Meta+X',
  'Meta+V',
  'Meta+Z',
  'Meta+Shift+Z',
  'Meta+Y'
])

/** 只接收焦点/选区是否存在，不收文本。每个窗口独立缓存，重建窗口不会继承旧焦点。 */
export function setTextEditing(contents: WebContents, value: unknown): boolean {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.hasOwn(value, 'editable') ||
    !Object.hasOwn(value, 'selectedText')
  )
    return false
  const state = value as Record<string, unknown>
  if (
    typeof state.editable !== 'boolean' ||
    typeof state.selectedText !== 'boolean' ||
    Object.keys(state).some((key) => key !== 'editable' && key !== 'selectedText')
  )
    return false
  editingContexts.set(contents, { editable: state.editable, selectedText: state.selectedText })
  return true
}
export function textEditing(contents: WebContents): TextEditingState {
  return editingContexts.get(contents) ?? { editable: false, selectedText: false }
}
/** Cmd编辑需要Cocoa菜单角色；记录/字形/工程命令仍交给renderer，普通正文选区仅放行复制。 */
export function nativeEditingShortcut(event: ShortcutKeyEvent, context: TextEditingState): boolean {
  const chord = eventShortcut(event)
  return (
    !!chord &&
    (context.editable ? nativeEditingKeys.has(chord) : context.selectedText && chord === 'Meta+C')
  )
}
/** registerAccelerator:false仅对Win/Linux生效。Mac原生编辑键不能再注册成第二个应用菜单动作。 */
export function applicationMenuAccelerator(
  id: ShortcutAction,
  overrides: ShortcutOverrides = {},
  mac = process.platform === 'darwin'
): string | undefined {
  const binding = shortcutBindings(id, overrides)[0]
  if (mac && binding && nativeEditingKeys.has(resolvedShortcut(binding, true))) return undefined
  return nativeAccelerator(id, overrides)
}
