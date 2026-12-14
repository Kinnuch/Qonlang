/** 手写墨迹的并集。字体和橡皮使用相同的圆头、圆角与非零填充。 */
import clipping, { type MultiPolygon, type Polygon, type Ring } from 'polygon-clipping'
import type { GlyphDrawing } from '$lib/core/model'
import {
  drawingContours,
  polyBox,
  segDist,
  signedArea,
  type Pt,
  type GlyphContour,
  type PathCmd
} from './glyphGeometry'

const same = (a: Pt, b: Pt): boolean => a[0] === b[0] && a[1] === b[1]
const midpoint = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
export function flatten(contour: GlyphContour, tolerance: number): Ring {
  const points: Pt[] = []
  let current: Pt = [0, 0]
  const push = (point: Pt): void => {
    if (!points.length || !same(points[points.length - 1], point)) points.push(point)
  }
  const quad = (a: Pt, control: Pt, b: Pt, depth = 0): void => {
    if (depth >= 18 || segDist(control, a, b) <= tolerance) {
      push(b)
      return
    }
    const ac = midpoint(a, control),
      cb = midpoint(control, b),
      middle = midpoint(ac, cb)
    quad(a, ac, middle, depth + 1)
    quad(middle, cb, b, depth + 1)
  }
  const cubic = (a: Pt, c1: Pt, c2: Pt, b: Pt, depth = 0): void => {
    if (depth >= 18 || Math.max(segDist(c1, a, b), segDist(c2, a, b)) <= tolerance) {
      push(b)
      return
    }
    const a1 = midpoint(a, c1),
      c12 = midpoint(c1, c2),
      c2b = midpoint(c2, b),
      left = midpoint(a1, c12),
      right = midpoint(c12, c2b),
      middle = midpoint(left, right)
    cubic(a, a1, left, middle, depth + 1)
    cubic(middle, right, c2b, b, depth + 1)
  }
  for (const command of contour.cmds) {
    if (command[0] === 'M' || command[0] === 'L') {
      current = [command[1], command[2]]
      push(current)
    } else if (command[0] === 'Q') {
      const end: Pt = [command[3], command[4]]
      quad(current, [command[1], command[2]], end)
      current = end
    } else if (command[0] === 'C') {
      const end: Pt = [command[5], command[6]]
      cubic(current, [command[1], command[2]], [command[3], command[4]], end)
      current = end
    }
  }
  if (points.length > 1 && same(points[0], points[points.length - 1])) points.pop()
  return points.length >= 3 ? [...points, points[0]] : []
}

/** 有限线段距离抽稀，来回折返的共线部分不能按无限直线误删。 */
function thinPath(input: readonly Pt[], tolerance: number): readonly Pt[] {
  const points = input.filter((point, index) => !index || !same(point, input[index - 1]))
  if (points.length < 3) return points
  const keep = new Set([0, points.length - 1]),
    stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [start, end] = stack.pop()!
    let far = -1,
      distance = tolerance
    for (let i = start + 1; i < end; i++) {
      const d = segDist(points[i], points[start], points[end])
      if (d > distance) {
        far = i
        distance = d
      }
    }
    if (far < 0) continue
    keep.add(far)
    stack.push([start, far], [far, end])
  }
  return [...keep].sort((a, b) => a - b).map((index) => points[index])
}

/** 圆角胶囊做并集；擦除轨迹扫过两点之间，不只擦事件落点。 */
export function brushGeometry(
  input: readonly Pt[],
  radius: number,
  tolerance: number
): MultiPolygon {
  const points = thinPath(input, tolerance / 2)
  const arcTolerance = tolerance / 2
  const polygons: MultiPolygon = []
  const n =
    Math.ceil(
      Math.max(
        12,
        Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - Math.min(arcTolerance, radius) / radius)))
      ) / 4
    ) * 4
  // 极端坐标也不暗中放宽误差预算；由调用方保留原图并报告失败。
  if (!Number.isFinite(n) || n > 4096)
    throw new RangeError('Eraser geometry exceeds supported precision')
  // 去掉 sin(π) 一类的亚像素数值尾差，避免相邻圆弧产生几乎重合的不同顶点。
  const pointAt = (center: Pt, angle: number): Pt => [
    Math.round((center[0] + radius * Math.cos(angle)) * 1e8) / 1e8,
    Math.round((center[1] + radius * Math.sin(angle)) * 1e8) / 1e8
  ]
  if (points.length === 1 || points.every((point) => same(point, points[0]))) {
    const ring: Ring = []
    for (let i = 0; i < n; i++) ring.push(pointAt(points[0], (i * 2 * Math.PI) / n))
    ring.push(ring[0])
    polygons.push([ring])
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = Math.hypot(dx, dy)
    if (!length) continue
    const angle = Math.atan2(dy, dx),
      ring: Ring = []
    // 一段是一个完整胶囊，避免独立圆与矩形恰好相切时的病态布尔输入。
    for (let k = 0; k <= n / 2; k++)
      ring.push(pointAt(a, angle + Math.PI / 2 + (k * 2 * Math.PI) / n))
    for (let k = 0; k <= n / 2; k++)
      ring.push(pointAt(b, angle - Math.PI / 2 + (k * 2 * Math.PI) / n))
    ring.push(ring[0])
    polygons.push([ring])
  }
  return polygons.length ? clipping.union(polygons) : []
}

