import { canonicalG } from '$lib/ipa/equivalence'
import type { GlossIndex } from './index'
import { analysisLimits } from '$lib/core/analysisBudget'

/** 每个起点占 stride 个无符号字。置位的范围仍由原分析器核对，散列碰撞只会多检查。 */
export interface SpanMask {
  bits: Uint32Array
  offset: number
  stride: number
}
export interface SpanBatch {
  points: Uint32Array
  stride: number
  spans: number
  words: Map<string, number>
}
export const HASH_SEED = 2166136261
export const HASH_FACTOR = 16777619
const fold = (word: string): string =>
  /^\p{ASCII}*$/u.test(word)
    ? word
    : canonicalG(word.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC'))

/** 下标必须与切分器的码位一一对应。剩余组合附标、会组合的字母等由原来逐段的规范化处理。 */
function safeUnits(word: string): number[] | undefined {
  if (/^\p{ASCII}*$/u.test(word)) return Array.from(word, (c) => c.charCodeAt(0))
  const units = Array.from(word)
  const points: number[] = []
  for (const c of units) {
    const base = fold(c)
    if (Array.from(base).length !== 1 || base.normalize('NFD') !== base) return
    points.push(base.codePointAt(0)!)
  }
  return String.fromCodePoint(...points) === fold(word) ? points : undefined
}
export function buildSpanDictionary(index: GlossIndex): Uint32Array {
  const sources = [
    index.lemma,
    index.stems,
    index.forms,
    index.morphemes,
    index.learn.chunks,
    index.virtual
  ]
  const count = sources.reduce((n, source) => n + source.size, 0)
  // 为每个来源键预留约 32 位，下限避免小词库出现过多碰撞，上限为 8 MiB。
  const size = 2 ** Math.min(21, Math.max(7, Math.ceil(Math.log2(Math.max(1, count)))))
  const table = new Uint32Array(size),
    mask = size * 32 - 1
  for (const source of sources)
    for (const key of source.keys()) {
      let hash = HASH_SEED
      for (const c of fold(key)) hash = Math.imul(hash ^ c.codePointAt(0)!, HASH_FACTOR)
      const bit = (hash >>> 0) & mask
      table[bit >>> 5] |= 1 << (bit & 31)
    }
  return table
}
export function packSpanBatch(
  words: readonly string[],
  mutations: readonly string[],
  maxPoints = 131072
): SpanBatch | undefined {
  const pairs: number[] = [],
    starts = new Map<string, number>()
  let spans = 0,
    longest = 0
  for (const word of new Set(words)) {
    if (word.length > analysisLimits().wordLength * 2) continue
    const length = Array.from(word).length
    if (
      length < 2 ||
      length > analysisLimits().wordLength ||
      mutations.some((trigger) => word.includes(trigger))
    )
      continue
    const units = safeUnits(word)
    if (!units) continue
    const start = pairs.length / 2,
      end = start + length
    if (end > maxPoints) break
    starts.set(word, start)
    for (const point of units) pairs.push(point, end)
    spans += (length * (length + 1)) / 2
    longest = Math.max(length, longest)
  }
  if (!spans) return
  return { points: Uint32Array.from(pairs), stride: Math.ceil(longest / 32), spans, words: starts }
}
export function cpuSpanMask(table: Uint32Array, batch: SpanBatch): Uint32Array {
  const { points, stride } = batch
  const n = points.length / 2,
    result = new Uint32Array(n * stride),
    mask = table.length * 32 - 1
  for (let start = 0; start < n; start++) {
    let hash = HASH_SEED
    const end = points[start * 2 + 1]
    for (let j = start; j < end; j++) {
      hash = Math.imul(hash ^ points[j * 2], HASH_FACTOR)
      const bit = (hash >>> 0) & mask
      const offset = j - start
      if (table[bit >>> 5] & (1 << (bit & 31)))
        result[start * stride + (offset >>> 5)] |= 1 << (offset & 31)
    }
  }
  return result
}
export function maskFor(batch: SpanBatch, bits: Uint32Array, word: string): SpanMask | undefined {
  const start = batch.words.get(word)
  return start === undefined
    ? undefined
    : { bits, stride: batch.stride, offset: start * batch.stride }
}
export function mayMatchSpan(mask: SpanMask, start: number, end: number): boolean {
  const offset = end - start - 1
  return !!(mask.bits[mask.offset + start * mask.stride + (offset >>> 5)] & (1 << (offset & 31)))
}
