import type { WebContents } from 'electron'
import { SHORTCUT_ACTIONS, matchesBinding, type ShortcutOverrides } from '../shared/shortcuts'

/** 应用键交给renderer按焦点/范围分派；其它系统菜单角色仍走原生。 */
export function installShortcutRouting(
  contents: WebContents,
  config: () => ShortcutOverrides,
  recording: () => boolean,
  development: boolean
): void {
  contents.on('before-input-event', (event, input) => {
    const key = {
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      metaKey: input.meta,
      altKey: input.alt,
      shiftKey: input.shift,
      isComposing: input.isComposing
    }
    const managed = SHORTCUT_ACTIONS.some(
      (action) =>
        matchesBinding(action.id, key, config(), process.platform === 'darwin') ||
        matchesBinding(action.id, key, {}, process.platform === 'darwin')
    )
    contents.setIgnoreMenuShortcuts(recording() || managed || input.isComposing)
    if (
      !development &&
      !recording() &&
      !managed &&
      input.type === 'keyDown' &&
      (input.key === 'F5' ||
        input.key === 'F12' ||
        ((input.control || input.meta) && input.key?.toLowerCase() === 'r'))
    )
      event.preventDefault()
  })
}
