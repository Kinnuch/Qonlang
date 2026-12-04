import { cpus, availableParallelism, totalmem, freemem } from 'node:os'
import {
  applyAnalysisBudgetUpdate,
  normalizeAnalysisPreferences,
  type AnalysisHardware,
  type AnalysisPreferences
} from '../shared/analysis-budget'
export function nativeAnalysisHardware(): AnalysisHardware {
  return {
    source: 'native',
    logicalCores: cpus().length || null,
    parallelism: availableParallelism(),
    memoryGiB: totalmem() / 2 ** 30,
    freeMemoryGiB: freemem() / 2 ** 30
  }
}
/** 专用字段逐项合并；其它窗口提交旧的整份偏好也不能覆盖已确认的分析设置。 */
export class AnalysisPreferenceStore<T extends { analysisBudget?: AnalysisPreferences }> {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(
    private io: {
      read: () => Promise<T>
      write: (value: T) => Promise<void>
      changed: (value: AnalysisPreferences) => void
    }
  ) {}
  private run<R>(task: () => Promise<R>): Promise<R> {
    const result = this.queue.catch(() => {}).then(task)
    this.queue = result
    return result
  }
  writePrefs(value: T): Promise<void> {
    return this.run(async () => {
      const current = await this.io.read()
      await this.io.write({
        ...value,
        analysisBudget: normalizeAnalysisPreferences(current.analysisBudget)
      })
    })
  }
  update(value: unknown): Promise<AnalysisPreferences> {
    return this.run(async () => {
      const current = await this.io.read(),
        next = applyAnalysisBudgetUpdate(current.analysisBudget, value)
      if (!next) throw Error('INVALID_ANALYSIS_PREFERENCES')
      await this.io.write({ ...current, analysisBudget: next })
      this.io.changed(next)
      return next
    })
  }
}
