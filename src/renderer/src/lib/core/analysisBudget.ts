import {
  ANALYSIS_KEYS,
  LEGACY_ANALYSIS_LIMITS,
  normalizeAnalysisValue,
  type AnalysisLimits
} from '../../../../shared/analysis-budget'
export * from '../../../../shared/analysis-budget'
let values: AnalysisLimits = Object.freeze({ ...LEGACY_ANALYSIS_LIMITS }),
  revision = 0
export function analysisLimits(): Readonly<AnalysisLimits> {
  return values
}
export function analysisBudgetRevision(): number {
  return revision
}
export function configureAnalysisBudget(next: AnalysisLimits): boolean {
  const normalized = { ...values }
  for (const key of ANALYSIS_KEYS)
    normalized[key] = normalizeAnalysisValue(key, next[key]) ?? values[key]
  if (ANALYSIS_KEYS.every((key) => normalized[key] === values[key])) return false
  values = Object.freeze(normalized)
  revision++
  return true
}
/** 完整查询分批让出事件循环，不截断命中；取消后的旧结果不发布。 */
export async function scanAnalysisBatches<T>(
  items: readonly T[],
  test: (item: T) => boolean,
  options: {
    batchSize: number
    signal?: AbortSignal
    progress?: (done: number) => void
    yield?: () => Promise<void>
  }
): Promise<T[] | null> {
  const batch = Number.isFinite(options.batchSize)
      ? Math.max(1, Math.floor(options.batchSize))
      : LEGACY_ANALYSIS_LIMITS.searchBatch,
    out: T[] = []
  const yieldNow = options.yield ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
  for (let from = 0; from < items.length; from += batch) {
    if (options.signal?.aborted) return null
    const end = Math.min(items.length, from + batch)
    for (let i = from; i < end; i++) if (test(items[i])) out.push(items[i])
    options.progress?.(end)
    if (end < items.length) await yieldNow()
  }
  return options.signal?.aborted ? null : out
}
