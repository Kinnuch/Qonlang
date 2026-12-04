import {
  validSyncBatch,
  type SyncApplyResult,
  type SyncBatch,
  type SyncOp,
  type SyncPath,
  type SyncSlot,
  type SyncValue
} from '../../../../shared/model-sync'
export type {
  SyncApplyResult,
  SyncBatch,
  SyncOp,
  SyncPath,
  SyncSlot
} from '../../../../shared/model-sync'

type Slot = { exists: boolean; value?: unknown }
type Mutation = { target: object; key: PropertyKey; before: Slot; after: Slot; replay: boolean }
type Parent = { parent: object; key: string }
// Svelte删除属性后可能仍返回旧描述符，实际键应以ownKeys为准，和PatchHistory一致。
const own = (object: object, key: string): boolean => Reflect.ownKeys(object).includes(key)
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const pathKey = (p: SyncPath): string => JSON.stringify(p)
const prefix = (a: SyncPath, b: SyncPath): boolean =>
  a.length <= b.length && a.every((p, i) => JSON.stringify(p) === JSON.stringify(b[i]))
const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i])
type PathNode = { children: Map<string, PathNode>; ops: SyncOp[] }
class PathIndex {
  private root: PathNode = { children: new Map(), ops: [] }
  add(path: SyncPath, op: SyncOp): void {
    let node = this.root
    for (const segment of path) {
      const key = JSON.stringify(segment)
      let child = node.children.get(key)
      if (!child) {
        child = { children: new Map(), ops: [] }
        node.children.set(key, child)
      }
      node = child
    }
    node.ops.push(op)
  }
  ancestor(path: SyncPath, strict = false): boolean {
    let node = this.root
    if (node.ops.length && (!strict || path.length > 0)) return true
    for (let i = 0; i < path.length; i++) {
      const next = node.children.get(JSON.stringify(path[i]))
      if (!next) return false
      node = next
      if (node.ops.length && (!strict || i < path.length - 1)) return true
    }
    return false
  }
  descendants(path: SyncPath): SyncOp[] {
    let node = this.root
    for (const segment of path) {
      const next = node.children.get(JSON.stringify(segment))
      if (!next) return []
      node = next
    }
    const found: SyncOp[] = [],
      stack = [...node.children.values()]
    while (stack.length) {
      const next = stack.pop()!
      found.push(...next.ops)
      stack.push(...next.children.values())
    }
    return found
  }
}
function clone(value: unknown, seen = new WeakSet<object>()): SyncValue {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  )
    return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('non-finite')
    return value
  }
  if (typeof value !== 'object' || seen.has(value)) throw Error('non-data value')
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw Error('non-data prototype')
  seen.add(value)
  let out: SyncValue
  if (Array.isArray(value)) out = Array.from(value, (v) => clone(v, seen))
  else {
    const record: Record<string, SyncValue> = {}
    for (const key of Object.keys(value))
      Object.defineProperty(record, key, {
        value: clone(Reflect.get(value, key), seen),
        enumerable: true,
        writable: true,
        configurable: true
      })
    out = record
  }
  seen.delete(value)
  return out
}
function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => own(b, k) && equal(Reflect.get(a, k), Reflect.get(b, k)))
  )
}
const frozen = (slot: Slot): SyncSlot =>
  slot.exists ? { exists: true, value: clone(slot.value) } : { exists: false }
