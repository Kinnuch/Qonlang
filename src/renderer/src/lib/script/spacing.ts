import type { GlyphKerningPair, Project, Script } from '$lib/core/model'
import { scriptCacheStamp } from './render'

/** 只整理已经生成的自造文字；换行、连接控制符、原拼写与分词数据都不动。 */
export function scriptSpacing(project: Pick<Project, 'settings'>, output: string): string {
  return project.settings.scriptShowSpaces === false
    ? output.replace(/[\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, '')
    : output
}

// 字距按字号缩放，换行符不作为前、后一个字参与排版。
export const GLYPH_GAP_MIN = -1
export const GLYPH_GAP_MAX = 3
export const READING_HEIGHT_MIN = 0.5
export const READING_HEIGHT_MAX = 5

type ScriptSpacing = Pick<Script, 'letterSpacing' | 'kerningPairs'>

export function validGlyphGap(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= GLYPH_GAP_MIN &&
    value <= GLYPH_GAP_MAX
  )
}

export function projectReadingHeight(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= READING_HEIGHT_MIN &&
    value <= READING_HEIGHT_MAX
    ? value
    : undefined
}

/** 编辑时用新的表替换旧表；读一行文字时按表查找，不逐字重扫所有字对。 */
const pairMaps = new WeakMap<
  GlyphKerningPair[],
  { stamp: number; map: Map<string, Map<string, number>> }
>()

function pairMap(pairs: GlyphKerningPair[]): Map<string, Map<string, number>> {
  const cached = pairMaps.get(pairs)
  const stamp = scriptCacheStamp()
  if (cached?.stamp === stamp) return cached.map
  const map = new Map<string, Map<string, number>>()
  for (const pair of pairs) {
    if (
      !pair ||
      typeof pair.left !== 'string' ||
      typeof pair.right !== 'string' ||
      !pair.left ||
      !pair.right ||
      !validGlyphGap(pair.adjustment) ||
      !pair.adjustment
    )
      continue
    const left = pair.left.normalize('NFC')
    const row = map.get(left) ?? new Map<string, number>()
    row.set(pair.right.normalize('NFC'), pair.adjustment)
    map.set(left, row)
  }
  pairMaps.set(pairs, { stamp, map })
  return map
}

export function hasScriptClusterSpacing(script: ScriptSpacing): boolean {
  return (
    (validGlyphGap(script.letterSpacing) && script.letterSpacing !== 0) ||
    (Array.isArray(script.kerningPairs) && pairMap(script.kerningPairs).size > 0)
  )
}

export function scriptClusterGap(
  script: ScriptSpacing,
  leftBase: string,
  rightBase: string
): number {
  if (
    !leftBase ||
    !rightBase ||
    /[\r\n\u2028\u2029]/u.test(leftBase) ||
    /[\r\n\u2028\u2029]/u.test(rightBase)
  )
    return 0
  const tracking = validGlyphGap(script.letterSpacing) ? script.letterSpacing : 0
  const extra = Array.isArray(script.kerningPairs)
    ? pairMap(script.kerningPairs).get(leftBase.normalize('NFC'))?.get(rightBase.normalize('NFC'))
    : undefined
  return tracking + (extra ?? 0)
}

/** 同一字对只保留一项。零微调表示采用默认字距。 */
export function setScriptKerning(
  script: ScriptSpacing,
  left: string,
  right: string,
  adjustment: number
): void {
  left = left.trim().normalize('NFC')
  right = right.trim().normalize('NFC')
  if (!left || !right || /\s/u.test(left + right) || !validGlyphGap(adjustment)) return
  const pairs = Array.isArray(script.kerningPairs) ? script.kerningPairs : []
  const same = (p: GlyphKerningPair): boolean =>
    p.left.normalize('NFC') === left && p.right.normalize('NFC') === right
  const index = pairs.findIndex(same)
  const next = pairs.filter((p) => !same(p))
  if (adjustment) next.splice(index === -1 ? next.length : index, 0, { left, right, adjustment })
  if (next.length) script.kerningPairs = next
  else delete script.kerningPairs
}
