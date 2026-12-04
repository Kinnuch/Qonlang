import { describe, expect, it } from 'vitest'
import { horizontalWheelDelta, multiSelectWheelDelta } from '$lib/ui/ctrlHorizontalWheel'
const wheel = { ctrlKey: false, deltaX: 0, deltaY: 100, deltaMode: 0, defaultPrevented: false }
describe('明确Ctrl的横向滚动', () => {
  it('普通上下滚不转换，即使已经到顶或到底', () => {
    expect(horizontalWheelDelta(wheel, 500)).toBeNull()
  })
  it('明确Ctrl才按方向转横，不依赖Mac的Command', () => {
    expect(horizontalWheelDelta({ ...wheel, ctrlKey: true }, 500)).toBe(100)
    expect(horizontalWheelDelta({ ...wheel, ctrlKey: true, deltaY: -100 }, 500)).toBe(-100)
  })
  it('行/页滚动单位按目标区域换算', () => {
    expect(horizontalWheelDelta({ ...wheel, ctrlKey: true, deltaY: 2, deltaMode: 1 }, 500)).toBe(32)
    expect(horizontalWheelDelta({ ...wheel, ctrlKey: true, deltaY: 1, deltaMode: 2 }, 500)).toBe(
      500
    )
  })
  it('原生横向输入不双重累计，选择绝对值更大的方向', () => {
    expect(horizontalWheelDelta({ ...wheel, ctrlKey: true, deltaX: 40, deltaY: 20 }, 500)).toBe(40)
  })
  it('画布已消费或没有有效增量的事件不再处理', () => {
    expect(
      horizontalWheelDelta({ ...wheel, ctrlKey: true, defaultPrevented: true }, 500)
    ).toBeNull()
    expect(horizontalWheelDelta({ ...wheel, ctrlKey: true, deltaY: NaN }, 500)).toBeNull()
  })
  it('只有已多选列表才取得纵向滚动增量，页单位按列表高度计算', () => {
    const event = { ...wheel, ctrlKey: true, deltaMode: 2, deltaY: -1 }
    expect(multiSelectWheelDelta(event, 320, true)).toBe(-320)
    expect(multiSelectWheelDelta(event, 320, false)).toBeNull()
    expect(multiSelectWheelDelta({ ...event, ctrlKey: false }, 320, true)).toBeNull()
    expect(multiSelectWheelDelta({ ...event, defaultPrevented: true }, 320, true)).toBeNull()
  })
})
