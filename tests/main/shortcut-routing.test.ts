import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { installShortcutRouting, resetMenuShortcutState } from '../../src/main/shortcut-routing'
import type { ShortcutOverrides } from '../../src/shared/shortcuts'
function harness(
  config: ShortcutOverrides = {},
  recording = false,
  mac = false,
  editing = { editable: false, selectedText: false }
) {
  let handle: (
    event: { preventDefault: () => void },
    input: Record<string, unknown>
  ) => void = () => {}
  const contents = {
    on: vi.fn((_name: string, callback: typeof handle) => {
      handle = callback
    }),
    send: vi.fn(),
    setIgnoreMenuShortcuts: vi.fn()
  }
  installShortcutRouting(
    contents as unknown as WebContents,
    () => config,
    () => recording,
    false,
    () => editing,
    mac
  )
  return {
    contents,
    capture: (active: boolean) => {
      recording = active
      resetMenuShortcutState(contents as unknown as WebContents)
    },
    focus: (state: { editable: boolean; selectedText: boolean }) => {
      Object.assign(editing, state)
      resetMenuShortcutState(contents as unknown as WebContents)
    },
    input: (extra: Record<string, unknown>) => {
      const event = { preventDefault: vi.fn() }
      handle(event, {
        type: 'keyDown',
        key: 's',
        code: 'KeyS',
        control: true,
        meta: false,
        alt: false,
        shift: false,
        isComposing: false,
        ...extra
      })
      return event
    }
  }
}
describe('原生菜单只显示应用键，renderer唯一分派', () => {
  it('Mac已绑定的项目历史功能键在非编辑焦点只传一次，松键不再执行', () => {
    const bindings: ShortcutOverrides = { undo: ['F6'], redo: ['Shift+F7'] }
    const h = harness(bindings, false, true)
    const f6 = { key: 'F6', code: 'F6', control: false }
    expect(h.input(f6).preventDefault).toHaveBeenCalledOnce()
    expect(h.contents.send).toHaveBeenCalledWith('app:historyFunctionKey', {
      action: 'undo',
      event: expect.objectContaining({ key: 'F6' })
    })
    h.input({ ...f6, type: 'keyUp' })
    expect(h.contents.send).toHaveBeenCalledTimes(1)
    h.input({ key: 'F7', code: 'F7', shift: true, control: false })
    expect(h.contents.send).toHaveBeenLastCalledWith('app:historyFunctionKey', {
      action: 'redo',
      event: expect.objectContaining({ key: 'F7', shiftKey: true })
    })
    h.focus({ editable: true, selectedText: false })
    h.input(f6)
    h.focus({ editable: false, selectedText: false })
    h.capture(true)
    h.input(f6)
    h.capture(false)
    h.input({ ...f6, isComposing: true })
    bindings.undo = []
    h.input(f6)
    expect(h.contents.send).toHaveBeenCalledTimes(2)
    const win = harness({ undo: ['F6'] })
    expect(win.input(f6).preventDefault).not.toHaveBeenCalled()
    expect(win.contents.send).not.toHaveBeenCalled()
  })
  it('当前新键和原默认键都屏蔽菜单，避免重绑后原生旧键残留', () => {
    const h = harness({ save: ['Ctrl+Alt+S'] })
    expect(h.input({ alt: true }).preventDefault).not.toHaveBeenCalled()
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.input({})
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.input({ key: 'q', code: 'KeyQ' })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
  })
  it('录键时不执行系统菜单组合，组合输入也不漏到菜单', () => {
    const h = harness({}, true)
    h.input({ key: 'q', code: 'KeyQ' })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    const ime = harness()
    ime.input({ isComposing: true, key: 'Process' })
    expect(ime.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
  })
  it('生产环境不让工具包吞已配置刷新，未注册的浏览器重载仍受保护', () => {
    const h = harness()
    expect(h.input({ key: 'F5', code: 'F5', control: false }).preventDefault).not.toHaveBeenCalled()
    expect(h.input({ key: 'r', code: 'KeyR' }).preventDefault).toHaveBeenCalledTimes(1)
    const changed = harness({ refresh: ['Ctrl+R'] })
    expect(changed.input({ key: 'r', code: 'KeyR' }).preventDefault).not.toHaveBeenCalled()
  })
  it('Mac文本编辑原生角色得到标准Cmd键，非文本仍只交给renderer', () => {
    for (const key of ['c', 'x', 'v', 'a', 'z', 'y']) {
      const text = harness({}, false, true, { editable: true, selectedText: false })
      expect(
        text.input({ key, code: 'Key' + key.toUpperCase(), meta: true, control: false })
          .preventDefault
      ).not.toHaveBeenCalled()
      expect(text.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
      const records = harness({}, false, true)
      records.input({ key, code: 'Key' + key.toUpperCase(), meta: true, control: false })
      expect(records.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    }
  })
  it('Mac正文选区只恢复CmdC，项目撤销及录键/IME仍不会泄露', () => {
    const selection = harness({}, false, true, { editable: false, selectedText: true })
    selection.input({ key: 'c', code: 'KeyC', meta: true, control: false })
    expect(selection.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    selection.input({ key: 'z', code: 'KeyZ', meta: true, control: false })
    expect(selection.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    const recording = harness({}, true, true, { editable: true, selectedText: false })
    recording.input({ key: 'c', code: 'KeyC', meta: true, control: false })
    expect(recording.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    const ime = harness({}, false, true, { editable: true, selectedText: false })
    ime.input({ key: 'c', code: 'KeyC', meta: true, control: false, isComposing: true })
    expect(ime.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
  })
  it('Mac改绑/清空项目undo不改变文本原生CmdZ，也不恢复旧项目键', () => {
    for (const config of [{ undo: ['F6'] }, { undo: [] }] as ShortcutOverrides[]) {
      const text = harness(config, false, true, { editable: true, selectedText: false })
      text.input({ key: 'z', code: 'KeyZ', meta: true, control: false })
      expect(text.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
      const records = harness(config, false, true)
      records.input({ key: 'z', code: 'KeyZ', meta: true, control: false })
      expect(records.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    }
    const windows = harness({}, false, false, { editable: true, selectedText: false })
    windows.input({ key: 'c', code: 'KeyC' })
    expect(windows.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
  })
  it('Mac录制F6完成后立即复位，不必等待下一次before-input', () => {
    const h = harness({ undo: ['F6'] }, false, true, { editable: true, selectedText: false })
    h.capture(true)
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.input({ key: 'F6', code: 'F6', control: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    const calls = h.contents.setIgnoreMenuShortcuts.mock.calls.length
    h.capture(false)
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenCalledTimes(calls + 1)
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    h.input({ key: 'a', code: 'KeyA', meta: true, control: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
  })
  it('Mac焦点进入/离开和正文选区变化清除旧键屏蔽，下一keydown仍重新按范围分派', () => {
    const h = harness({}, false, true)
    const managed = () => h.input({ key: 'z', code: 'KeyZ', meta: true, control: false })
    managed()
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.focus({ editable: true, selectedText: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    managed()
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    h.focus({ editable: false, selectedText: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    managed()
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.focus({ editable: false, selectedText: true })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    h.input({ key: 'c', code: 'KeyC', meta: true, control: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    managed()
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
  })
  it('Mac松键清掉单键决定，录键和IME期间的场景同步仍保持屏蔽', () => {
    const h = harness({}, false, true)
    h.input({ key: 'z', code: 'KeyZ', meta: true, control: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.input({ type: 'keyUp', key: 'z', code: 'KeyZ', meta: true, control: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
    h.capture(true)
    h.focus({ editable: true, selectedText: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.input({ key: 'Process', code: 'KeyA', isComposing: true })
    h.capture(false)
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.focus({ editable: true, selectedText: true })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    h.input({ type: 'keyUp', key: 'Process', code: 'KeyA', isComposing: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false)
  })
  it('Windows/Linux不增加场景复位，也保留原keyup策略', () => {
    const h = harness({}, false, false)
    h.input({ key: 'z', code: 'KeyZ' })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
    const calls = h.contents.setIgnoreMenuShortcuts.mock.calls.length
    h.capture(true)
    h.capture(false)
    h.focus({ editable: true, selectedText: false })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenCalledTimes(calls)
    h.input({ type: 'keyUp', key: 'z', code: 'KeyZ' })
    expect(h.contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true)
  })
})
