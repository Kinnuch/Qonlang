import type { Lexeme } from './model'

export type LexemeRecording = NonNullable<Lexeme['recording']>

const types = new Map([
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
  ['m4a', 'audio/mp4'],
  ['ogg', 'audio/ogg'],
  ['opus', 'audio/ogg'],
  ['webm', 'audio/webm'],
  ['flac', 'audio/flac']
])

export const recordingAccept = [...types.keys()].map((suffix) => '.' + suffix).join(',')

export function recordingMime(name: string): string | undefined {
  const suffix = /\.([^.]+)$/.exec(name)?.[1]
  return suffix ? types.get(suffix.toLowerCase()) : undefined
}

/** 只接受内嵌音频；工程里的任意 URL 或本机路径都不能拿来请求媒体。 */
export function isLexemeAudioSource(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const comma = value.indexOf(',')
  return (
    comma > 0 &&
    /^data:audio\/(?:mpeg|wav|mp4|ogg|webm|flac);base64$/i.test(value.slice(0, comma)) &&
    (value.length - comma - 1) % 4 === 0 &&
    /^[a-z0-9+/]+={0,2}$/i.test(value.slice(comma + 1))
  )
}
export function isLexemeRecording(value: unknown): value is LexemeRecording {
  if (!value || typeof value !== 'object') return false
  const recording = value as Partial<LexemeRecording>
  return (
    typeof recording.name === 'string' &&
    !!recording.name.trim() &&
    !/^data:/i.test(recording.name) &&
    isLexemeAudioSource(recording.dataUrl)
  )
}

/** 上传时先让本机解码器读到首帧；格式错误或不支持时不替换之前的录音。 */
export async function readLexemeAudio(file: File, signal: AbortSignal): Promise<LexemeRecording> {
  signal.throwIfAborted()
  const mime = recordingMime(file.name)
  if (!mime || !file.size) throw Error('audio format')
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const cancel = (): void => reader.abort()
    signal.addEventListener('abort', cancel, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', cancel)
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(reader.error ?? Error('audio file'))
    }
    reader.readAsDataURL(file.slice(0, file.size, mime))
  })
  signal.throwIfAborted()
  const audio = new Audio()
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (): void => reject(Error('audio decode'))
      const finish = (): void => resolve()
      const timer = setTimeout(() => abort(), 15000)
      const clean = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
      }
      const abort = (): void => {
        clean()
        fail()
      }
      signal.addEventListener('abort', abort, { once: true })
      audio.onloadeddata = () => {
        clean()
        finish()
      }
      audio.onerror = abort
      audio.preload = 'auto'
      audio.src = dataUrl
    })
  } finally {
    audio.onloadeddata = null
    audio.onerror = null
    audio.removeAttribute('src')
    audio.load()
  }
  return { name: file.name, dataUrl }
}