export const combine = (parts: readonly MultiPolygon[]): MultiPolygon => {
  const all = parts.flat()
  return all.length ? clipping.union(all) : []
}
/** 按绕数分层，保留非零填充：内洞不会误填，同向嵌套也不会被当成孔洞。 */
export function contourFill(sources: { winding: number; geometry?: MultiPolygon }[]): MultiPolygon {
  if (!sources.length) return []
  if (sources.every((source) => source.winding === sources[0].winding))
    return combine(sources.map((source) => source.geometry!))
  let zones = new Map<number, MultiPolygon>()
  for (const source of sources) {
    const mask = source.geometry!,
      occupied = combine([...zones.values()]),
      next = new Map<number, MultiPolygon[]>()
    const add = (winding: number, geometry: MultiPolygon): void => {
      if (!winding || !geometry.length) return
      const parts = next.get(winding) ?? []
      parts.push(geometry)
      next.set(winding, parts)
    }
    add(source.winding, occupied.length ? clipping.difference(mask, occupied) : mask)
    for (const [winding, zone] of zones) {
      add(winding, clipping.difference(zone, mask))
      add(winding + source.winding, clipping.intersection(zone, mask))
    }
    zones = new Map([...next].map(([winding, parts]) => [winding, combine(parts)]))
  }
  return combine([...zones.values()])
}

export function contoursFrom(geometry: MultiPolygon): GlyphContour[] {
  return geometry.flatMap((polygon: Polygon) =>
    polygon.map((ring, index) => {
      const points = ring.slice(
        0,
        same(ring[0], ring[ring.length - 1]) ? ring.length - 1 : ring.length
      )
      if (signedArea(points) > 0 !== (index === 0)) points.reverse()
      const cmds: PathCmd[] = points.map(([x, y], i) => [i ? 'L' : 'M', x, y])
      cmds.push(['Z'])
      return { cmds }
    })
  )
}

// 画板采用非零填充。有些小字号字体栅格器对交叠轮廓按奇偶填充，
// 因此只在同向轮廓实际叠墨时合并；相离的贝塞尔曲线和反向内孔保留原命令。
function overlapsInk(rings: Ring[]): boolean {
  const parts = rings
    .flatMap((ring) => {
      const box = polyBox(ring)
      return box ? [{ box, ring, winding: Math.sign(signedArea(ring)) }] : []
    })
    .sort((a, b) => a.box.x0 - b.box.x0)
  for (const [index, left] of parts.entries()) {
    for (let j = index + 1; j < parts.length; j++) {
      const right = parts[j]
      if (right.box.x0 >= left.box.x1) break
      if (
        right.winding !== left.winding ||
        right.box.y0 >= left.box.y1 ||
        left.box.y0 >= right.box.y1
      )
        continue
      if (clipping.intersection([left.ring], [right.ring]).length) return true
    }
  }
  return false
}

/** 字体栅格化前只保留墨迹的实际边界，避免圆头和矩形在小字号分开对齐。 */
export function fontInkContours(drawing: GlyphDrawing): GlyphContour[] {
  const contours = drawing.contours ?? []
  const strokes = drawing.strokes.filter(
    (stroke) =>
      stroke.points.length &&
      Number.isFinite(stroke.width) &&
      stroke.width > 0 &&
      stroke.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  )
  if (!strokes.length && contours.length < 2) return contours
  const tolerance = 0.5
  try {
    const ink = combine(
      strokes.map((stroke) => brushGeometry(stroke.points, stroke.width / 2, tolerance))
    )
    if (!contours.length) return contoursFrom(ink)
    const rings = contours.map((contour) => flatten(contour, tolerance))
    const mergeContours = overlapsInk(rings)
    if (!mergeContours && !ink.length) return contours
    const authored = rings.map((ring) => {
      return {
        winding: signedArea(ring) < 0 ? -1 : 1,
        geometry: ring.length ? clipping.union([[ring]]) : []
      }
    })
    const filled = contourFill(authored)
    if (!ink.length) return contoursFrom(filled)
    if (!mergeContours && !clipping.intersection(filled, ink).length)
      return [...contours, ...contoursFrom(ink)]
    return contoursFrom(combine([filled, ink]))
  } catch {
    // 极端轮廓超出布尔运算精度时沿用旧描边，单字失败不影响整套字体注册。
    return drawingContours({ ...drawing, strokes })
  }
}
