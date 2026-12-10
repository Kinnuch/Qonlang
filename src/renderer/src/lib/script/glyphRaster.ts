import type { GlyphDrawing } from '$lib/core/model'
import { simplify, signedArea, type GlyphContour, type Pt } from './glyphGeometry'

export const GLYPH_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,.bmp'
const MAX_FILE = 32 * 1024 * 1024
const GLYPH_SIDE = 160
const REFERENCE_SIDE = 768

export async function readGlyphImage(file: File, reference = false): Promise<HTMLCanvasElement> {
  if (file.size > MAX_FILE) throw new Error('IMAGE_TOO_LARGE')
  const bitmap = await createImageBitmap(file)
  try {
    const side = reference ? REFERENCE_SIDE : GLYPH_SIDE
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    if (reference) ctx.filter = 'grayscale(1)'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    bitmap.close()
  }
}

export interface GlyphRaster {
  width: number
  height: number
  contrast: Uint8Array
  visible: Uint8Array
  threshold: number
}

/** 以四周最常见的背景作比较。预乘透明度使白墨透明底和黑墨白底都能得到同一轮廓。 */
export function glyphRaster(width: number, height: number, rgba: Uint8ClampedArray): GlyphRaster {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    rgba.length !== width * height * 4
  )
    throw new RangeError('INVALID_GLYPH_RASTER')
  const bins = new Map<number, { count: number; sum: number[] }>()
  const pixel = (p: number): number[] => {
    const i = p * 4,
      a = rgba[i + 3]
    return [(rgba[i] * a) / 255, (rgba[i + 1] * a) / 255, (rgba[i + 2] * a) / 255, a]
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x !== 0 && y !== 0 && x !== width - 1 && y !== height - 1) continue
      const channels = pixel(y * width + x)
      const key = channels.reduce((code, v) => code * 16 + (Math.round(v) >> 4), 0)
      let bin = bins.get(key)
      if (!bin) bins.set(key, (bin = { count: 0, sum: [0, 0, 0, 0] }))
      bin.count++
      for (let c = 0; c < 4; c++) bin.sum[c] += channels[c]
    }
  }
  const backgroundBin = [...bins.values()].sort((a, b) => b.count - a.count)[0]
  const background = backgroundBin.sum.map((sum) => sum / backgroundBin.count)
  const hist = new Uint32Array(256)
  const contrast = new Uint8Array(width * height),
    visible = new Uint8Array(width * height)
  let total = 0
  for (let i = 0; i < contrast.length; i++) {
    visible[i] = rgba[i * 4 + 3] ? 1 : 0
    contrast[i] = visible[i]
      ? Math.round(Math.max(...pixel(i).map((v, c) => Math.abs(v - background[c]))))
      : 0
    hist[contrast[i]]++
    total += contrast[i]
  }
  // 大津法选分界。两个颜色之间连续同分时取中间值，避免把 JPEG 边缘噪声当作墨迹。
  let count = 0,
    sum = 0,
    best = -1,
    first = 0,
    last = 0
  for (let t = 0; t < 255; t++) {
    count += hist[t]
    sum += t * hist[t]
    const rest = contrast.length - count
    if (!count || !rest) continue
    const delta = sum / count - (total - sum) / rest,
      score = count * rest * delta * delta
    if (score > best) {
      best = score
      first = last = t
    } else if (score === best) last = t
  }
  return { width, height, contrast, visible, threshold: Math.round((first + last) / 2) }
}

