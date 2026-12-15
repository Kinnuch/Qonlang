import { describe, expect, it } from 'vitest'
import {
  directoryKey,
  selectDirectoryItem,
  marqueeHits,
  marqueeSelection,
  type DirectorySelection
} from '$lib/core/directorySelection'

const initial: DirectorySelection = { keys: new Set(), anchor: null }
const order = ['folder:x', 'sentence:x', 'phrase:x', 'doc:x', 'doc:y']
const plain = { ctrlKey: false, metaKey: false, shiftKey: false }
const shift = { ...plain, shiftKey: true }
const ctrl = { ...plain, ctrlKey: true }
const cmd = { ...plain, metaKey: true }

describe('共享目录多选', () => {
  it('分开同一 ID 的不同类型，不选固定的 Default', () => {
    expect(
      ['folder', 'sentence', 'phrase', 'doc'].map((kind) =>
        directoryKey({ kind: kind as 'folder', id: 'x' })
      )
    ).toEqual(order.slice(0, 4))
    expect(selectDirectoryItem(order, initial, 'folder:', ctrl)).toBe(initial)
  })
  it('Ctrl 与 Command 都能添加和取消单项，保留最后点击的定位点', () => {
    let next = selectDirectoryItem(order, initial, order[0], ctrl)
    next = selectDirectoryItem(order, next, order[3], cmd)
    expect([...next.keys]).toEqual(['folder:x', 'doc:x'])
    next = selectDirectoryItem(order, next, 'folder:x', cmd)
    expect([...next.keys]).toEqual(['doc:x'])
    expect(next.anchor).toBe('folder:x')
  })
  it('Shift 反向连选按显示顺序，重复按 Shift 可以缩短范围', () => {
    const last = selectDirectoryItem(order, initial, order[4], ctrl)
    const range = selectDirectoryItem(order, last, order[1], shift)
    expect([...range.keys]).toEqual(order.slice(1))
    expect([...selectDirectoryItem(order, range, order[3], shift).keys]).toEqual(order.slice(3))
  })
  it('Ctrl+Shift 追加范围，定位点已不在筛选内则只选择新条目', () => {
    const first = selectDirectoryItem(order, initial, order[0], ctrl)
    const two = selectDirectoryItem(order, first, order[3], ctrl)
    expect([
      ...selectDirectoryItem(order, two, order[4], { ...ctrl, shiftKey: true }).keys
    ]).toEqual([order[0], order[3], order[4]])
    expect([...selectDirectoryItem(order.slice(0, 2), two, order[1], shift).keys]).toEqual([
      order[1]
    ])
  })
  it('框选按相交区域判定，边缘相接不误选', () => {
    const card = { left: 12, right: 88, top: 16, bottom: 76 }
    expect(marqueeHits({ left: 88, right: 120, top: 2, bottom: 42 }, card)).toBe(false)
    expect(marqueeHits({ left: 87, right: 120, top: 2, bottom: 42 }, card)).toBe(true)
    expect(marqueeHits({ left: 16, right: 77, top: 18, bottom: 22 }, card)).toBe(true)
  })
  it('Ctrl 框选切换、Shift 框选追加、空白框选清除，均以按下时的选区为基准', () => {
    const prev = { keys: new Set(order.slice(0, 2)), anchor: order[0] }
    expect([...marqueeSelection(prev, order.slice(1, 3), ctrl).keys]).toEqual([order[0], order[2]])
    expect([...marqueeSelection(prev, order.slice(1, 3), shift).keys]).toEqual(order.slice(0, 3))
    expect([...marqueeSelection(prev, [], plain).keys]).toEqual([])
    expect([...prev.keys]).toEqual(order.slice(0, 2))
  })
  it('长列表的跨屏多选不受首批渲染 80 项影响', () => {
    const all = Array.from({ length: 200 }, (_, i) => 'doc:' + i)
    const first = selectDirectoryItem(all, initial, all[12], shift)
    expect(selectDirectoryItem(all, first, all[162], shift).keys.size).toBe(151)
  })
})
