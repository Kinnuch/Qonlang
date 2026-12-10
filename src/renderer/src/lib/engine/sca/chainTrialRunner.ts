import type { RuleProgram } from './parse'
import type { SoundChainSample } from './soundChain'
import { ruleTrialSteps, type ChainTrialReply } from './chainTrials'

/** 规则 / 来源变化时终止旧任务。Worker 不可用时每批最多占用约 6 ms。 */
export function startChainTrials(
  program: RuleProgram,
  done: (samples: SoundChainSample[], limited: boolean) => void
): () => void {
  const samples = new Map<string, SoundChainSample>()
  let active = true,
    worker: Worker | null = null,
    timer: ReturnType<typeof setTimeout> | undefined
  const stop = (): void => {
    active = false
    worker?.terminate()
    clearTimeout(timer)
    clearTimeout(timeout)
  }
  const finish = (limited: boolean): void => {
    if (active) {
      stop()
      done([...samples.values()], limited)
    }
  }
  const timeout = setTimeout(() => finish(true), 6000)
  function fallback(): void {
    worker?.terminate()
    worker = null
    const steps = ruleTrialSteps(program)
    const chunk = (): void => {
      if (!active) return
      const until = performance.now() + 6
      try {
        do {
          const next = steps.next()
          if (next.done) {
            finish(false)
            return
          }
          if (next.value) samples.set(next.value.id, next.value)
        } while (performance.now() < until)
        timer = setTimeout(chunk, 0)
      } catch {
        finish(true)
      }
    }
    timer = setTimeout(chunk, 0)
  }
  try {
    worker = new Worker(new URL('./chainTrialWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<ChainTrialReply>) => {
      if (!active || !worker) return
      if (event.data.kind === 'done') finish(false)
      else samples.set(event.data.sample.id, event.data.sample)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      if (active) fallback()
    }
    worker.postMessage(program)
  } catch {
    fallback()
  }
  return stop
}
