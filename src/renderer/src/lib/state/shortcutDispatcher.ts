import { SHORTCUT_ACTIONS } from '../../../../shared/shortcuts'
import { ui } from './ui.svelte'
import { projectState } from './project.svelte'
import {
  isEditableTarget,
  matchesShortcut,
  nativeTextShortcut,
  shortcutCapture
} from './shortcuts.svelte'
import { menuActionAvailable, runMenuAction } from './menuActions'

export function dispatchShortcut(event: KeyboardEvent): void {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    shortcutCapture.active ||
    (event.target instanceof Element && event.target.closest('[data-shortcut-recorder]'))
  )
    return
  const editable = isEditableTarget(event.target)
  const preserveInput =
    editable &&
    (nativeTextShortcut(event) || (!event.ctrlKey && !event.metaKey && !/^F\d+$/.test(event.key)))
  // 缩放作用于整个窗口，打开对话框时也需要；编辑文本和录制快捷键仍优先。
  if (!preserveInput) {
    for (const zoom of ['zoomIn', 'zoomOut', 'zoomReset'] as const) {
      if ((zoom !== 'zoomReset' || !event.repeat) && matchesShortcut(zoom, event)) {
        event.preventDefault()
        runMenuAction(zoom)
        return
      }
    }
  }
  if (ui.paletteOpen) {
    if (!event.repeat && matchesShortcut('palette', event)) {
      event.preventDefault()
      ui.paletteOpen = false
    }
    return
  }
  if (
    document.querySelector('dialog[open],[aria-modal="true"],[role="menu"],[role="listbox"]') ||
    ui.confirmReq ||
    ui.promptReq ||
    ui.chooseReq ||
    ui.syntaxOpen
  )
    return
  if (ui.supportOpen) {
    if (matchesShortcut('back', event) || matchesShortcut('closeProject', event)) {
      event.preventDefault()
      ui.supportOpen = false
    } else if (matchesShortcut('refresh', event)) event.preventDefault()
    return
  }
  for (const action of SHORTCUT_ACTIONS) {
    if (action.scope !== 'global' && action.scope !== 'project') continue
    if (event.repeat && !['undo', 'redo', 'zoomIn', 'zoomOut'].includes(action.id)) continue
    if (action.scope === 'project' && !projectState.project) continue
    if (preserveInput || (editable && !action.editable)) continue
    if (!matchesShortcut(action.id, event) || !menuActionAvailable(action.id)) continue
    event.preventDefault()
    runMenuAction(action.id)
    return
  }
}
