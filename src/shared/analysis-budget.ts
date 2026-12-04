/** 分析预算是本机偏好，不写进项目格式。推荐只是保守起点，不代表设备的性能保证。 */
export const ANALYSIS_KEYS = [
  'beam',
  'wordLength',
  'pieces',
  'candidates',
  'virtualForms',
  'searchBatch'
] as const
export type AnalysisKey = (typeof ANALYSIS_KEYS)[number]
export type AnalysisLimits = Record<AnalysisKey, number>
export interface AnalysisHardware {
  logicalCores: number | null
  parallelism: number | null
  memoryGiB: number | null
  freeMemoryGiB: number | null
  source: 'native' | 'browser' | 'unknown'
}
export interface AnalysisPreferences {
  overrides?: Partial<AnalysisLimits>
  approved?: Partial<Record<AnalysisKey, { value: number; hardware: string }>>
}
export interface AnalysisBudgetUpdate {
  key: AnalysisKey | 'all'
  value: number | null
  approval?: { value: number; hardware: string }
}
export function applyAnalysisBudgetUpdate(
  current: unknown,
  update: unknown
): AnalysisPreferences | null {
  if (
    !record(update) ||
    (!ANALYSIS_KEYS.includes(update.key as AnalysisKey) && update.key !== 'all')
  )
    return null
  if (update.key === 'all') return update.value === null ? {} : null
  const key = update.key as AnalysisKey,
    prefs = normalizeAnalysisPreferences(current)
  if (update.value === null) {
    delete prefs.overrides?.[key]
    delete prefs.approved?.[key]
    return prefs
  }
  const value = normalizeAnalysisValue(key, update.value)
  if (value === undefined) return null
  prefs.overrides = { ...prefs.overrides, [key]: value }
  prefs.approved = { ...prefs.approved }
  delete prefs.approved[key]
  if (
    record(update.approval) &&
    update.approval.value === value &&
    typeof update.approval.hardware === 'string' &&
    update.approval.hardware.length <= 256
  )
    prefs.approved[key] = { value, hardware: update.approval.hardware }
  return prefs
}
export const ANALYSIS_RANGES: Record<AnalysisKey, { min: number; max: number; step: number }> = {
  beam: { min: 4, max: 128, step: 4 },
  wordLength: { min: 16, max: 256, step: 8 },
  pieces: { min: 2, max: 32, step: 1 },
  candidates: { min: 4, max: 96, step: 4 },
  virtualForms: { min: 1000, max: 240000, step: 1000 },
  searchBatch: { min: 32, max: 8192, step: 32 }
}
export const LEGACY_ANALYSIS_LIMITS: AnalysisLimits = {
  beam: 16,
  wordLength: 48,
  pieces: 8,
  candidates: 12,
  virtualForms: 60000,
  searchBatch: 256
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
export function normalizeAnalysisValue(key: AnalysisKey, value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const r = ANALYSIS_RANGES[key]
  return Math.max(r.min, Math.min(r.max, r.min + Math.round((value - r.min) / r.step) * r.step))
}
export function normalizeAnalysisPreferences(value: unknown): AnalysisPreferences {
  if (!record(value)) return {}
  const overrides: Partial<AnalysisLimits> = {},
    approved: AnalysisPreferences['approved'] = {}
  for (const key of ANALYSIS_KEYS) {
    const next = normalizeAnalysisValue(
      key,
      record(value.overrides) ? value.overrides[key] : undefined
    )
    if (next === undefined) continue
    overrides[key] = next
    const approval = record(value.approved) ? value.approved[key] : undefined
    if (
      record(approval) &&
      approval.value === next &&
      typeof approval.hardware === 'string' &&
      approval.hardware.length <= 256
    )
      approved[key] = { value: next, hardware: approval.hardware }
  }
  return { overrides, approved }
}
export function normalizeAnalysisHardware(value: unknown): AnalysisHardware {
  const input = record(value) ? value : {}
  const n = (key: string, max: number): number | null =>
    typeof input[key] === 'number' && Number.isFinite(input[key]) && input[key] > 0
      ? Math.min(max, input[key])
      : null
  return {
    logicalCores: n('logicalCores', 4096),
    parallelism: n('parallelism', 4096),
    memoryGiB: n('memoryGiB', 65536),
    freeMemoryGiB: n('freeMemoryGiB', 65536),
    source:
      input.source === 'native' ? 'native' : input.source === 'browser' ? 'browser' : 'unknown'
  }
}
export function analysisHardwareKey(value: AnalysisHardware): string {
  const h = normalizeAnalysisHardware(value)
  // 空闲内存会随别的程序变化，不使已经确认的选择反复失效。
  return JSON.stringify([
    h.source,
    h.logicalCores,
    h.parallelism,
    h.memoryGiB === null ? null : Math.round(h.memoryGiB)
  ])
}
export function recommendAnalysisBudget(value: AnalysisHardware): AnalysisLimits {
  const h = normalizeAnalysisHardware(value),
    cores = Math.min(h.logicalCores ?? 2, h.parallelism ?? h.logicalCores ?? 2),
    ram = h.memoryGiB ?? 4
  if (cores >= 16 && ram >= 24)
    return {
      beam: 32,
      wordLength: 96,
      pieces: 12,
      candidates: 24,
      virtualForms: 100000,
      searchBatch: 1024
    }
  if (cores >= 8 && ram >= 12)
    return {
      beam: 24,
      wordLength: 64,
      pieces: 10,
      candidates: 16,
      virtualForms: 60000,
      searchBatch: 512
    }
  if (cores >= 4 && ram >= 6)
    return {
      beam: 16,
      wordLength: 48,
      pieces: 8,
      candidates: 12,
      virtualForms: 30000,
      searchBatch: 256
    }
  return {
    beam: 8,
    wordLength: 32,
    pieces: 6,
    candidates: 8,
    virtualForms: 15000,
    searchBatch: 128
  }
}
export function resolveAnalysisBudget(
  value: unknown,
  hardware: AnalysisHardware
): { values: AnalysisLimits; recommended: AnalysisLimits; unapproved: AnalysisKey[] } {
  const prefs = normalizeAnalysisPreferences(value),
    recommended = recommendAnalysisBudget(hardware),
    values = { ...recommended },
    unapproved: AnalysisKey[] = [],
    profile = analysisHardwareKey(hardware)
  for (const key of ANALYSIS_KEYS) {
    const next = prefs.overrides?.[key]
    if (next === undefined) continue
    if (
      next > recommended[key] &&
      (prefs.approved?.[key]?.value !== next || prefs.approved[key]?.hardware !== profile)
    ) {
      unapproved.push(key)
      continue
    }
    values[key] = next
  }
  return { values, recommended, unapproved }
}
