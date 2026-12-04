import type { WebContents } from 'electron'
import {
  SHORTCUT_ACTIONS,
  eventShortcut,
  matchesBinding,
  shortcutConflicts,
  type NativeHistoryKey,
  type ShortcutOverrides
} from '../shared/shortcuts'
import { nativeEditingShortcut, textEditing, type TextEditingState } from './editing-shortcuts'

const routingStates = new WeakMap<
  WebContents,
  { mac: boolean; composing: boolean; recording: () => boolean }
>()

/** Cocoa可能在下一次before-input前先查菜单。场景切换要清除上一按键的瞬时屏蔽，
 * 录键/组合输入仍保持屏蔽；下一次keydown继续按当前焦点和自定义绑定重新判断。 */
export function resetMenuShortcutState(contents: WebContents): void {
  const state = routingStates.get(contents)
  if (state?.mac) contents.setIgnoreMenuShortcuts(state.recording() || state.composing)
}

/** 应用键交给renderer按焦点/范围分派；其它系统菜单角色仍走原生。 */
export function installShortcutRouting(
  contents: WebContents,
  config: () => ShortcutOverrides,
  recording: () => boolean,
  development: boolean,
  editing: () => TextEditingState = () => textEditing(contents),
  mac = process.platform === 'darwin'
): void {
  const state = { mac, composing: false, recording }
  routingStates.set(contents, state)
  contents.on('before-input-event', (event, input) => {
    state.composing = !!input.isComposing
    const key = {
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      metaKey: input.meta,
      altKey: input.alt,
      shiftKey: input.shift,
      isComposing: input.isComposing
    }
    const bindings = config()
    const managed = SHORTCUT_ACTIONS.some(
      (action) =>
        matchesBinding(action.id, key, bindings, mac) || matchesBinding(action.id, key, {}, mac)
    )
    const context = editing()
    const nativeEdit = mac && nativeEditingShortcut(key, context)
    const managedKey = managed && (!mac || input.type === 'keyDown')
    contents.setIgnoreMenuShortcuts(recording() || (managedKey && !nativeEdit) || input.isComposing)
    // macOS 的功能键可能在 Chromium 分发 DOM keydown 前就用于切换焦点。
    // 只接管用户绑定给项目历史的功能键，由原窗口按当前页面及弹窗状态执行一次。
    if (
      mac &&
      input.type === 'keyDown' &&
      !recording() &&
      !state.composing &&
      !context.editable &&
      /^F(?:[1-9]|1[0-9]|2[0-4])$/i.test(key.key)
    ) {
      const action = (['undo', 'redo'] as const).find((id) =>
        matchesBinding(id, key, bindings, mac)
      )
      const chord = eventShortcut(key)
      if (action && chord && !shortcutConflicts(action, chord, bindings, mac).length) {
        event.preventDefault()
        contents.send('app:historyFunctionKey', { action, event: key } satisfies NativeHistoryKey)
        return
      }
    }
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
