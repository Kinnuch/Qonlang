import type { Pt } from './glyphGeometry'

export interface TracePose {
  x: number
  y: number
  scaleX: number
  scaleY: number
  rotation: number
}

export interface TraceFrame {
  cx: number
  cy: number
  width: number
  height: number
}

export const TRACE_CORNERS = { nw: [-1, -1], ne: [1, -1], sw: [-1, 1], se: [1, 1] } as const
export type TraceHandle = keyof typeof TRACE_CORNERS | 'move' | 'rotate'
export const defaultTracePose = (): TracePose => ({
  x: 0,
  y: 0,
  scaleX: 100,
  scaleY: 100,
  rotation: 0
})

export function fitTracingImage(
  width: number,
  height: number,
  advance: number,
  ascender: number,
  descender: number
): TraceFrame {
  const fit = Math.min(advance / width, (ascender - descender) / height)
  return {
    cx: advance / 2,
    cy: -(ascender + descender) / 2,
    width: width * fit,
    height: height * fit
  }
}

export function tracePlacement(home: TraceFrame, pose: TracePose): TraceFrame {
  return {
    cx: home.cx + pose.x,
    cy: home.cy - pose.y,
    width: (home.width * pose.scaleX) / 100,
    height: (home.height * pose.scaleY) / 100
  }
}

const scale = (n: number): number => Math.max(1, Math.min(10000, n))
const angle = (n: number): number => ((((n + 180) % 360) + 360) % 360) - 180

export function traceField(
  pose: TracePose,
  field: keyof TracePose,
  n: number,
  locked: boolean
): TracePose {
  if (!Number.isFinite(n)) return pose
  if (field === 'rotation') return { ...pose, rotation: angle(n) }
  if (field === 'x' || field === 'y') return { ...pose, [field]: n }
  if (!locked) return { ...pose, [field]: scale(n) }
  const ratio = Math.max(
    1 / Math.min(pose.scaleX, pose.scaleY),
    Math.min(10000 / Math.max(pose.scaleX, pose.scaleY), n / pose[field])
  )
  return { ...pose, scaleX: pose.scaleX * ratio, scaleY: pose.scaleY * ratio }
}

function rotate(x: number, y: number, deg: number): Pt {
  const r = (deg * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r)
  return [x * c - y * s, x * s + y * c]
}

/** 指针使用 SVG 坐标（y 向下）；项目中的偏移与画板字体坐标一致（y 向上）。 */
export function dragTrace(
  home: TraceFrame,
  pose: TracePose,
  handle: TraceHandle,
  from: Pt,
  to: Pt,
  locked: boolean
): TracePose {
  if (from[0] === to[0] && from[1] === to[1]) return pose
  const dx = to[0] - from[0],
    dy = to[1] - from[1]
  if (handle === 'move') return { ...pose, x: pose.x + dx, y: pose.y - dy }
  const box = tracePlacement(home, pose)
  if (handle === 'rotate') {
    if (Math.hypot(to[0] - box.cx, to[1] - box.cy) < 0.001) return pose
    const a = Math.atan2(from[1] - box.cy, from[0] - box.cx),
      b = Math.atan2(to[1] - box.cy, to[0] - box.cx)
    return { ...pose, rotation: angle(pose.rotation + ((b - a) * 180) / Math.PI) }
  }
  const [signX, signY] = TRACE_CORNERS[handle]
  const [lx, ly] = rotate(dx, dy, -pose.rotation)
  let next: TracePose
  if (locked) {
    const ratio =
      1 + (box.width * signX * lx + box.height * signY * ly) / (box.width ** 2 + box.height ** 2)
    next = traceField(pose, 'scaleX', pose.scaleX * ratio, true)
  } else {
    next = {
      ...pose,
      scaleX: scale(pose.scaleX + (100 * signX * lx) / home.width),
      scaleY: scale(pose.scaleY + (100 * signY * ly) / home.height)
    }
  }
  const width = (home.width * next.scaleX) / 100,
    height = (home.height * next.scaleY) / 100
  const [cx, cy] = rotate(
    (signX * (width - box.width)) / 2,
    (signY * (height - box.height)) / 2,
    pose.rotation
  )
  return { ...next, x: pose.x + cx, y: pose.y - cy }
}

export function sameTracePose(a: TracePose, b: TracePose): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.scaleX === b.scaleX &&
    a.scaleY === b.scaleY &&
    a.rotation === b.rotation
  )
}
