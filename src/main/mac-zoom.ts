import type { WebContents } from 'electron'

/** 部分 Mac 键盘的减号未命中原生菜单快捷键；在输入分派前处理一次。 */
export function installMacZoomOut(contents: WebContents): void {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.meta || input.control || input.alt || input.isComposing)
      return
    const minus =
      input.key === '-' ||
      input.key === '−' ||
      input.code === 'NumpadSubtract' ||
      (input.code === 'Minus' && !input.shift && (!input.key || input.key === 'Unidentified'))
    if (!minus) return
    event.preventDefault()
    contents.zoomLevel -= 0.5
  })
}
