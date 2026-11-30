import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { installShortcutRouting } from '../../src/main/shortcut-routing'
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
})
