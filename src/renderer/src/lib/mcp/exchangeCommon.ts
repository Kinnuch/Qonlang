import type { McpContext } from './tools'
import type { Language, Project } from '$lib/core/model'
export type Args = Record<string, unknown>
export const targets = ['lexemes', 'morphemes', 'sentences', 'phrasebook', 'docs'] as const
export type Target = (typeof targets)[number]
export const targetField = {
  type: 'string',
  enum: targets,
  description: '词条、语素、例句、短语或文档。'
}
export const languageField = {
  type: 'string',
  description: '语言 id、全名或缩写。省略时使用当前语言，只有一门语言时使用该语言。'
}
export const pageFields = {
  offset: { type: 'integer', minimum: 0, description: '从第几条开始，起点为 0。' },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 100,
    description: '最多取几条，默认 20，最多 100。'
  }
}

export function schema(properties: Args, required: string[] = []): Args {
  return { type: 'object', properties, required, additionalProperties: false }
}

export function choice<T extends string>(value: unknown, options: readonly T[], key: string): T {
  if (typeof value !== 'string' || !options.includes(value as T))
    throw new Error('请将 ' + key + ' 设为以下选项之一：' + options.join('、'))
  return value as T
}
export function integer(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  key: string
): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error('参数 ' + key + ' 应为 ' + min + ' 到 ' + max + ' 之间的整数。')
  return value
}
export function page<T>(
  items: T[],
  args: Args,
  max = 100,
  size = 20
): { total: number; offset: number; nextOffset: number | null; items: T[] } {
  const offset = integer(args.offset, 0, 0, Number.MAX_SAFE_INTEGER, 'offset')
  const limit = integer(args.limit, size, 1, max, 'limit')
  return {
    total: items.length,
    offset,
    nextOffset: offset + limit < items.length ? offset + limit : null,
    items: items.slice(offset, offset + limit)
  }
}
export function languageOf(p: Project, ctx: McpContext, args: Args): Language {
  const id =
    args.languageId === undefined
      ? (ctx.currentLanguageId() ?? (p.languages.length === 1 ? p.languages[0].id : ''))
      : args.languageId
  if (typeof id !== 'string' || !id.trim()) throw new Error('请指定目标语言的 languageId。')
  const exact = p.languages.find((l) => l.id === id)
  if (exact) return exact
  const key = id.trim().toLowerCase()
  const hits = p.languages.filter(
    (l) => l.name.trim().toLowerCase() === key || l.abbr.trim().toLowerCase() === key
  )
  if (hits.length !== 1) throw new Error('找不到唯一对应的语言，请核对 languageId。')
  return hits[0]
}
export function short(text: string, length = 200): string {
  return text.length > length ? text.slice(0, length) + '…' : text
}
