import { normalizeShortcut, reservedShortcut } from './shortcuts'

export interface ContextMenuItem {
  id: string
  label: string
  enabled?: boolean
  shortcut?: string
  type?: 'separator' | 'checkbox'
  checked?: boolean
}
export interface ContextMenuRequest {
  id: string
  x: number
  y: number
  items: ContextMenuItem[]
}
/** 与可配置按键共用语法；仅接收生成器输出的原生格式，保留菜单内 Enter。 */
function validShortcut(value: unknown): boolean {
  if (value === 'Enter') return true
  const chord = normalizeShortcut(value)
  return (
    !!chord &&
    !reservedShortcut(chord, false) &&
    !reservedShortcut(chord, true) &&
    value === chord.replace(/^Mod\+/, 'CmdOrCtrl+').replace(/Meta\+/g, 'Command+')
  )
}
/** 渲染层只提交菜单文字和返回标识，不提交可执行代码、原生role或外部路径。 */
export function validContextMenu(value: unknown): value is ContextMenuRequest {
  if (!value || typeof value !== 'object') return false
  const r = value as ContextMenuRequest
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    r.id.length <= 100 &&
    Number.isFinite(r.x) &&
    Number.isFinite(r.y) &&
    Array.isArray(r.items) &&
    r.items.length <= 80 &&
    r.items.every(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        item.id.length <= 100 &&
        typeof item.label === 'string' &&
        item.label.length <= 240 &&
        (item.enabled === undefined || typeof item.enabled === 'boolean') &&
        (item.type === undefined || item.type === 'separator' || item.type === 'checkbox') &&
        (item.shortcut === undefined || validShortcut(item.shortcut)) &&
        (item.checked === undefined || typeof item.checked === 'boolean')
    )
  )
}
