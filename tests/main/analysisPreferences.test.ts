import { describe, it, expect } from 'vitest'
import { cpus, totalmem } from 'node:os'
import {
  AnalysisPreferenceStore,
  nativeAnalysisHardware
} from '../../src/main/analysis-preferences'
import type { AnalysisPreferences } from '../../src/shared/analysis-budget'
describe('本机分析偏好的原子字段合并', () => {
  it('实际桌面硬件来自系统逻辑核数及内存，不把GPU或浏览器近似值当真值', () => {
    const h = nativeAnalysisHardware()
    expect(h.source).toBe('native')
    expect(h.logicalCores).toBe(cpus().length)
    expect(h.memoryGiB).toBe(totalmem() / 2 ** 30)
    expect(h.parallelism).toBeGreaterThan(0)
    expect(h.freeMemoryGiB).toBeGreaterThanOrEqual(0)
  })
  it('两窗口调不同项和提交旧整份Prefs不会互相覆盖分析设置', async () => {
    let stored: { locale: string; analysisBudget?: AnalysisPreferences } = { locale: 'en' },
      writes = 0
    const changed: AnalysisPreferences[] = [],
      store = new AnalysisPreferenceStore({
        read: async () => stored,
        write: async (next) => {
          writes++
          await Promise.resolve()
          stored = next
        },
        changed: (value) => changed.push(value)
      })
    await Promise.all([
      store.update({ key: 'beam', value: 24 }),
      store.update({ key: 'virtualForms', value: 50000 })
    ])
    await store.writePrefs({ locale: 'zh', analysisBudget: {} })
    expect(stored).toMatchObject({
      locale: 'zh',
      analysisBudget: { overrides: { beam: 24, virtualForms: 50000 } }
    })
    expect(changed).toHaveLength(2)
    expect(writes).toBe(3)
    await store.update({ key: 'beam', value: null })
    expect(stored.analysisBudget?.overrides).toEqual({ virtualForms: 50000 })
  })
  it('写入失败不广播成功、不阻塞下一次更新；非法值不写盘', async () => {
    let stored: { analysisBudget?: AnalysisPreferences } = {},
      fail = true,
      notified = 0
    const store = new AnalysisPreferenceStore({
      read: async () => stored,
      write: async (next) => {
        if (fail) throw Error('disk')
        stored = next
      },
      changed: () => notified++
    })
    await expect(store.update({ key: 'beam', value: 24 })).rejects.toThrow('disk')
    expect(notified).toBe(0)
    fail = false
    await store.update({ key: 'candidates', value: 16 })
    expect(notified).toBe(1)
    await expect(store.update({ key: 'candidates', value: Infinity })).rejects.toThrow('INVALID')
    expect(notified).toBe(1)
  })
})
