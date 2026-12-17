/** 从同一份字段定义生成工具说明与运行时校验，拒绝未声明的字段。 */
import type { Project } from '$lib/core/model'
import type { McpContext, McpToolDef } from './tools'

interface Field<T> {
  schema: Record<string, unknown>
  read: (value: unknown, path: string) => T
}
type Fields = Record<string, Field<unknown>>
type Args<P extends Fields, K extends keyof P> = {
  [T in K]: ReturnType<P[T]['read']>
} & {
  [T in Exclude<keyof P, K>]?: ReturnType<P[T]['read']>
}

export function fail(message: string): never {
  throw new Error(message)
}

export function str(description: string, maxLength = 256, empty = false): Field<string> {
  return {
    schema: { type: 'string', description, minLength: empty ? 0 : 1, maxLength },
    read(value, path) {
      if (typeof value !== 'string' || value.length > maxLength || (!empty && !value.trim()))
        fail(path + ' 应为' + (empty ? '' : '非空') + '文字，最多 ' + maxLength + ' 个字符。')
      return value
    }
  }
}

export function choice<const V extends readonly string[]>(
  description: string,
  values: V
): Field<V[number]> {
  return {
    schema: { type: 'string', description, enum: values },
    read(value, path) {
      if (typeof value !== 'string' || !values.includes(value))
        fail(path + ' 请使用 ' + values.join('、') + '。')
      return value
    }
  }
}

export function integer(description: string, minimum = 0, maximum = 2147483647): Field<number> {
  return {
    schema: { type: 'integer', description, minimum, maximum },
    read(value, path) {
      if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < minimum ||
        value > maximum
      )
        fail(path + ' 应为 ' + minimum + ' 到 ' + maximum + ' 之间的整数。')
      return value
    }
  }
}

export function flag(description: string): Field<boolean> {
  return {
    schema: { type: 'boolean', description },
    read(value, path) {
      if (typeof value !== 'boolean') fail(path + ' 应为 true 或 false。')
      return value
    }
  }
}

export function list<T>(
  description: string,
  item: Field<T>,
  maxItems: number,
  minItems = 1
): Field<T[]> {
  return {
    schema: { type: 'array', description, items: item.schema, minItems, maxItems },
    read(value, path) {
      if (!Array.isArray(value) || value.length < minItems || value.length > maxItems)
        fail(path + ' 需要 ' + minItems + ' 到 ' + maxItems + ' 项。')
      return value.map((v, i) => item.read(v, path + '[' + i + ']'))
    }
  }
}

export function fields<P extends Fields, K extends keyof P & string>(
  description: string,
  props: P,
  required: K[]
): Field<Args<P, K>> {
  const properties = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.schema]))
  return {
    schema: { type: 'object', description, properties, required, additionalProperties: false },
    read(value, path) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path + ' 应为对象。')
      for (const k of required) if (!Object.hasOwn(value, k)) fail(path + ' 缺少 ' + k + '。')
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => {
          if (!Object.hasOwn(props, k)) fail(path + ' 有未知字段 ' + k.slice(0, 64) + '。')
          return [k, props[k].read(v, path + '.' + k)]
        })
      ) as Args<P, K>
    }
  }
}

export function tool<P extends Fields, K extends keyof P & string>(
  name: string,
  description: string,
  props: P,
  required: K[],
  run: (a: Args<P, K>, p: Project, ctx: McpContext) => unknown,
  write = false
): McpToolDef {
  const input = fields(description, props, required)
  return {
    name,
    description,
    inputSchema: input.schema,
    ...(write ? { write: true } : {}),
    run(args, ctx) {
      const project = ctx.project()
      const result = run(input.read(args, '参数'), project, ctx)
      if (write) return result
      // 只读结果可能含受 Svelte 代理的分词或文档数据。限量后再脱离原工程引用。
      const plain = JSON.stringify(result)
      if (plain.length > 240000) fail('返回内容过长，请缩小查询范围或降低 limit、candidateLimit。')
      return JSON.parse(plain)
    }
  }
}

export function byId<T extends { id: string }>(items: readonly T[], id: string, what: string): T {
  let hit: T | undefined
  for (const item of items)
    if (item.id === id) {
      if (hit) fail(what + ' ID 重复，无法唯一定位。')
      hit = item
    }
  return hit ?? fail('找不到' + what + '，请核对 ID ' + id + '。')
}

export const paging = {
  offset: integer('起始下标，从 0 开始。'),
  limit: integer('每次返回的条数，默认 20。', 1, 50)
}
export interface Page<T> {
  total: number
  offset: number
  nextOffset: number | null
  items: T[]
}

export function page<T>(
  items: readonly T[],
  { offset = 0, limit = 20 }: { offset?: number; limit?: number }
): Page<T> {
  const next = offset + limit
  return {
    total: items.length,
    offset,
    nextOffset: next < items.length ? next : null,
    items: items.slice(offset, next)
  }
}

export function clip(value: string, max = 512): string {
  return value.length > max ? value.slice(0, max) + '…' : value
}
