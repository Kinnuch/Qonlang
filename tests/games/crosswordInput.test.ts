import { describe, expect, it, vi } from 'vitest'
import { bindCrosswordInput } from '$lib/games/crosswordInput'
import { crosswordHtml } from '$lib/games/crosswordExport'

function fixture() {
  const ownerDocument = { activeElement: null as EventTarget | null }
  function node(r: number, c: number, dir?: string) {
    return Object.assign(new EventTarget(), {
      dataset: { r: String(r), c: String(c), dir, size: '3' },
      value: '',
      classList: { remove: vi.fn() },
      current: false,
      focus() {
        ownerDocument.activeElement = this
        this.dispatchEvent(new Event('focus'))
      },
      setAttribute(_: string, value: string) {
        this.current = value === 'true'
      },
      toggleAttribute(_: string, value: boolean) {
        this.current = value
      },
      removeAttribute() {
        this.current = false
      },
      select: vi.fn(),
      setSelectionRange: vi.fn()
    })
  }
  const cells = [node(0, 1), node(1, 0), node(1, 1), node(1, 2), node(2, 1)]
  const [top, left, center, right, bottom] = cells
  const across = node(1, 0, 'across'),
    down = node(0, 1, 'down')
  const board = {
    ownerDocument,
    querySelector: () => top,
    querySelectorAll: (sel: string) => (sel.startsWith('button') ? [across, down] : cells)
  }
  const change = vi.fn()
  const end = bindCrosswordInput(
    board as unknown as HTMLElement,
    [
      [null, 'a', null],
      ['tsh', '𐐀', 'a\u0301'],
      [null, 'b', null]
    ],
    change
  )
  const key = (cell: EventTarget, key: string, ctrlKey = false) =>
    cell.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey }))
  function type(text: string) {
    const input = ownerDocument.activeElement as typeof top
    input.value = text
    input.dispatchEvent(new Event('input'))
  }
  return { ownerDocument, across, down, top, left, center, right, bottom, type, key, change, end }
}

describe('填字键盘输入', () => {
  it('选择线索后按合字格宽前进，处理补充平面字符和分解形式', () => {
    const { ownerDocument, across, left, center, right, type, change, end } = fixture()
    across.dispatchEvent(new Event('click'))
    expect(ownerDocument.activeElement).toBe(left)
    type('ts')
    expect(ownerDocument.activeElement).toBe(left)
    type('tsh')
    expect(ownerDocument.activeElement).toBe(center)
    type('𐐀')
    expect(ownerDocument.activeElement).toBe(right)
    type('á')
    expect(change).toHaveBeenLastCalledWith(1, 2, 'a\u0301')
    end()
    expect(right.current).toBe(false)
    expect(across.current).toBe(false)
  })
  it('交叉格切换方向，退格回删，保留组合键行为', () => {
    const { ownerDocument, down, top, center, bottom, right, key, type, end } = fixture()
    type('a')
    expect(ownerDocument.activeElement).toBe(center)
    key(center, 'Backspace')
    expect(ownerDocument.activeElement).toBe(top)
    expect(top.value).toBe('')
    key(top, 'ArrowDown')
    expect(ownerDocument.activeElement).toBe(center)
    expect(key(center, 'ArrowRight', true)).toBe(true)
    expect(down.current).toBe(true)
    key(center, ' ')
    type('x')
    expect(ownerDocument.activeElement).toBe(right)
    expect(bottom.current).toBe(false)
    end()
  })
  it('输入法预编辑时不改题、不跳格，提交多字只填当前词', () => {
    const { ownerDocument, top, center, bottom, right, type, change, end } = fixture()
    top.dispatchEvent(new Event('compositionstart'))
    type('abc')
    expect(ownerDocument.activeElement).toBe(top)
    expect(change).not.toHaveBeenCalled()
    top.value = 'a𐐀bextra'
    top.dispatchEvent(new Event('compositionend'))
    expect(change).toHaveBeenCalledTimes(3)
    expect(ownerDocument.activeElement).toBe(bottom)
    expect(center.value).toBe('𐐀')
    expect(right.value).toBe('')
    end()
    type('no')
    expect(change).toHaveBeenCalledTimes(3)
  })
  it('生成的离线填字保留输入逻辑，题目和键盘提示不能截断脚本', () => {
    const value = '</script><p>escape</p>'
    const html = crosswordHtml(
      { grid: [[value]], cols: 1, rows: 1, placed: [] },
      { title: 'test', language: 'test', project: '', labels: { keyboard: value } }
    )
    expect(html).not.toContain(value)
    expect(html).not.toContain('maxlength="2"')
    expect(html).toContain('compositionend')
    expect(html.match(/<\/script>/g)).toHaveLength(1)
  })
})
