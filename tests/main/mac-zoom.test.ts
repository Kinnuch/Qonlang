import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { installMacZoomOut } from '../../src/main/mac-zoom'
import type { ShortcutOverrides } from '../../src/shared/shortcuts'
import { nextZoomLevel } from '../../src/shared/view-zoom'

describe('Mac 减号缩放', () => {
  function fixture(config: ShortcutOverrides = {}, recording = false) {
    const contents = { zoomLevel: 1, on: vi.fn() }
    installMacZoomOut(
      contents as unknown as WebContents,
      () => !recording,
      () => config
    )
    expect(contents.on.mock.calls[0][0]).toBe('before-input-event')
    const send = (input: object) => {
      const event = { preventDefault: vi.fn() }
      contents.on.mock.calls[0][1](event, {
        type: 'keyDown',
        key: '-',
        code: 'Minus',
        meta: true,
        ...input
      })
      return event.preventDefault.mock.calls.length
    }
    return { contents, send }
  }
  it('处理主键盘、字符减号和数字小键盘，每次只缩一级', () => {
    const { contents, send } = fixture()
    for (const input of [{}, { key: '−' }, { code: 'NumpadSubtract' }, { key: 'Unidentified' }])
      expect(send(input)).toBe(1)
    expect(contents.zoomLevel).toBe(-1)
  })
  it('保留普通输入、其他修饰键、抬键和输入法操作', () => {
    const { contents, send } = fixture()
    for (const input of [
      { meta: false },
      { key: '_', shift: true },
      { alt: true },
      { control: true },
      { type: 'keyUp' },
      { isComposing: true },
      { key: 'ß' },
      { key: '+' }
    ])
      expect(send(input)).toBe(0)
    expect(contents.zoomLevel).toBe(1)
  })
  it('改绑、清除或录制新快捷键时，旧 Command 减号和小键盘减号不会继续缩放', () => {
    for (const config of [{ zoomOut: ['F9'] }, { zoomOut: [] }]) {
      const { contents, send } = fixture(config)
      expect(send({})).toBe(0)
      expect(send({ code: 'NumpadSubtract' })).toBe(0)
      expect(contents.zoomLevel).toBe(1)
    }
    expect(fixture({}, true).send({})).toBe(0)
  })
  it('增加和减小各半级，可以还原，并保持在可读范围内', () => {
    expect(nextZoomLevel(nextZoomLevel(0, 'zoomIn'), 'zoomOut')).toBe(0)
    expect(nextZoomLevel(-4, 'zoomOut')).toBe(-4)
    expect(nextZoomLevel(6, 'zoomIn')).toBe(6)
    expect(nextZoomLevel(3, 'zoomReset')).toBe(0)
  })
})
