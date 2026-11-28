import type { WebContents } from 'electron'
import { nextZoomLevel } from '../shared/view-zoom'
import { matchesBinding, type ShortcutOverrides } from '../shared/shortcuts'

/** 部分 Mac 键盘的减号未命中原生菜单快捷键；在输入分派前处理一次。 */
export function installMacZoomOut(
  contents: WebContents,
  enabled: () => boolean = () => true,
  bindings: () => ShortcutOverrides = () => ({})
): void {
  contents.on('before-input-event', (event, input) => {
    if (
      !enabled() ||
      input.type !== 'keyDown' ||
      !input.meta ||
      input.control ||
      input.alt ||
      input.isComposing
    )
      return
    const minus =
      input.key === '-' ||
      input.key === '−' ||
      input.code === 'NumpadSubtract' ||
      (input.code === 'Minus' && !input.shift && (!input.key || input.key === 'Unidentified'))
    if (
      !minus ||
      !matchesBinding(
        'zoomOut',
        {
          key: '-',
          code: 'Minus',
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: !!input.shift
        },
        bindings(),
        true
      )
    )
      return
    event.preventDefault()
    contents.zoomLevel = nextZoomLevel(contents.zoomLevel, 'zoomOut')
  })
}
