/** 本机多窗口的增量协议。路径中的ID只在当前数组内解析，不跨语言或跨集合猜测。 */
export type SyncPath = (string | { id: string })[]
export type SyncValue =
  undefined | null | string | number | boolean | SyncValue[] | { [key: string]: SyncValue }
export interface SyncSlot {
  exists: boolean
  value?: SyncValue
}
export interface SyncRecord {
  id: string
  value: SyncValue
}
export type SyncOp =
  | { kind: 'set'; path: SyncPath; before: SyncSlot; after: SyncSlot }
  | {
      kind: 'array'
      path: SyncPath
      beforeIds: string[]
      afterIds: string[]
      inserted: SyncRecord[]
      removed: SyncRecord[]
    }
  | { kind: 'order'; path: SyncPath; before: string[]; after: string[] }
export interface SyncBatch {
  version: 1
  id: string
  source: string
  ops: SyncOp[]
}
export type SyncApplyResult = { ok: true } | { ok: false; reason: string; conflicts?: SyncPath[] }

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= 8192
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= 100000 &&
  Array.from(v).every(text) &&
  new Set(v).size === v.length
export function validSyncPath(v: unknown): v is SyncPath {
  return (
    Array.isArray(v) &&
    v.length <= 64 &&
    Array.from(v).every(
      (p) =>
        text(p) ||
        (object(p) &&
          Object.keys(p).length === 1 &&
          typeof p.id === 'string' &&
          p.id.length > 0 &&
          p.id.length <= 8192)
    )
  )
}
export function validSyncBatch(value: unknown): value is SyncBatch {
  if (
    !object(value) ||
    value.version !== 1 ||
    !text(value.id) ||
    !value.id ||
    !text(value.source) ||
    !value.source ||
    !Array.isArray(value.ops) ||
    value.ops.length > 100000
  )
    return false
  let budget = 1000000
  const validValue = (v: unknown, depth = 0): boolean => {
    if (--budget < 0 || depth > 64) return false
    if (v === undefined || v === null || typeof v === 'boolean') return true
    if (typeof v === 'number') return Number.isFinite(v)
    if (typeof v === 'string') return v.length <= 64000000
    if (Array.isArray(v)) return v.every((x) => validValue(x, depth + 1))
    if (!object(v)) return false
    return Object.keys(v).every((k) => text(k) && validValue(v[k], depth + 1))
  }
  const slot = (v: unknown): boolean =>
    object(v) && typeof v.exists === 'boolean' && (!v.exists || validValue(v.value))
  const records = (v: unknown): boolean =>
    Array.isArray(v) &&
    v.length <= 100000 &&
    Array.from(v).every(
      (r) =>
        object(r) &&
        text(r.id) &&
        r.id.length > 0 &&
        object(r.value) &&
        r.value.id === r.id &&
        validValue(r.value)
    ) &&
    new Set(v.map((r) => (r as SyncRecord).id)).size === v.length
  return Array.from(value.ops).every((op) => {
    if (!object(op) || !validSyncPath(op.path)) return false
    if (op.kind === 'set') return op.path.length > 0 && slot(op.before) && slot(op.after)
    if (op.kind === 'order') return strings(op.before) && strings(op.after)
    return (
      op.kind === 'array' &&
      strings(op.beforeIds) &&
      strings(op.afterIds) &&
      records(op.inserted) &&
      records(op.removed)
    )
  })
}
