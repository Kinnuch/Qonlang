import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { installShortcutRouting } from '../../src/main/shortcut-routing'
import type { ShortcutOverrides } from '../../src/shared/shortcuts'
function harness(config: ShortcutOverrides = {}, recording = false) {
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
    false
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
})
