import { readDocumentFiles, type DocumentBatch } from './documentImport'
import type { Id } from './model'

export type DocumentImportMessage =
  | { kind: 'progress'; done: number }
  | { kind: 'complete'; result: DocumentBatch }
  | { kind: 'error'; message: string }

// 在后台逐个读取，避免解析大篇幅 HTML 和内嵌字体时阻塞鼠标、取消和进度条。
self.onmessage = async (event: MessageEvent<{ files: File[]; language: Id | null }>) => {
  const send = (message: DocumentImportMessage): void => self.postMessage(message)
  const { files, language } = event.data
  try {
    const result = await readDocumentFiles(files, language, (done) =>
      send({ kind: 'progress', done })
    )
    send({ kind: 'complete', result })
  } catch (error) {
    send({ kind: 'error', message: String(error) })
  }
}
