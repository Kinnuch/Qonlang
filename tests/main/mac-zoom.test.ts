import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { installMacZoomOut } from '../../src/main/mac-zoom'

describe('Mac 减号缩放', () => {
  function fixture() {
    const contents = { zoomLevel: 1, on: vi.fn() }
    installMacZoomOut(contents as unknown as WebContents)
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
})
