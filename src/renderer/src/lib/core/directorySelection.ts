import type { ProjectClipboardRef } from './projectFolders'

// 不同大类可以合法地使用同一 ID。选择按当前可见顺序计算，包括尚未滚动到的记录。
export function directoryKey(ref: ProjectClipboardRef): string {
  return ref.kind + ':' + ref.id
}

export interface DirectorySelection {
  keys: Set<string>
  anchor: string | null
}
export interface SelectionModifiers {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export function selectDirectoryItem(
  order: readonly string[],
  previous: DirectorySelection,
  key: string,
  event: SelectionModifiers
): DirectorySelection {
  const at = order.indexOf(key)
  if (at < 0) return previous
  const additive = event.ctrlKey || event.metaKey
  const from = previous.anchor ? order.indexOf(previous.anchor) : -1
  if (event.shiftKey && from >= 0) {
    const keys = additive ? new Set(previous.keys) : new Set<string>()
    for (let i = Math.min(from, at); i <= Math.max(from, at); i++) keys.add(order[i])
    return { keys, anchor: previous.anchor }
  }
  const keys = additive ? new Set(previous.keys) : new Set<string>()
  if (keys.has(key)) keys.delete(key)
  else keys.add(key)
  return { keys, anchor: key }
}

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}
export function marqueeHits(box: Bounds, row: Bounds): boolean {
  return (
    row.left < box.right && row.right > box.left && row.top < box.bottom && row.bottom > box.top
  )
}

// 每次移动都从按下鼠标时的选择计算，跨过同一项再退回来不会把它多切换一次。
export function marqueeSelection(
  previous: DirectorySelection,
  hits: readonly string[],
  event: SelectionModifiers
): DirectorySelection {
  const toggle = event.ctrlKey || event.metaKey
  const keys = event.shiftKey || toggle ? new Set(previous.keys) : new Set<string>()
  for (const key of hits) {
    if (toggle && previous.keys.has(key)) keys.delete(key)
    else keys.add(key)
  }
  return { keys, anchor: hits.at(-1) ?? (toggle || event.shiftKey ? previous.anchor : null) }
}
