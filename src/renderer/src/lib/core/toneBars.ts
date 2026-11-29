import { displayToneContour, toneMarkedIPA, type ToneRealization } from './toneFlow'
import type { ToneContour } from './toneModel'

export interface ToneBarUnit {
  start: number
  end: number
  levels: ToneContour
}
export interface ToneBarAlignment {
  aligned: boolean
  units: ToneBarUnit[]
  following?: number | null
}
export interface ToneBarMeasure {
  left: number
  right: number
  rtl?: boolean
}
export interface ToneBarStroke {
  unit: number
  x1: number
  x2: number
  y: number
  level: number
  bridge?: boolean
}
export interface ToneBarDrop {
  unit: number
  x: number
  y1: number
  y2: number
}

/** 只移走将由线条表示的已有 Chao 调号，保留重音、界符、长度和其它附标；从不改写记录。 */
export function toneBarsIPA(ipa: string, result: ToneRealization): string {
  return toneMarkedIPA(ipa, { ...result, surface: result.surface.map(() => [null]) })
}

/** 所有偏移均指向可见文本的 UTF-16 范围；不拆字素、不另画一份音标。 */
export function alignToneBars(text: string, result: ToneRealization): ToneBarAlignment {
  let cursor = 0
  const units: ToneBarUnit[] = []
  for (let i = 0; i < result.units.length; i++) {
    const unit = result.units[i],
      start = text.indexOf(unit, cursor)
    if (!unit || start < 0) return { aligned: false, units: [] }
    cursor = start + unit.length
    units.push({
      start,
      end: cursor,
      levels: displayToneContour(result.surface[i]?.length ? result.surface[i] : [null])
    })
  }
  return {
    aligned: true,
    units,
    following: result.following ? displayToneContour(result.following)[0] : undefined
  }
}

/** 几何以实测文字范围为准。H/L 用贴字横线与短降线，多级则保留相对高度。 */
export function toneBarGeometry(
  alignment: ToneBarAlignment,
  measurements: readonly ToneBarMeasure[],
  inkTop: number
): { bars: ToneBarStroke[]; drops: ToneBarDrop[]; minY: number } {
  const bars: ToneBarStroke[] = [],
    drops: ToneBarDrop[] = []
  if (!alignment.aligned || measurements.length !== alignment.units.length)
    return { bars, drops, minY: inkTop }
  const binary =
    alignment.units.every((u) => u.levels.every((n) => n === null || n === 1 || n === 5)) &&
    (alignment.following === undefined ||
      alignment.following === null ||
      alignment.following === 1 ||
      alignment.following === 5)
  const y = (level: number): number =>
    binary ? (level === 5 ? inkTop - 2 : inkTop + 2) : inkTop - 6 + (5 - level) * 1.5
  let previous: { unit: number; level: number | null; x: number } | undefined
  alignment.units.forEach((unit, i) => {
    const box = measurements[i],
      width = box.right - box.left,
      n = Math.max(1, unit.levels.length)
    const x = (fraction: number): number =>
      box.rtl ? box.right - width * fraction : box.left + width * fraction
    unit.levels.forEach((level, j) => {
      const from = x(j / n),
        to = x((j + 1) / n)
      if (level !== null && level > 1) {
        if (previous?.level === level && previous.unit !== i && Math.abs(previous.x - from) > 0.01)
          bars.push({ unit: i + 1, x1: previous.x, x2: from, y: y(level), level, bridge: true })
        bars.push({ unit: i + 1, x1: from, x2: to, y: y(level), level })
      }
      const nextUnit = alignment.units[i + 1]
      const next =
        j + 1 < unit.levels.length
          ? unit.levels[j + 1]
          : nextUnit
            ? nextUnit.levels[0]
            : alignment.following
      if (level !== null && level > 1 && next !== undefined && next !== null && next < level)
        drops.push({ unit: i + 1, x: to, y1: y(level), y2: y(next) })
      previous = { unit: i, level, x: to }
    })
  })
  return { bars, drops, minY: Math.min(inkTop, ...bars.map((b) => b.y), ...drops.map((d) => d.y1)) }
}
