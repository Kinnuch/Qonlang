import { describe, expect, it } from 'vitest'
import { fontInkContours } from '$lib/script/glyphInk'
import {
  flattenContour,
  pointInPolygon,
  rectContour,
  reverseContour,
  signedArea
} from '$lib/script/glyphGeometry'
import type { GlyphDrawing } from '$lib/core/model'

function covered(drawing: GlyphDrawing, point: [number, number]): boolean {
  const winding = fontInkContours(drawing).reduce((sum, c) => {
    const poly = flattenContour(c)
    return sum + (pointInPolygon(point, poly) ? Math.sign(signedArea(poly)) : 0)
  }, 0)
  return winding !== 0
}
describe('手绘字体墨迹轮廓', () => {
  it('两个同向矩形叠成的十字在字体中只有一层实心墨迹，编辑轮廓各自保留', () => {
    const contours = [rectContour(220, 260, 780, 440), rectContour(410, 50, 590, 650)]
    for (const pair of [contours, contours.map(reverseContour)]) {
      const drawing = { advance: 1000, strokes: [], contours: pair }
      const original = structuredClone(drawing)
      const ink = fontInkContours(drawing)
      expect(ink).toHaveLength(1)
      expect(covered(drawing, [500, 350])).toBe(true)
      expect(covered(drawing, [280, 350])).toBe(true)
      expect(covered(drawing, [300, 120])).toBe(false)
      expect(drawing).toEqual(original)
    }
  })
  it('合并同向交叠时保留旁边的反向内孔，形状以外的笔画也可并存', () => {
    const drawing: GlyphDrawing = {
      advance: 1000,
      strokes: [
        {
          points: [
            [920, 100],
            [920, 400]
          ],
          width: 20
        }
      ],
      contours: [
        rectContour(0, 0, 560, 640),
        reverseContour(rectContour(50, 50, 200, 200)),
        rectContour(380, 230, 750, 430)
      ]
    }
    expect(covered(drawing, [120, 120])).toBe(false)
    expect(covered(drawing, [500, 350])).toBe(true)
    expect(covered(drawing, [920, 220])).toBe(true)
  })
  it('合并相邻圆头与交叉笔画，字体中不再逐个栅格化重叠圆', () => {
    const drawing: GlyphDrawing = {
      advance: 1000,
      strokes: [
        {
          width: 80,
          points: [
            [120, 100],
            [500, 730],
            [840, 100]
          ]
        },
        {
          width: 80,
          points: [
            [240, 340],
            [720, 340]
          ]
        }
      ]
    }
    const original = structuredClone(drawing)
    expect(fontInkContours(drawing)).toHaveLength(2) // 外边界和三角形中间真实的字腔
    expect(covered(drawing, [500, 730])).toBe(true)
    expect(covered(drawing, [500, 500])).toBe(false)
    expect(covered(drawing, [500, 340])).toBe(true)
    expect(drawing).toEqual(original)
  })
  it('闭合笔画保留字腔，独立圆点保留实心中心', () => {
    const drawing: GlyphDrawing = {
      advance: 1000,
      strokes: [
        {
          width: 70,
          points: [
            [100, 100],
            [700, 100],
            [700, 700],
            [100, 700],
            [100, 100]
          ]
        },
        { width: 60, points: [[890, 600]] }
      ]
    }
    expect(fontInkContours(drawing)).toHaveLength(3)
    expect(covered(drawing, [400, 400])).toBe(false)
    expect(covered(drawing, [890, 600])).toBe(true)
  })
  it('保留带孔的原轮廓；叠加的墨迹仅覆盖笔画经过的位置', () => {
    const contours = [rectContour(0, 0, 700, 700), reverseContour(rectContour(160, 160, 440, 440))]
    const drawing: GlyphDrawing = { advance: 900, contours, strokes: [] }
    expect(fontInkContours(drawing)).toBe(contours)
    drawing.strokes = [
      {
        width: 80,
        points: [
          [0, 320],
          [480, 320]
        ]
      }
    ]
    expect(covered(drawing, [300, 320])).toBe(true)
    expect(covered(drawing, [300, 400])).toBe(false)
    expect(covered(drawing, [60, 400])).toBe(true)
  })
})
