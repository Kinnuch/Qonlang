/** 工具参数与 JSON Schema 共用一份约束。客户端可以绕过 Schema，调用时再检查一遍。 */
import type { Language, Lexeme, Project } from '$lib/core/model'
import { checkVersion } from './recordChanges'
import type { McpContext, McpToolDef } from './tools'

interface Field<T> {
  schema: Record<string, unknown>
  read: (value: unknown, key: string) => T
}

export function stringField(description: string, maxLength = 160): Field<string> {
  return {
    schema: { type: 'string', description, minLength: 1, maxLength },
    read(value, key) {
      if (value === undefined) return ''
      if (typeof value !== 'string' || !value.trim() || value.length > maxLength)
        throw new Error(`参数 ${key} 需要 1 至 ${maxLength} 个字符，不能全是空白。`)
      return value
    }
  }
}

export function choice<const T extends string>(description: string, values: T[]): Field<T> {
  return {
    schema: { type: 'string', description, enum: values, default: values[0] },
    read(value, key) {
      if (value === undefined) return values[0]
      const match = values.find((item) => item === value)
      if (!match) throw new Error(`参数 ${key} 只能是 ${values.join('、')}。`)
      return match
    }
  }
}

export function flag(description: string, fallback = false): Field<boolean> {
  return {
    schema: { type: 'boolean', description, default: fallback },
    read(value, key) {
      if (value === undefined) return fallback
      if (typeof value !== 'boolean') throw new Error(`参数 ${key} 需要布尔值。`)
      return value
    }
  }
}

export function integer(
  description: string,
  minimum: number,
  maximum: number,
  fallback: number
): Field<number>
export function integer(
  description: string,
  minimum: number,
  maximum: number
): Field<number | undefined>
export function integer(
  description: string,
  minimum: number,
  maximum: number,
  fallback?: number
): Field<number | undefined> {
  return {
    schema: {
      type: 'integer',
      description,
      minimum,
      maximum,
      ...(fallback === undefined ? {} : { default: fallback })
    },
    read(value, key) {
      if (value === undefined) return fallback
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < minimum ||
        value > maximum
      )
        throw new Error(`参数 ${key} 需要 ${minimum} 至 ${maximum} 之间的整数。`)
      return value
    }
  }
}

export function list(
  description: string,
  maxItems: number,
  maxLength = 160,
  uniqueItems = false
): Field<string[]> {
  const item = stringField('文字', maxLength)
  return {
    schema: { type: 'array', description, items: item.schema, minItems: 1, maxItems, uniqueItems },
    read(value, key) {
      if (value === undefined) return []
      if (!Array.isArray(value) || !value.length || value.length > maxItems)
        throw new Error(`参数 ${key} 需要 1 至 ${maxItems} 项。`)
      const rows = Array.from(value, (v, i) => {
        if (v === undefined) throw new Error(`参数 ${key} 中有空项。`)
        return item.read(v, `${key}[${i}]`)
      })
      if (uniqueItems && new Set(rows).size !== rows.length)
        throw new Error(`参数 ${key} 中有重复项。`)
      return rows
    }
  }
}

type Fields = Record<string, Field<unknown>>
type Values<F extends Fields> = { [K in keyof F]: ReturnType<F[K]['read']> }

export function engineTool<F extends Fields>(
  name: string,
  description: string,
  fields: F,
  required: (keyof F & string)[],
  run: (args: Values<F>, ctx: McpContext, p: Project) => Record<string, unknown>,
  mode: 'read' | 'preview' | 'write' = 'read'
): McpToolDef {
  const write = mode === 'write'
  const properties = Object.fromEntries(Object.entries(fields).map(([key, f]) => [key, f.schema]))
  if (mode !== 'read') {
    properties.projectId = stringField('可选，核对预览时的项目 id', 4096).schema
    properties.revision = stringField('可选，核对预览时的项目版本，防止覆盖后续更改', 4096).schema
  }
  return {
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    ...(write ? { write } : {}),
    run(args, ctx) {
      const project = ctx.project()
      for (const key of Object.keys(args))
        if (!Object.hasOwn(properties, key)) throw new Error(`未知参数 ${key}。`)
      for (const key of required)
        if (!Object.hasOwn(args, key) || args[key] === undefined)
          throw new Error(`缺少参数 ${key}。`)
      const values = Object.fromEntries(
        Object.entries(fields).map(([key, f]) => [
          key,
          f.read(Object.hasOwn(args, key) ? args[key] : undefined, key)
        ])
      ) as Values<F>
      if (write && project.meta.readOnly) throw new Error('只读项目不能写入。')
      if (mode !== 'read') checkVersion(args, project, ctx)
      const result = run(values, ctx, project)
      return mode === 'read'
        ? result
        : {
            ...result,
            projectId: project.meta.id,
            revision: ctx.revision?.() ?? project.meta.updatedAt
          }
    }
  }
}

/** 输出预算在写入前检查，避免已经写入又向调用方报告失败。 */
export function bounded<T>(result: T): T {
  if (JSON.stringify(result).length > 320000)
    throw new Error('结果过长，请减少一次处理的输入数量或缩小范围。')
  return result
}

export const languageId = stringField('语言 id，省略时采用当前语言或项目中唯一的语言')
export const words = list('按顺序处理的词，每个词最多 160 个字符', 50)
export const lexemeIds = list('这门语言的词条 id，不能重复', 50, 160, true)
export const offset = integer('从第几项开始，首项为 0', 0, 10000000, 0)
export const limit = integer('最多返回多少项', 1, 100, 30)

export function language(p: Project, ctx: McpContext, id: string): Language {
  const selected = id || ctx.currentLanguageId()
  const lang =
    p.languages.find((l) => l.id === selected) ??
    (!id && p.languages.length === 1 ? p.languages[0] : null)
  if (!lang) throw new Error(id ? `没有这门语言：${id}。` : '请用 languageId 指定语言。')
  return lang
}

export function byId<T extends { id: string }>(rows: T[], id: string, kind: string): T {
  const row = rows.find((item) => item.id === id)
  if (!row) throw new Error(`找不到${kind}：${id}。`)
  return row
}

export function entries(p: Project, lang: Language, ids: string[]): Lexeme[] {
  const index = new Map(p.lexemes.filter((l) => l.languageId === lang.id).map((l) => [l.id, l]))
  return ids.map((id) => {
    const word = index.get(id)
    if (!word) throw new Error(`这门语言中没有词条：${id}。`)
    return word
  })
}