function ids(array: readonly unknown[]): string[] | null {
  const out: string[] = [],
    seen = new Set<string>()
  for (const value of array) {
    if (!object(value) || typeof value.id !== 'string' || !value.id || seen.has(value.id))
      return null
    seen.add(value.id)
    out.push(value.id)
  }
  return out
}
function diff(before: Slot, after: Slot, path: SyncPath, ops: SyncOp[]): void {
  if (before.exists === after.exists && (!before.exists || Object.is(before.value, after.value)))
    return
  if (before.exists && after.exists && Array.isArray(before.value) && Array.isArray(after.value)) {
    const a = ids(before.value),
      b = ids(after.value)
    if (a && b) {
      const beforeArray = before.value,
        afterArray = after.value
      const am = new Map(a.map((id, i) => [id, beforeArray[i]])),
        bm = new Map(b.map((id, i) => [id, afterArray[i]]))
      if (!sameIds(a, b))
        ops.push({
          kind: 'array',
          path,
          beforeIds: a,
          afterIds: b,
          inserted: b.filter((id) => !am.has(id)).map((id) => ({ id, value: clone(bm.get(id)) })),
          removed: a.filter((id) => !bm.has(id)).map((id) => ({ id, value: clone(am.get(id)) }))
        })
      for (const id of b)
        if (am.has(id) && !Object.is(am.get(id), bm.get(id)))
          diff(
            { exists: true, value: am.get(id) },
            { exists: true, value: bm.get(id) },
            [...path, { id }],
            ops
          )
      return
    }
  }
  if (before.exists && after.exists && object(before.value) && object(after.value)) {
    const a = before.value,
      b = after.value
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
      diff(
        { exists: own(a, key), value: a[key] },
        { exists: own(b, key), value: b[key] },
        [...path, key],
        ops
      )
    return
  }
  ops.push({ kind: 'set', path, before: frozen(before), after: frozen(after) })
}
const metadata = (path: SyncPath): boolean =>
  (path.length === 2 && path[0] === 'meta' && path[1] === 'updatedAt') ||
  (path.length === 3 &&
    typeof path[0] === 'string' &&
    ['lexemes', 'morphemes', 'docs', 'sentences', 'phrasebook', 'ruleSets', 'paradigms'].includes(
      path[0]
    ) &&
    typeof path[1] === 'object' &&
    path[2] === 'updatedAt')
function equalAt(a: unknown, b: unknown, path: SyncPath): boolean {
  if (metadata(path)) return true
  if (Object.is(a, b)) return true
  if (!object(a) || !object(b)) return equal(a, b)
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) {
    const next = [...path, key]
    if (metadata(next)) continue
    if (own(a, key) !== own(b, key) || !equalAt(a[key], b[key], next)) return false
  }
  return true
}
function invert(op: SyncOp): SyncOp {
  if (op.kind === 'set') return { ...op, before: op.after, after: op.before }
  if (op.kind === 'order') return { ...op, before: op.after, after: op.before }
  return {
    ...op,
    beforeIds: op.afterIds,
    afterIds: op.beforeIds,
    inserted: op.removed,
    removed: op.inserted
  }
}

