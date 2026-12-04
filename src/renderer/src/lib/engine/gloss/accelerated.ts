import type { Analysis, Project } from '$lib/core/model'
import {
  analyzeToken,
  prepareSentenceAnalysis,
  surfaceNorm,
  type AnalyzableText,
  type GlossIndex
} from './index'
import { buildSpanDictionary, maskFor, packSpanBatch, type SpanMask } from './spanScreen'
import { chooseSpanMasks } from './computeBalance'

const cache = new WeakMap<GlossIndex, Uint32Array>()
export interface AnalysisRun {
  backend: 'direct' | 'cpu' | 'gpu'
  spans: number
  screeningMs: number
}
type Options = { force?: boolean; signal?: AbortSignal; measured?: (run: AnalysisRun) => void }
type Prepared<T extends AnalyzableText> = ReturnType<typeof prepareSentenceAnalysis<T>>

async function screen<T extends AnalyzableText>(
  idx: GlossIndex,
  plans: Prepared<T>[],
  opts: Options
): Promise<((word: string) => SpanMask | undefined) | undefined> {
  const pending = plans.flatMap((plan) => plan.pendingLookupWords)
  if (!cache.has(idx) && pending.length < 16 && pending.reduce((n, w) => n + w.length, 0) < 256)
    return
  const triggers = [
    ...new Set(idx.mutations.flatMap((t) => [...t.initial, ...t.final].map((change) => change.to)))
  ]
  const normalized = pending.map(surfaceNorm)
  const batch = packSpanBatch(normalized, triggers)
  const coldMinimum = Math.max(
    512,
    4 * (idx.lemma.size + idx.stems.size + idx.forms.size + idx.morphemes.size)
  )
  if (!batch || (!cache.has(idx) && batch.spans < coldMinimum)) return
  const start = performance.now()
  let table = cache.get(idx)
  if (!table) {
    table = buildSpanDictionary(idx)
    cache.set(idx, table)
  }
  const { bits, backend } = await chooseSpanMasks(table, batch)
  opts.signal?.throwIfAborted()
  opts.measured?.({ backend, spans: batch.spans, screeningMs: performance.now() - start })
  return (word: string) => maskFor(batch, bits, surfaceNorm(word))
}
function copyAnalyses(list: Analysis[]): Analysis[] {
  return list.map((a) => ({
    ...a,
    ...(a.part ? { part: { ...a.part } } : {}),
    morphs: a.morphs.map((m) => ({ ...m }))
  }))
}
/** 同一语言的一批句子合并筛选；候选排序始终使用本句译文和确认记录。调用者最后一次性提交草稿。 */
export async function analyzeSentenceBatchAdaptive<T extends AnalyzableText>(
  project: Project,
  drafts: T[],
  opts: Options = {}
): Promise<T[]> {
  opts.signal?.throwIfAborted()
  const groups = new Map<GlossIndex, Prepared<T>[]>()
  for (const draft of drafts) {
    const prepared = prepareSentenceAnalysis(project, draft, opts)
    const group = groups.get(prepared.idx)
    if (group) group.push(prepared)
    else groups.set(prepared.idx, [prepared])
  }
  for (const [idx, plans] of groups) {
    const mask: ((word: string) => SpanMask | undefined) | undefined = await screen(
      idx,
      plans,
      opts
    )
    opts.signal?.throwIfAborted()
    if (!mask) opts.measured?.({ backend: 'direct', spans: 0, screeningMs: 0 })
    let lastYield = performance.now()
    for (const prepared of plans) {
      const { pendingLookupWords, boundaries, hint } = prepared
      const analysesByWord = new Map<string, Analysis[]>()
      for (const word of new Set(pendingLookupWords)) {
        if (performance.now() - lastYield > 10) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
          opts.signal?.throwIfAborted()
          lastYield = performance.now()
        }
        analysesByWord.set(word, analyzeToken(idx, word, boundaries, hint, mask?.(word)))
      }
      // 同形词的语素与候选可分别手改，不能把同一个对象挂到两处。
      const used = new Set<string>()
      prepared.finish((word) => {
        const list = analysesByWord.get(word)!
        if (used.has(word)) return copyAnalyses(list)
        used.add(word)
        return list
      })
    }
  }
  return drafts
}
export async function analyzeSentenceAdaptive<T extends AnalyzableText>(
  project: Project,
  draft: T,
  opts: Options = {}
): Promise<T> {
  await analyzeSentenceBatchAdaptive(project, [draft], opts)
  return draft
}
