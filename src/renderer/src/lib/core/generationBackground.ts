import type { GenerationReply } from './generationJob'

export type GenerationWorkerPort = Pick<
  Worker,
  'onmessage' | 'onerror' | 'onmessageerror' | 'postMessage' | 'terminate'
>
export interface GenerationTask {
  result: Promise<Extract<GenerationReply, { kind: 'result' }> | null>
  cancel: () => void
}
/** 独立任务独立线程；取消/卸载直接终止CPU计算。失败可重试，绝不偷偷回主线程做大计算。 */
export function generateInBackground(
  json: string,
  makeWorker: () => GenerationWorkerPort = () =>
    new Worker(new URL('./generationWorker.ts', import.meta.url), { type: 'module' }),
  timeoutMs = 120000
): GenerationTask {
  let worker: GenerationWorkerPort | undefined,
    done = false
  let resolve!: (value: Extract<GenerationReply, { kind: 'result' }> | null) => void,
    reject!: (error: Error) => void
  const result = new Promise<Extract<GenerationReply, { kind: 'result' }> | null>((yes, no) => {
    resolve = yes
    reject = no
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const cleanup = (): void => {
    clearTimeout(timer)
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
      worker = undefined
    }
  }
  const finish = (reply?: GenerationReply): void => {
    if (done) return
    done = true
    cleanup()
    if (!reply) resolve(null)
    else if (reply.kind === 'result') resolve(reply)
    else reject(new Error('generation-worker'))
  }
  // 先让界面画出运行状态和取消按钮；此时用户取消无需创建线程。
  timer = setTimeout(() => {
    if (done) return
    try {
      worker = makeWorker()
      worker.onmessage = (event: MessageEvent<GenerationReply>) =>
        finish(
          event.data?.kind === 'result' || event.data?.kind === 'error'
            ? event.data
            : { kind: 'error' }
        )
      worker.onerror = (event) => {
        event.preventDefault()
        finish({ kind: 'error' })
      }
      worker.onmessageerror = () => finish({ kind: 'error' })
      timer = setTimeout(() => finish({ kind: 'error' }), timeoutMs)
      worker.postMessage({ json })
    } catch {
      finish({ kind: 'error' })
    }
  }, 0)
  return { result, cancel: () => finish() }
}
