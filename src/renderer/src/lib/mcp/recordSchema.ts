import model from './modelSchema.json'
import { newId } from '$lib/core/factory'

export type Obj = Record<string, unknown>
export type Field = {
  $ref?: string
  type?: string
  description?: string
  const?: unknown
  enum?: unknown[]
  anyOf?: Field[]
  properties?: Record<string, Field>
  required?: string[]
  additionalProperties?: Field | boolean
  items?: Field
  prefixItems?: Field[]
  propertyNames?: Field
}
const types = model as unknown as Record<string, Field>
export function shape(name: string): Field {
  if (!Object.hasOwn(types, name)) throw Error('未知模型类型：' + name)
  return types[name]
}
export function fieldType(f: Field): Field {
  return f.$ref ? shape(f.$ref.slice(8)) : f
}
export function recordSchema(name: string): Obj {
  const defs: Record<string, Field> = {}
  function collect(f: Field): void {
    if (f.$ref) {
      const key = f.$ref.slice(8)
      if (!Object.hasOwn(defs, key)) {
        defs[key] = shape(key)
        collect(defs[key])
      }
    } else {
      for (const sub of [
        ...Object.values(f.properties ?? {}),
        ...(f.anyOf ?? []),
        ...(f.prefixItems ?? [])
      ])
        collect(sub)
      if (f.items) collect(f.items)
      if (typeof f.additionalProperties === 'object') collect(f.additionalProperties)
    }
  }
  const root = shape(name)
  collect(root)
  return { ...root, $defs: defs }
}
export function isObj(v: unknown): v is Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}
export function object(v: unknown, label: string): Obj {
  if (!isObj(v)) throw Error(label + ' 必须为对象')
  return v
}
export function safeKey(key: string): void {
  if (['__proto__', 'constructor', 'prototype'].includes(key) || key.includes('\0'))
    throw Error('不支持的字段名：' + key)
}
export function safeInput(v: unknown, depth = 0): void {
  if (depth > 40) throw Error('输入嵌套过深')
  if (Array.isArray(v)) for (const item of v) safeInput(item, depth + 1)
  else if (v && typeof v === 'object') {
    for (const [key, value] of Object.entries(object(v, '参数'))) {
      safeKey(key)
      safeInput(value, depth + 1)
    }
  } else if (
    (v !== null && !['boolean', 'string', 'number'].includes(typeof v)) ||
    (typeof v === 'number' && !Number.isFinite(v))
  )
    throw Error('参数必须是有效 JSON')
}
export function text(value: unknown, key: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096)
    throw Error('请提供有效的 ' + key)
  return value.trim()
}
export function integer(v: unknown, fallback: number, max: number, min = 0): number {
  if (v === undefined) return fallback
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
    throw Error('请输入 ' + min + ' 到 ' + max + ' 之间的整数')
  return v
}
export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}
export function schema(properties: Obj, required: string[] = []): Obj {
  return { type: 'object', properties, required, additionalProperties: false }
}
export function stringField(description: string): Obj {
  return { type: 'string', description }
}
export function strictKeys(data: Obj, allowed: string[], path = '参数'): void {
  for (const key of Object.keys(data))
    if (!allowed.includes(key)) throw Error(path + ' 不支持字段 ' + key)
}

// 对象递归合并，数组整体替换。不同生成器类型之间不混入旧分支独有的字段。
export function mergeFields(base: Obj, patch: Obj): Obj {
  const next = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    safeKey(key)
    const previous = base[key]
    next[key] =
      isObj(previous) &&
      isObj(value) &&
      (!('kind' in value) || !('kind' in previous) || previous.kind === value.kind)
        ? mergeFields(previous, value)
        : value
  }
  return next
}
const autoId = new Set([
  'LanguageStage',
  'Phoneme',
  'PhonemeClass',
  'SoundFeature',
  'Orthography',
  'Script',
  'Glyph',
  'GlyphComponent',
  'Dialect',
  'Tone',
  'PitchPattern',
  'CategoryValue',
  'Sense',
  'LexemeImage',
  'ParadigmVariant',
  'MorphStep',
  'EtymologyStage',
  'ExportTemplate',
  'TabGroup',
  'GlyphEditorPreset',
  'ToneVariant',
  'TonePhoneme',
  'ToneSandhiRule',
  'ToneConstraint',
  'WordTonePattern',
  'SyllableClusterSplit'
])
// 只对明确属于记录本身的 ID 补值，词源中的 id 等引用字段绝不能凭空生成。
export function validateField(f: Field, v: unknown, path: string, fill = false): void {
  const typeName = f.$ref?.slice(8)
  const rule = fieldType(f)
  if (Object.hasOwn(rule, 'const')) {
    if (v !== rule.const) throw Error(path + ' 应为 ' + String(rule.const))
    return
  }
  if (rule.enum) {
    if (!rule.enum.includes(v)) throw Error(path + ' 允许：' + rule.enum.join('、'))
    return
  }
  if (fill && typeName && autoId.has(typeName) && isObj(v) && v.id === undefined) v.id = newId()
  if (rule.anyOf) {
    const choices =
      isObj(v) && typeof v.kind === 'string'
        ? rule.anyOf.filter((c) => fieldType(c).properties?.kind?.const === v.kind)
        : rule.anyOf
    let reason = ''
    for (const choice of choices.length ? choices : rule.anyOf) {
      try {
        validateField(choice, v, path, fill)
        return
      } catch (e) {
        reason ||= (e as Error).message
      }
    }
    throw Error(path + ' 与可选格式不符。' + reason)
  }
  if (rule.type === 'array') {
    if (!Array.isArray(v)) throw Error(path + ' 必须是数组')
    if (rule.prefixItems && rule.prefixItems.length !== v.length)
      throw Error(path + ' 数组长度有误')
    const ids = new Set<string>()
    for (const [i, value] of v.entries()) {
      const child = rule.prefixItems?.[i] ?? rule.items
      if (!child) throw Error(path + ' 缺少元素定义')
      validateField(child, value, path + '[' + i + ']', fill)
      if (
        isObj(value) &&
        typeof value.id === 'string' &&
        child.$ref &&
        autoId.has(child.$ref.slice(8))
      ) {
        if (!value.id.trim() || ids.has(value.id)) throw Error(path + ' 的 id 为空或重复')
        ids.add(value.id)
      }
    }
    return
  }
  if (rule.type === 'object') {
    const obj = object(v, path)
    for (const k of rule.required ?? [])
      if (!Object.hasOwn(obj, k) || obj[k] === undefined) throw Error(path + ' 缺少 ' + k)
    for (const [k, item] of Object.entries(obj)) {
      safeKey(k)
      if (rule.propertyNames) validateField(rule.propertyNames, k, path + ' 的键')
      const child =
        rule.properties && Object.hasOwn(rule.properties, k)
          ? rule.properties[k]
          : rule.additionalProperties
      if (!child || typeof child === 'boolean') throw Error(path + ' 不支持字段 ' + k)
      if (item !== undefined) validateField(child, item, path + '.' + k, fill)
    }
    return
  }
  if (typeof v !== rule.type || (typeof v === 'number' && !Number.isFinite(v)))
    throw Error(path + ' 的类型应为 ' + rule.type)
}