/** 一批只索引被访问的数组；不会给整个项目建立持久索引或副本。 */
type ArrayIndexes = Map<unknown[], Map<string, { value: unknown; index: number }>>
function arrayLookup(
  array: unknown[],
  indexes: ArrayIndexes
): Map<string, { value: unknown; index: number }> {
  let index = indexes.get(array)
  if (!index) {
    const keys = ids(array)
    if (!keys) throw Error('ambiguous ID array')
    index = new Map(keys.map((id, i) => [id, { value: array[i], index: i }]))
    indexes.set(array, index)
  }
  return index
}
function resolver(root: object, allowNumeric = false, indexes: ArrayIndexes = new Map()) {
  return (path: SyncPath): unknown => {
    let value: unknown = root
    for (const segment of path) {
      if (typeof segment === 'string') {
        if (Array.isArray(value) && !allowNumeric) throw Error('unstable array index')
        if (!value || typeof value !== 'object' || !own(value, segment)) throw Error('missing path')
        value = Reflect.get(value, segment)
      } else {
        if (!Array.isArray(value)) throw Error('not an ID array')
        const item = arrayLookup(value, indexes).get(segment.id)
        if (!item) throw Error('missing ID')
        value = item.value
      }
    }
    return value
  }
}
/** 定位时只读底层数组ID，通过真实索引访问目标历史代理，避免给未改词条全体创建第二层代理。 */
function viewResolver(root: object, view: () => object, indexes: ArrayIndexes = new Map()) {
  return (path: SyncPath): unknown => {
    let raw: unknown = root,
      current: unknown = view()
    for (const segment of path) {
      if (typeof segment === 'string') {
        if (
          !raw ||
          typeof raw !== 'object' ||
          !current ||
          typeof current !== 'object' ||
          Array.isArray(raw) ||
          !own(raw, segment)
        )
          throw Error('missing view path')
        raw = Reflect.get(raw, segment)
        current = Reflect.get(current, segment)
      } else {
        if (!Array.isArray(raw) || !Array.isArray(current)) throw Error('not an ID array')
        const item = arrayLookup(raw, indexes).get(segment.id)
        if (!item) throw Error('missing ID')
        raw = item.value
        current = current[item.index]
      }
    }
    return current
  }
}
function mergeArray(
  current: unknown[],
  op: Extract<SyncOp, { kind: 'array' }>,
  strict: boolean
): unknown[] {
  const currentIds = ids(current)
  if (!currentIds) throw Error('ambiguous ID array')
  const before = new Set(op.beforeIds),
    after = new Set(op.afterIds),
    live = new Map(currentIds.map((id, i) => [id, current[i]]))
  const inserted = new Map(op.inserted.map((r) => [r.id, r.value])),
    removed = new Map(op.removed.map((r) => [r.id, r.value]))
  if (
    !sameIds(
      [...inserted.keys()],
      op.afterIds.filter((id) => !before.has(id))
    ) ||
    !sameIds(
      [...removed.keys()],
      op.beforeIds.filter((id) => !after.has(id))
    )
  )
    throw Error('invalid array delta')
  for (const [id, value] of removed) {
    if (!live.has(id) || (strict && !equalAt(live.get(id), value, [...op.path, { id }])))
      throw Error('removed record changed')
  }
  for (const id of inserted.keys()) if (live.has(id)) throw Error('inserted ID exists')
  const retainedBefore = op.beforeIds.filter((id) => after.has(id)),
    retainedAfter = op.afterIds.filter((id) => before.has(id)),
    reorder = !sameIds(retainedBefore, retainedAfter)
  if (reorder) {
    if (retainedAfter.some((id) => !live.has(id))) throw Error('moved record missing')
    if (
      strict &&
      !sameIds(
        currentIds.filter((id) => before.has(id)),
        op.beforeIds.filter((id) => live.has(id))
      )
    )
      throw Error('array order changed')
  }
  const kept = currentIds.filter((id) => !removed.has(id))
  const output: unknown[] = []
  const extras = new Map<string | null, unknown[]>()
  if (reorder) {
    let pending: unknown[] = []
    for (const id of kept) {
      if (before.has(id)) {
        extras.set(id, pending)
        pending = []
      } else pending.push(live.get(id))
    }
    extras.set(null, pending)
  }
  const groups = new Map<string | null, unknown[]>()
  let pending: unknown[] = []
  for (const id of op.afterIds) {
    if (inserted.has(id)) pending.push(clone(inserted.get(id)))
    else if (live.has(id)) {
      groups.set(id, pending)
      pending = []
    }
  }
  groups.set(null, pending)
  for (const id of reorder ? retainedAfter : kept) {
    output.push(...(extras.get(id) ?? []), ...(groups.get(id) ?? []), live.get(id))
  }
  output.push(...(extras.get(null) ?? []), ...(groups.get(null) ?? []))
  return output
}
function applyAtomic(
  root: object,
  view: () => object,
  batch: SyncBatch,
  strict: boolean
): SyncApplyResult {
  if (!validSyncBatch(batch)) return { ok: false, reason: 'invalid-batch' }
  const indexes: ArrayIndexes = new Map(),
    resolve = resolver(root, false, indexes),
    resolveView = viewResolver(root, view, indexes),
    plans: (() => void)[] = [],
    paths = new Set<string>(),
    conflicts: SyncPath[] = []
  for (const op of batch.ops) {
    try {
      const key = pathKey(op.path)
      if (paths.has(key)) throw Error('duplicate path')
      paths.add(key)
      if (op.kind === 'set') {
        const last = op.path.at(-1),
          parent = resolve(op.path.slice(0, -1))
        if (
          !parent ||
          typeof parent !== 'object' ||
          typeof last !== 'string' ||
          Array.isArray(parent)
        )
          throw Error('invalid property target')
        const current = { exists: own(parent, last), value: Reflect.get(parent, last) }
        if (
          strict &&
          !metadata(op.path) &&
          (current.exists !== op.before.exists ||
            (current.exists && !equalAt(current.value, op.before.value, op.path)))
        )
          throw Error('value changed')
        const next = clone(op.after.value)
        plans.push(() => {
          const target = resolveView(op.path.slice(0, -1)) as object
          if (op.after.exists)
            Object.defineProperty(target, last, {
              value: next,
              enumerable: true,
              writable: true,
              configurable: true
            })
          else if (!Reflect.deleteProperty(target, last)) throw Error('cannot delete')
        })
      } else if (op.kind === 'array') {
        const target = resolve(op.path)
        if (!Array.isArray(target)) throw Error('not an array')
        const next = mergeArray(target, op, strict)
        if (
          Object.getOwnPropertyDescriptor(target, 'length')?.writable === false ||
          (!Object.isExtensible(target) && next.length > target.length)
        )
          throw Error('readonly array')
        for (let i = 0; i < Math.max(target.length, next.length); i++)
          if (!Object.is(target[i], next[i])) {
            const d = Object.getOwnPropertyDescriptor(target, String(i))
            if (d && (d.writable === false || (i >= next.length && d.configurable === false)))
              throw Error('readonly array member')
          }
        plans.push(() => {
          const array = resolveView(op.path) as unknown[]
          for (let i = 0; i < next.length; i++)
            if (!Object.is(array[i], next[i])) array[i] = next[i]
          array.length = next.length
          indexes.clear()
        })
      } else {
        const target = resolve(op.path)
        if (!object(target)) throw Error('not an object')
        if (
          !Object.isExtensible(target) ||
          Object.values(Object.getOwnPropertyDescriptors(target)).some((d) => !d.configurable)
        )
          throw Error('readonly order target')
        const keys = Object.keys(resolveView(op.path) as object)
        if (strict && !sameIds(keys, op.before)) throw Error('object order changed')
        // 新增/删除字段由同批set负责；只重排最终仍存在的字段。
        plans.push(() => {
          const target = resolveView(op.path) as Record<string, unknown>
          const keys = Object.keys(target),
            afterKeys = new Set(op.after),
            after = [
              ...op.after.filter((k) => own(target, k)),
              ...keys.filter((k) => !afterKeys.has(k))
            ]
          const values = after.map((k) => target[k])
          for (const key of keys) Reflect.deleteProperty(target, key)
          after.forEach((key, i) =>
            Object.defineProperty(target, key, {
              value: values[i],
              enumerable: true,
              writable: true,
              configurable: true
            })
          )
        })
      }
    } catch {
      conflicts.push(op.path)
    }
  }
  // 父对象整体替换与其子属性不能来自同批不同事实，否则执行顺序会掩盖写入。
  const pathIndex = new PathIndex(),
    blocked = new PathIndex()
  for (const op of batch.ops) {
    pathIndex.add(op.path, op)
    if (op.kind === 'array')
      for (const record of [...op.inserted, ...op.removed])
        blocked.add([...op.path, { id: record.id }], op)
  }
  for (const op of batch.ops)
    if ((op.kind === 'set' && pathIndex.descendants(op.path).length) || blocked.ancestor(op.path))
      conflicts.push(op.path)
  if (conflicts.length) return { ok: false, reason: 'conflict', conflicts }
  // 常规项目是可写的普通数据/Svelte代理；拒绝不可配置的目标，避免预检后才写到一半。
  for (const op of batch.ops)
    if (op.kind === 'set') {
      const parent = resolve(op.path.slice(0, -1)) as object,
        key = op.path.at(-1) as string,
        descriptor = Object.getOwnPropertyDescriptor(parent, key)
      if ((descriptor && !descriptor.configurable) || (!descriptor && !Object.isExtensible(parent)))
        return { ok: false, reason: 'readonly-target', conflicts: [op.path] }
    }
  try {
    for (const apply of plans) apply()
    return { ok: true }
  } catch {
    return { ok: false, reason: 'write-failed' }
  }
}

