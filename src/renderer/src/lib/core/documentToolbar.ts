import type { TableAction, TableOptions } from './documentTable'
export type { TableAction, TableOptions } from './documentTable'

export const DOCUMENT_TOOLS = [
  'heading',
  'bold',
  'italic',
  'sup',
  'sub',
  'font',
  'size',
  'color',
  'background',
  'ul',
  'ol',
  'code',
  'table',
  'image',
  'formula',
  'link',
  'embed',
  'anchor',
  'bookmark',
  'footnote',
  'sidenote'
] as const

export type DocumentTool = (typeof DOCUMENT_TOOLS)[number]
type Standalone =
  | 'bold'
  | 'italic'
  | 'sup'
  | 'sub'
  | 'ul'
  | 'ol'
  | 'code'
  | 'link'
  | 'embed'
  | 'anchor'
  | 'bookmark'
  | 'footnote'
  | 'sidenote'
export type DocumentCommand =
  | { [K in Standalone]: { kind: K } }[Standalone]
  | { kind: 'heading'; level: number }
  | { kind: 'size'; value: number }
  | { kind: 'font' | 'color' | 'background' | 'formula'; value: string }
  | { kind: 'url'; url: string; text?: string }
  | { kind: 'image'; file: File }
  | ({ kind: 'table' } & TableOptions)
  | { kind: 'tableEdit'; action: TableAction }

export interface DocumentToolbarPrefs {
  order: string[]
  hidden: string[]
}

function known(keys: unknown): DocumentTool[] {
  if (!Array.isArray(keys)) return []
  return keys.filter((key): key is DocumentTool => DOCUMENT_TOOLS.some((item) => key === item))
}

// 旧偏好里还没有的工具排在最后。隐藏只影响按钮，原有文档的解析和显示不受影响。
export function documentTools(prefs?: DocumentToolbarPrefs, showHidden = false): DocumentTool[] {
  const order = new Set([...known(prefs?.order), ...DOCUMENT_TOOLS])
  if (!showHidden) for (const key of known(prefs?.hidden)) order.delete(key)
  return [...order]
}

export function documentWebUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

// 只接收单个字体家族名。样式由编辑器生成，不接收自定义 CSS 声明。
export function documentFontName(raw: string): boolean {
  const name = raw.trim()
  return !!name && name.length <= 128 && /^[\p{L}\p{N}\p{M}\p{Zs}_.+-]+$/u.test(name)
}
