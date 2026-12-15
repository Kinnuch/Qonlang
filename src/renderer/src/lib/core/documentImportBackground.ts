import { readDocumentFiles, type DocumentBatch } from './documentImport'
import type { DocumentImportMessage } from './documentImportWorker'
import type { Id } from './model'

export async function importDocumentBatch(
  files: File[],
  language: Id | null,
  signal: AbortSignal,
  report: (done: number) => void
): Promise<DocumentBatch> {
  signal.throwIfAborted()
  let worker: Worker
  let done = 0
  const progress = (n: number): void => {
    if (n > done && !signal.aborted) {
      done = n
      report(n)
    }
  }
  const fallback = (): Promise<DocumentBatch> =>
    readDocumentFiles(files, language, progress, signal)
  try {
    worker = new Worker(new URL('./documentImportWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    return fallback()
  }
  try {
    return await new Promise<DocumentBatch>((resolve, reject) => {
      const stop = (): void => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
      const fail = (): void => {
        worker.terminate()
        signal.removeEventListener('abort', stop)
        resolve(fallback())
      }
      worker.onerror = (event) => {
        event.preventDefault()
        fail()
      }
      worker.onmessageerror = fail
      worker.onmessage = (event: MessageEvent<DocumentImportMessage>) => {
        const data = event.data
        if (data.kind === 'progress') {
          progress(data.done)
          return
        }
        signal.removeEventListener('abort', stop)
        if (data.kind === 'complete') resolve(data.result)
        else reject(new Error(data.message))
      }
      try {
        worker.postMessage({ files, language })
      } catch {
        fail()
      }
    })
  } finally {
    worker.terminate()
  }
}
