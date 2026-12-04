import { createWriteStream } from 'node:fs'
import { Transform } from 'node:stream'
import { on } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { net, type WebContents } from 'electron'

const active = new Map<string, { owner: number; controller: AbortController }>()

export function cancelDownload(key: string, owner: number): boolean {
  const task = active.get(key)
  if (!task || task.owner !== owner) return false
  task.controller.abort()
  return true
}

export async function runDownload<T extends { ok: boolean }>(
  key: string,
  owner: WebContents,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T | { ok: false; cancelled?: boolean; error?: string }> {
  if (active.has(key)) return { ok: false, error: 'DOWNLOAD_IN_PROGRESS' }
  const controller = new AbortController()
  const abort = (): void => controller.abort()
  active.set(key, { owner: owner.id, controller })
  owner.once('destroyed', abort)
  try {
    const value = await run(controller.signal)
    return controller.signal.aborted ? { ok: false, cancelled: true } : value
  } catch (error) {
    return controller.signal.aborted
      ? { ok: false, cancelled: true }
      : { ok: false, error: String(error) }
  } finally {
    owner.removeListener('destroyed', abort)
    active.delete(key)
  }
}

/** 元数据请求由更新器共用；取消当前等待不会启动后续的安装包下载。 */
export function waitForUpdateCheck<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export async function downloadTo(
  url: string,
  dest: string,
  onProgress: (received: number, total: number) => void,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted()
  const request = net.request({ url, redirect: 'manual' })
  const abort = (): void => request.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    const stream = await new Promise<Electron.IncomingMessage>((resolve, reject) => {
      let redirects = 0
      request.on('redirect', () => {
        if (++redirects <= 8) request.followRedirect()
        else {
          reject(new Error('too many redirects'))
          request.abort()
        }
      })
      request.once('error', reject)
      request.once('abort', () => reject(signal.reason ?? new Error('Request aborted')))
      request.once('response', resolve)
      request.end()
    })
    if (stream.statusCode !== 200) {
      request.abort()
      throw new Error('HTTP ' + stream.statusCode)
    }
    signal.throwIfAborted()
    const total = Number(stream.headers['content-length'] ?? 0)
    let received = 0
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length
        onProgress(received, total)
        done(null, chunk)
      }
    })
    // Electron IncomingMessage 只发布事件。把数据事件转为可终止的迭代器，pipeline 等文件关闭后才清理临时文件。
    const connection = new AbortController()
    const transferSignal = AbortSignal.any([signal, connection.signal])
    const chunks = on(stream, 'data', { close: ['end'], signal: transferSignal })
    const interrupted = (): void => connection.abort(new Error('Download interrupted'))
    stream.once('aborted', interrupted)
    try {
      async function* bytes(): AsyncGenerator<Buffer> {
        for await (const [chunk] of chunks) yield chunk as Buffer
      }
      await pipeline(bytes(), progress, createWriteStream(dest), { signal: transferSignal })
    } finally {
      stream.removeListener('aborted', interrupted)
      await chunks.return?.()
    }
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
