import { describe, it, expect, afterEach } from 'vitest'
import {
  ANALYSIS_KEYS,
  LEGACY_ANALYSIS_LIMITS,
  analysisHardwareKey,
  applyAnalysisBudgetUpdate,
  recommendAnalysisBudget,
  resolveAnalysisBudget,
  normalizeAnalysisHardware,
  configureAnalysisBudget,
  analysisLimits,
  scanAnalysisBatches
} from '$lib/core/analysisBudget'
const hardware = (cores: number, memory: number) =>
  normalizeAnalysisHardware({
    source: 'native',
    logicalCores: cores,
    parallelism: cores,
    memoryGiB: memory,
    freeMemoryGiB: memory / 2
  })
afterEach(() => configureAnalysisBudget(LEGACY_ANALYSIS_LIMITS))
describe('本机推荐与明确确认的预算', () => {
  it('按真实能力分档，缺失资料使用保守推荐而不虚构内存', () => {
    const low = recommendAnalysisBudget(hardware(2, 4)),
      high = recommendAnalysisBudget(hardware(16, 32))
    expect(ANALYSIS_KEYS.every((key) => low[key] < high[key])).toBe(true)
    expect(normalizeAnalysisHardware({ logicalCores: NaN, memoryGiB: -1 }).memoryGiB).toBeNull()
    expect(recommendAnalysisBudget(normalizeAnalysisHardware(null))).toEqual(low)
    expect(recommendAnalysisBudget({ ...hardware(64, 64), parallelism: 2 })).toEqual(low)
  })
  it('未配置默认自动；高值逐项精确确认，改值或换硬件后不得沿用旧许可', () => {
    const h = hardware(4, 8),
      recommended = recommendAnalysisBudget(h),
      value = recommended.beam + 4
    let prefs = applyAnalysisBudgetUpdate({}, { key: 'beam', value })!
    expect(resolveAnalysisBudget(prefs, h).values.beam).toBe(recommended.beam)
    expect(resolveAnalysisBudget(prefs, h).unapproved).toEqual(['beam'])
    prefs = applyAnalysisBudgetUpdate(prefs, {
      key: 'beam',
      value,
      approval: { value, hardware: analysisHardwareKey(h) }
    })!
    expect(resolveAnalysisBudget(prefs, h).values.beam).toBe(value)
    expect(resolveAnalysisBudget(prefs, { ...h, freeMemoryGiB: 1 }).values.beam).toBe(value)
    expect(resolveAnalysisBudget(prefs, hardware(2, 4)).values.beam).toBe(
      recommendAnalysisBudget(hardware(2, 4)).beam
    )
    prefs = applyAnalysisBudgetUpdate(prefs, { key: 'beam', value: value + 4 })!
    expect(resolveAnalysisBudget(prefs, h).unapproved).toEqual(['beam'])
  })
  it('低值无需超额许可，逐项和全部恢复自动，非法数字不能进入运行预算', () => {
    const h = hardware(16, 32),
      prefs = applyAnalysisBudgetUpdate({}, { key: 'beam', value: 8 })!
    expect(resolveAnalysisBudget(prefs, h).values.beam).toBe(8)
    expect(
      resolveAnalysisBudget(applyAnalysisBudgetUpdate(prefs, { key: 'beam', value: null }), h)
        .values
    ).toEqual(recommendAnalysisBudget(h))
    expect(applyAnalysisBudgetUpdate(prefs, { key: 'all', value: null })).toEqual({})
    expect(applyAnalysisBudgetUpdate(prefs, { key: 'beam', value: NaN })).toBeNull()
    expect(applyAnalysisBudgetUpdate(prefs, { key: 'unknown', value: 4 })).toBeNull()
  })
  it('运行配置只在值变化时失效，不能通过可变引用偷偷修改', () => {
    expect(configureAnalysisBudget({ ...LEGACY_ANALYSIS_LIMITS, beam: 24 })).toBe(true)
    expect(Object.isFrozen(analysisLimits())).toBe(true)
    expect(configureAnalysisBudget({ ...LEGACY_ANALYSIS_LIMITS, beam: 24 })).toBe(false)
  })
})
describe('完整检索的可调时间片', () => {
  it('批次改变实际让出次数，末尾匹配与全量结果不截断', async () => {
    const items = Array.from({ length: 10001 }, (_, i) => i)
    let small = 0,
      large = 0
    const a = await scanAnalysisBatches(items, (i) => i % 100 === 0, {
      batchSize: 32,
      yield: async () => {
        small++
      }
    })
    const b = await scanAnalysisBatches(items, (i) => i % 100 === 0, {
      batchSize: 512,
      yield: async () => {
        large++
      }
    })
    expect(a).toEqual(b)
    expect(a?.at(-1)).toBe(10000)
    expect(small).toBe(312)
    expect(large).toBe(19)
  })
  it('新查询取消旧扫描，不发布半截结果；空表和非法批次正常终止', async () => {
    const controller = new AbortController()
    let checked = 0
    const result = await scanAnalysisBatches(
      [1, 2, 3, 4],
      () => {
        checked++
        return true
      },
      { batchSize: 2, signal: controller.signal, yield: async () => controller.abort() }
    )
    expect(result).toBeNull()
    expect(checked).toBe(2)
    expect(await scanAnalysisBatches([], () => true, { batchSize: NaN })).toEqual([])
    expect(await scanAnalysisBatches([1], () => true, { batchSize: NaN })).toEqual([1])
  })
})