function traceMask(
  width: number,
  height: number,
  contrast: Uint8Array,
  threshold: number
): GlyphContour[] {
  const stride = width + 1,
    edges = new Uint8Array(stride * (height + 1))
  const ink = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && contrast[y * width + x] > threshold
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!ink(x, y)) continue
      const at = y * stride + x
      if (!ink(x, y - 1)) edges[at] |= 1
      if (!ink(x + 1, y)) edges[at + 1] |= 2
      if (!ink(x, y + 1)) edges[at + stride + 1] |= 4
      if (!ink(x - 1, y)) edges[at + stride] |= 8
    }
  }
  const steps = [1, stride, -1, -stride],
    contours: GlyphContour[] = []
  for (let start = 0; start < edges.length; start++) {
    while (edges[start]) {
      const points: Pt[] = []
      let at = start,
        dir = 31 - Math.clz32(edges[start] & -edges[start])
      do {
        points.push([at % stride, Math.floor(at / stride)])
        edges[at] &= ~(1 << dir)
        at += steps[dir]
        if (at === start) break
        // 斜角仅相接时沿同一个实心像素右转，避免把两个独立部件接成自交轮廓。
        dir = [(dir + 1) & 3, dir, (dir + 3) & 3].find((d) => edges[at] & (1 << d))!
      } while (at !== start)
      let corners = points.filter(([x, y], i) => {
        const a = points[(i + points.length - 1) % points.length],
          b = points[(i + 1) % points.length]
        return (x - a[0]) * (b[1] - y) !== (y - a[1]) * (b[0] - x)
      })
      if (corners.length > 10) {
        // 分小段抽稀避免很长的锯齿导致递归过深；窄笔画和孔洞不得被压成线。
        const ring = [...corners, corners[0]],
          reduced: Pt[] = []
        for (let i = 0; i < ring.length - 1; i += 96)
          reduced.push(...simplify(ring.slice(i, i + 97), 0.55).slice(0, -1))
        const originalArea = signedArea(corners),
          reducedArea = signedArea(reduced)
        if (
          reduced.length >= 3 &&
          Math.abs(originalArea - reducedArea) < Math.abs(originalArea) * 0.12
        )
          corners = reduced
      }
      // 字体 y 轴向上；反向走边以维持外圈正面积、内洞负面积。
      corners.reverse()
      const cmds: GlyphContour['cmds'] = corners.map(([x, y], i) => [i ? 'L' : 'M', x, y])
      cmds.push(['Z'])
      contours.push({ cmds })
    }
  }
  return contours
}

export function drawingFromGlyphRaster(
  raster: GlyphRaster,
  threshold: number,
  inverted = false
): GlyphDrawing | null {
  let { width, height } = raster
  let contrast = Uint8Array.from(raster.contrast, (level, i) =>
    raster.visible[i] && level > threshold !== inverted ? 255 : 0
  )
  let contours = traceMask(width, height, contrast, 127)
  // 纹理复杂的照片继续缩小，避免单个字形让工程和逐字显示占用过多内存。
  while (
    Math.max(width, height) > 32 &&
    (contours.length > 256 || contours.reduce((n, c) => n + c.cmds.length, 0) > 4096)
  ) {
    const w = Math.ceil(width / 2),
      h = Math.ceil(height / 2),
      small = new Uint8Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let sum = 0,
          n = 0
        for (let iy = 2 * y; iy < Math.min(2 * y + 2, height); iy++)
          for (let ix = 2 * x; ix < Math.min(2 * x + 2, width); ix++) {
            sum += contrast[iy * width + ix]
            n++
          }
        small[y * w + x] = Math.round(sum / n)
      }
    width = w
    height = h
    contrast = small
    contours = traceMask(width, height, contrast, 127)
  }
  if (!contours.length) return null
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const contour of contours)
    for (const cmd of contour.cmds)
      if (cmd[0] === 'M' || cmd[0] === 'L') {
        left = Math.min(left, cmd[1])
        right = Math.max(right, cmd[1])
        top = Math.min(top, cmd[2])
        bottom = Math.max(bottom, cmd[2])
      }
  const scale = Math.min(700 / (bottom - top), 900 / (right - left))
  for (const contour of contours)
    for (const cmd of contour.cmds)
      if (cmd[0] === 'M' || cmd[0] === 'L') {
        cmd[1] = Math.round(40 + (cmd[1] - left) * scale)
        cmd[2] = Math.round((bottom - cmd[2]) * scale)
      }
  return { strokes: [], contours, advance: Math.round((right - left) * scale) + 80 }
}
