import type { ToneRealization } from '$lib/core/toneFlow'
import { displayToneContour } from '$lib/core/toneFlow'
export function toneGeometry(
  result: ToneRealization,
  compact = false
): {
  width: number
  height: number
  labels: { x: number; text: string }[]
  points: { x: number; y: number; level: number | null; unit: number }[]
  path: string
  arrows: { x: number; y: number; up: boolean; unit: number }[]
} {
  let at = 8
  const height = compact ? 22 : 90,
    y = (n: number): number => (compact ? 3 + (5 - n) * 2.8 : 15 + (5 - n) * 9)
  const labels: { x: number; text: string }[] = [],
    points: { x: number; y: number; level: number | null; unit: number }[] = []
  const rows = result.following ? [...result.surface, result.following] : result.surface
  rows.map(displayToneContour).forEach((levels, i) => {
    const text = result.units[i] ?? '(+)',
      letters = Array.from(text).filter((c) => !/[\p{M}]/u.test(c)).length
    const width = compact
      ? Math.max(16, levels.length * 8 + 8)
      : Math.max(40, letters * 11 + 14, levels.length * 14 + 12)
    labels.push({ x: at + width / 2, text })
    levels.forEach((level, j) => {
      points.push({
        x: levels.length === 1 ? at + width / 2 : at + 7 + (j * (width - 14)) / (levels.length - 1),
        y: level === null ? y(1) : y(level),
        level,
        unit: Math.min(i + 1, result.units.length)
      })
    })
    at += width
  })
  let path = '',
    connected = false
  for (const p of points) {
    if (p.level === null) {
      connected = false
      continue
    }
    path += `${connected ? 'L' : 'M'}${p.x},${p.y} `
    connected = true
  }
  const falls = points.flatMap((p, i) =>
    i && p.level !== null && points[i - 1].level !== null && p.level < points[i - 1].level!
      ? [{ x: (p.x + points[i - 1].x) / 2, unit: points[i - 1].unit }]
      : []
  )
  const cfg = result.arrow,
    arrows: { x: number; y: number; up: boolean; unit: number }[] = []
  if (cfg.mode !== 'none') {
    if (cfg.positions?.length) {
      for (const unit of cfg.positions) {
        const label = labels[unit - 1]
        if (label && unit <= result.units.length)
          arrows.push({ x: label.x, y: compact ? 4 : 23, up: cfg.mode === 'up', unit })
      }
    } else
      for (const p of falls)
        arrows.push({ x: p.x, y: compact ? 4 : 23, up: cfg.mode === 'up', unit: p.unit })
  }
  return { width: at + 8, height, labels, points, path, arrows }
}
