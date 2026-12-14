/** 仅限本机的分析设置。读取时只公开密钥是否存在。 */
export interface ExternalOptions {
  enabled: boolean
  endpoint: string
  model: string
  weight: number
  hasKey: boolean
}
export const defaultExternalOptions: ExternalOptions = {
  enabled: false,
  endpoint: '',
  model: '',
  weight: 50,
  hasKey: false
}
export type ExternalUpdate = Omit<ExternalOptions, 'hasKey'> & { key?: string }
export interface ExternalInput {
  text: string
  words: {
    surface: string
    candidates: { forms: string[]; glosses: string[] }[]
  }[]
}
export type ExternalResult =
  { status: 'ok'; answer: unknown; weight: number } | { status: 'off' | 'cancelled' | 'failed' }
export interface ExternalAPI {
  read(): Promise<ExternalOptions>
  save(settings: ExternalUpdate): Promise<ExternalOptions>
  run(id: string, input: ExternalInput): Promise<ExternalResult>
  cancel(id: string): Promise<void> | void
}
export function validEndpoint(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.username || url.password || url.hash || url.search || !url.hostname) return false
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
  } catch {
    return false
  }
}
