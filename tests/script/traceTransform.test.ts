import { describe, it, expect } from 'vitest'
import {
  defaultTracePose,
  dragTrace,
  fitTracingImage,
  traceField,
  tracePlacement
} from '$lib/script/traceTransform'

const base = fitTracingImage(800, 400, 600, 800, -200)
const initial = defaultTracePose()
describe('tracing-image placement in a glyph pad', () => {
  it('centres the original aspect ratio in the font body and exposes ordinary font-unit offsets', () => {
    expect(base).toEqual({ cx: 300, cy: -300, width: 600, height: 300 })
    const moved = dragTrace(base, initial, 'move', [0, 0], [40, -25], true)
    expect(moved).toEqual({ ...initial, x: 40, y: 25 })
    expect(tracePlacement(base, moved)).toMatchObject({ cx: 340, cy: -325 })
  })
  it('scales around the opposite corner and preserves dimensions independently if unlocked', () => {
    const start: [number, number] = [600, -150]
    const result = dragTrace(base, initial, 'se', start, [750, -150], false)
    expect(result).toMatchObject({ scaleX: 125, scaleY: 100, x: 75, y: 0 })
    const box = tracePlacement(base, result)
    expect([box.cx - box.width / 2, box.cy - box.height / 2]).toEqual([0, -450])
    const locked = dragTrace(base, initial, 'se', start, [750, -150], true)
    expect(locked.scaleX).toBe(locked.scaleY)
    expect(initial).toEqual(defaultTracePose())
  })
  it('uses rotated axes for corner drags and rotates around the image centre', () => {
    const turned = dragTrace(base, initial, 'rotate', [300, -500], [500, -300], true)
    expect(turned.rotation).toBe(90)
    const stretched = dragTrace(base, turned, 'ne', [450, 0], [450, 150], false)
    expect(stretched.scaleX).toBeCloseTo(125)
    expect(stretched.scaleY).toBeCloseTo(100)
    expect(stretched.x).toBeCloseTo(0)
    expect(stretched.y).toBeCloseTo(-75)
    expect(traceField(turned, 'rotation', 450, false).rotation).toBe(90)
  })
  it('keeps manual scale edits proportional to the current shape while locked', () => {
    const wide = traceField(initial, 'scaleX', 200, false)
    expect(traceField(wide, 'scaleY', 150, true)).toMatchObject({ scaleX: 300, scaleY: 150 })
    expect(traceField(wide, 'scaleY', NaN, true)).toBe(wide)
    expect(dragTrace(base, initial, 'se', [600, -150], [0, -600], false).scaleX).toBeGreaterThan(0)
  })
})