/** 给PatchHistory的观察钩子；只冻结本轮改过的叶子和真正插入/移除的记录。 */
export class ModelSync<T extends object> {
  private parents = new WeakMap<object, Parent>()
  private sets = new Map<string, Extract<SyncOp, { kind: 'set' }>>()
  private arrays = new Map<string, { path: SyncPath; before: unknown[] }>()
  private arraySlots = new WeakMap<object, Set<PropertyKey>>()
  private orders = new Map<string, { path: SyncPath; before: string[] }>()
  private muted = 0
  private ticket = 0
  private serial = 0
  private failure: string | null = null
  constructor(
    private root: T,
    private options: {
      view: () => T
      emit: (batch: SyncBatch) => void
      source: string
      enabled?: () => boolean
      onError?: (reason: string) => void
    }
  ) {}
  get hasPending(): boolean {
    return !!(this.sets.size || this.arrays.size || this.orders.size || this.failure)
  }
  readonly historyHooks = {
    observeEnabled: (): boolean => !this.muted && this.options.enabled?.() !== false,
    onRead: (parent: object, key: PropertyKey, child: unknown): void => {
      if (child && typeof child === 'object' && typeof key === 'string')
        this.parents.set(child, { parent, key })
    },
    onMutation: (mutation: Mutation): void => this.mutation(mutation),
    onOrder: (target: object, keys: PropertyKey[]): void => {
      if (this.muted || this.options.enabled?.() === false || Array.isArray(target)) return
      if (!this.attached(target)) return
      try {
        if (this.captureUnsafe(target)) return
        const path = this.path(target),
          key = pathKey(path)
        if (!this.orders.has(key))
          this.orders.set(key, {
            path,
            before: keys.filter((k): k is string => typeof k === 'string')
          })
        this.schedule()
      } catch {
        this.failure = 'unresolved-path'
      }
    }
  }
  private location(target: object): { path: SyncPath; unsafe: number | null } {
    const chain: { child: object; entry: Parent }[] = [],
      seen = new Set<object>()
    while (target !== this.root) {
      if (seen.has(target)) throw Error('cyclic path')
      seen.add(target)
      const entry = this.parents.get(target)
      if (!entry) throw Error('unknown parent')
      chain.push({ child: target, entry })
      target = entry.parent
    }
    const path: SyncPath = []
    let unsafe: number | null = null
    for (const { child, entry } of chain.reverse()) {
      if (Array.isArray(entry.parent)) {
        const id = Reflect.get(child, 'id')
        if (typeof id === 'string' && id) path.push({ id })
        else {
          unsafe ??= path.length
          path.push(entry.key)
        }
      } else path.push(entry.key)
    }
    return { path, unsafe }
  }
  private path(target: object): SyncPath {
    const value = this.location(target)
    if (value.unsafe !== null) throw Error('non-ID path')
    return value.path
  }
  private attached(target: object): boolean {
    const seen = new Set<object>()
    while (target !== this.root) {
      if (seen.has(target)) return false
      seen.add(target)
      const entry = this.parents.get(target)
      if (!entry) return false
      if (
        Reflect.get(entry.parent, entry.key) !== target &&
        (!Array.isArray(entry.parent) || !entry.parent.some((value) => value === target))
      )
        return false
      target = entry.parent
    }
    return true
  }
  private captureUnsafe(target: object, change?: { key: string; before: Slot }): boolean {
    const location = this.location(target)
    if (location.unsafe === null) return false
    const path = location.path.slice(0, location.unsafe),
      key = pathKey(path)
    if (!this.arrays.has(key)) {
      const value = clone(resolver(this.root)(path))
      if (!Array.isArray(value)) throw Error('not an array')
      if (change) {
        const relative = location.path.slice(location.unsafe),
          parent = resolver(value, true)(relative) as object
        if (change.before.exists && Array.isArray(parent) && change.key === 'length')
          Reflect.set(parent, change.key, change.before.value)
        else if (change.before.exists)
          Object.defineProperty(parent, change.key, {
            value: clone(change.before.value),
            writable: true,
            enumerable: true,
            configurable: true
          })
        else Reflect.deleteProperty(parent, change.key)
      }
      this.arrays.set(key, { path, before: value })
    }
    if (change && Array.isArray(target)) {
      let slots = this.arraySlots.get(target)
      if (!slots) {
        slots = new Set()
        this.arraySlots.set(target, slots)
      }
      if (change.key === 'length' && !slots.has(change.key) && change.before.exists) {
        try {
          const parent = resolver(
            this.arrays.get(key)!.before,
            true
          )(location.path.slice(location.unsafe)) as object
          Reflect.set(parent, 'length', change.before.value)
        } catch {
          // 新插入的无ID条目在原始容器中不存在，无需还原它的长度。
        }
      }
      slots.add(change.key)
    }
    this.schedule()
    return true
  }
  private add(ops: SyncOp[]): void {
    for (const op of ops) {
      if (op.kind !== 'set') continue
      const key = pathKey(op.path),
        old = this.sets.get(key)
      this.sets.set(key, old ? { ...op, before: old.before } : op)
    }
  }
  private mutation({ target, key, before, after }: Mutation): void {
    if (this.muted || this.options.enabled?.() === false) return
    if (!this.attached(target)) return
    try {
      if (typeof key !== 'string') throw Error('symbol key')
      if (this.captureUnsafe(target, { key, before })) return
      const parent = this.path(target)
      if (Array.isArray(target)) {
        const k = pathKey(parent)
        let array = this.arrays.get(k)
        if (!array) {
          array = {
            path: parent,
            before: target.every((v) => object(v) && typeof v.id === 'string')
              ? target.slice()
              : (clone(target) as unknown[])
          }
          this.arrays.set(k, array)
        }
        let slots = this.arraySlots.get(target)
        if (!slots) {
          slots = new Set()
          this.arraySlots.set(target, slots)
        }
        if (!slots.has(key)) {
          slots.add(key)
          if (before.exists)
            Reflect.set(
              array.before,
              key,
              object(before.value) && typeof before.value.id === 'string'
                ? before.value
                : clone(before.value)
            )
          else Reflect.deleteProperty(array.before, key)
        }
      } else {
        const path = [...parent, key]
        if (
          before.exists &&
          after.exists &&
          Array.isArray(before.value) &&
          Array.isArray(after.value)
        ) {
          const k = pathKey(path)
          if (!this.arrays.has(k)) this.arrays.set(k, { path, before: before.value.slice() })
        } else {
          const ops: SyncOp[] = []
          diff(before, after, path, ops)
          for (const op of ops)
            if (op.kind === 'array') {
              const a = resolver(this.root)(op.path)
              if (Array.isArray(a) && !this.arrays.has(pathKey(op.path))) {
                const removed = new Map(op.removed.map((r) => [r.id, r.value])),
                  present = new Map(a.filter(object).map((v) => [v.id, v]))
                const old = op.beforeIds.map((id) => removed.get(id) ?? present.get(id))
                this.arrays.set(pathKey(op.path), { path: op.path, before: old })
              }
            }
          this.add(ops)
        }
      }
      this.schedule()
    } catch {
      this.failure = 'unresolved-path'
      this.schedule()
    }
  }
  private schedule(): void {
    const ticket = ++this.ticket
    queueMicrotask(() => {
      if (ticket === this.ticket)
        try {
          this.flush()
        } catch (error) {
          this.options.onError?.(String(error))
        }
    })
  }
  flush(): SyncBatch | null {
    ++this.ticket
    if (!this.hasPending) return null
    const ops: SyncOp[] = [...this.sets.values()]
    const resolve = resolver(this.root)
    try {
      for (const array of this.arrays.values()) {
        let current: unknown
        try {
          current = resolve(array.path)
        } catch {
          const container = [...this.sets.values()]
            .filter(
              (op) =>
                op.before.exists &&
                op.before.value &&
                typeof op.before.value === 'object' &&
                prefix(op.path, array.path) &&
                op.path.length < array.path.length
            )
            .sort((a, b) => b.path.length - a.path.length)[0]
          if (!container) continue
          try {
            current = resolver(container.before.value as object)(
              array.path.slice(container.path.length)
            )
          } catch {
            continue
          }
        }
        if (Array.isArray(current))
          diff(
            { exists: true, value: array.before },
            { exists: true, value: current },
            array.path,
            ops
          )
      }
      // 同路径以本轮首次before、当前after为准；新建的容器整体携带最终内容。
      const merged = new Map<string, SyncOp>()
      for (const op of ops) {
        const key = pathKey(op.path),
          old = merged.get(key)
        if (op.kind === 'set' && old?.kind === 'set') merged.set(key, { ...op, before: old.before })
        else merged.set(key, op)
      }
      const raw = [...merged.values()]
      const rawIndex = new PathIndex(),
        setIndex = new PathIndex(),
        blocked = new PathIndex()
      for (const op of raw) {
        rawIndex.add(op.path, op)
        if (op.kind === 'set') setIndex.add(op.path, op)
        if (op.kind === 'array')
          for (const record of [...op.inserted, ...op.removed])
            blocked.add([...op.path, { id: record.id }], op)
      }
      for (const op of raw)
        if (op.kind === 'set') {
          try {
            const p = resolve(op.path.slice(0, -1)) as object,
              key = op.path.at(-1) as string
            op.after = frozen({ exists: own(p, key), value: Reflect.get(p, key) })
          } catch {
            // 父记录已删除时保留捕获的after，由父级操作携带整段变化。
          }
        }
      for (const op of raw)
        if (
          op.kind === 'set' &&
          op.before.exists &&
          op.before.value &&
          typeof op.before.value === 'object'
        ) {
          const inside = rawIndex
            .descendants(op.path)
            .map((x) => ({ ...invert(x), path: x.path.slice(op.path.length) }) as SyncOp)
            .reverse()
          if (inside.length) {
            const before = op.before.value
            const restored = applyAtomic(
              before,
              () => before,
              { version: 1, id: 'restore-property', source: 'local', ops: inside },
              false
            )
            if (!restored.ok) throw Error('cannot reconstruct original property')
          }
        }
      for (const op of raw)
        if (op.kind === 'array')
          for (const entry of op.removed) {
            const start = [...op.path, { id: entry.id }],
              inside = rawIndex
                .descendants(start)
                .map((x) => ({ ...invert(x), path: x.path.slice(start.length) }) as SyncOp)
                .reverse()
            if (inside.length && entry.value && typeof entry.value === 'object')
              applyAtomic(
                entry.value,
                () => entry.value as object,
                { version: 1, id: 'restore', source: 'local', ops: inside },
                false
              )
          }
      const filtered = raw
        .filter((op) => !setIndex.ancestor(op.path, true) && !blocked.ancestor(op.path))
        .filter(
          (op) =>
            op.kind !== 'set' ||
            op.before.exists !== op.after.exists ||
            (op.before.exists && !equal(op.before.value, op.after.value))
        )
      for (const order of this.orders.values()) {
        let target: unknown
        try {
          target = viewResolver(this.root, this.options.view)(order.path)
        } catch {
          continue
        }
        if (!object(target) || setIndex.ancestor(order.path)) continue
        const after = Object.keys(target)
        const afterKeys = new Set(after),
          beforeKeys = new Set(order.before)
        // 删除与末尾新增由set自然完成；撤销恢复到中间或纯重排才额外传顺序。
        const natural = [
          ...order.before.filter((key) => afterKeys.has(key)),
          ...after.filter((key) => !beforeKeys.has(key))
        ]
        if (!sameIds(natural, after))
          filtered.push({ kind: 'order', path: order.path, before: order.before, after })
      }
      const batch: SyncBatch = {
        version: 1,
        id: this.options.source + ':' + ++this.serial,
        source: this.options.source,
        ops: filtered
      }
      const failed = this.failure
      this.resetPending()
      if (failed) throw Error(failed)
      if (!filtered.length) return null
      this.options.emit(batch)
      return batch
    } catch (error) {
      this.resetPending()
      throw error
    }
  }
  apply(batch: SyncBatch, { strict = true }: { strict?: boolean } = {}): SyncApplyResult {
    if (this.hasPending) return { ok: false, reason: 'local-pending' }
    let result: SyncApplyResult = { ok: false, reason: 'write-failed' }
    this.silent(() => {
      result = applyAtomic(this.root, this.options.view, batch, strict)
    })
    return result
  }
  silent(change: () => void): void {
    this.muted++
    try {
      change()
    } finally {
      this.muted--
    }
  }
  private resetPending(): void {
    this.sets.clear()
    this.arrays.clear()
    this.orders.clear()
    this.arraySlots = new WeakMap()
    this.failure = null
  }
  reset(): void {
    this.ticket++
    this.resetPending()
  }
}
