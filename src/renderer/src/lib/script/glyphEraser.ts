/** 圆刷沿轨迹扫过墨迹的几何差。只重建真正擦中的连通组，保留其他曲线原文与 advance。 */
import clipping, { type MultiPolygon } from 'polygon-clipping'
import { flatten, brushGeometry, combine, contourFill, contoursFrom } from './glyphInk'
import type { GlyphDrawing } from '$lib/core/model'
import { signedArea, type Box, type GlyphContour, type GlyphStroke, type Pt } from './glyphGeometry'

export interface EraseOptions {
  /** 字体单位下的曲线近似误差；默认 0.25（1000 单位一 em）。 */
  tolerance?: number
}

interface Source {
  kind: 'stroke' | 'contour'
  index: number
  box: Box
  geometry?: MultiPolygon
  winding: number
}

const finitePoint = (p: readonly number[]): boolean => p.length === 2 && p.every(Number.isFinite)
const same = (a: Pt, b: Pt): boolean => a[0] === b[0] && a[1] === b[1]
const overlaps = (a: Box, b: Box): boolean =>
  a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0
const boxOf = (points: readonly Pt[], radius = 0): Box => {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const [x, y] of points) {
    box.x0 = Math.min(box.x0, x - radius)
    box.x1 = Math.max(box.x1, x + radius)
    box.y0 = Math.min(box.y0, y - radius)
    box.y1 = Math.max(box.y1, y + radius)
  }
  return box
}

/** 控制点外框是保守范围，不会因采样漏过曲线上的极值。 */
function contourPoints(contour: GlyphContour): Pt[] {
  const points: Pt[] = []
  for (const command of contour.cmds)
    for (let i = 1; i + 1 < command.length; i += 2)
      points.push([command[i] as number, command[i + 1] as number])
  return points
}

const hasArea = (geometry: MultiPolygon): boolean =>
  geometry.some((polygon) => {
    const area = polygon.reduce(
      (sum, ring, index) => sum + (index ? -1 : 1) * Math.abs(signedArea(ring)),
      0
    )
    return area > 1e-8
  })

/**
 * 以字体单位的轨迹及圆刷半径擦除。输入不变；无实际墨迹命中时返回原对象。
 * 命中部分转为旧 schema 支持的闭合轮廓；其余独立形状保留原贝塞尔和笔画。
 * 几何库异常向上传递，调用方应保留本次手势前的状态，不提交半成品。
 */
export function eraseDrawing(
  drawing: GlyphDrawing,
  eraserPath: readonly Pt[],
  radius: number,
  options: EraseOptions = {}
): GlyphDrawing {
  if (
    !Number.isFinite(radius) ||
    radius <= 0 ||
    !eraserPath.length ||
    eraserPath.some((point) => !finitePoint(point))
  )
    return drawing
  const tolerance =
    Number.isFinite(options.tolerance) && options.tolerance! > 0
      ? Math.max(0.01, options.tolerance!)
      : 0.25
  const path = eraserPath.filter((point, index) => !index || !same(point, eraserPath[index - 1]))
  const eraseBox = boxOf(path, radius),
    sources: Source[] = []
  drawing.strokes.forEach((stroke, index) => {
    if (
      stroke.points.length &&
      stroke.points.every(finitePoint) &&
      Number.isFinite(stroke.width) &&
      stroke.width > 0
    )
      sources.push({
        kind: 'stroke',
        index,
        box: boxOf(stroke.points, stroke.width / 2),
        winding: 1
      })
  })
  ;(drawing.contours ?? []).forEach((contour, index) => {
    const points = contourPoints(contour)
    if (points.length && points.every(finitePoint))
      sources.push({ kind: 'contour', index, box: boxOf(points), winding: 1 })
  })
  if (!sources.some((source) => overlaps(source.box, eraseBox))) return drawing
  const eraser = brushGeometry(path, radius, tolerance)
  const geometry = (source: Source): MultiPolygon => {
    if (!source.geometry) {
      if (source.kind === 'stroke') {
        const stroke: GlyphStroke = drawing.strokes[source.index]
        source.geometry = brushGeometry(stroke.points, stroke.width / 2, tolerance)
      } else {
        const ring = flatten(drawing.contours![source.index], tolerance)
        source.winding = signedArea(ring) < 0 ? -1 : 1
        source.geometry = ring.length ? clipping.union([[ring]]) : []
      }
    }
    return source.geometry
  }
  const visited = new Set<Source>(),
    removedStrokes = new Set<number>(),
    removedContours = new Set<number>(),
    added: GlyphContour[] = []
  for (const seed of sources) {
    if (visited.has(seed) || !overlaps(seed.box, eraseBox)) continue
    const group: Source[] = [seed]
    visited.add(seed)
    for (let index = 0; index < group.length; index++) {
      const current = group[index],
        currentGeometry = geometry(current)
      if (!currentGeometry.length) continue
      for (const candidate of sources) {
        if (visited.has(candidate) || !overlaps(current.box, candidate.box)) continue
        if (hasArea(clipping.intersection(currentGeometry, geometry(candidate)))) {
          visited.add(candidate)
          group.push(candidate)
        }
      }
    }
    const contours = contourFill(group.filter((source) => source.kind === 'contour'))
    const subject = combine([
      contours,
      ...group.filter((source) => source.kind === 'stroke').map(geometry)
    ])
    if (!subject.length || !hasArea(clipping.intersection(subject, eraser))) continue
    const result = clipping.difference(subject, eraser)
    for (const source of group)
      (source.kind === 'stroke' ? removedStrokes : removedContours).add(source.index)
    added.push(...contoursFrom(result))
  }
  if (!removedStrokes.size && !removedContours.size) return drawing
  const contours = [
    ...(drawing.contours ?? []).filter((_, index) => !removedContours.has(index)),
    ...added
  ]
  return {
    ...drawing,
    strokes: drawing.strokes.filter((_, index) => !removedStrokes.has(index)),
    ...(drawing.contours !== undefined || contours.length ? { contours } : {})
  }
}
