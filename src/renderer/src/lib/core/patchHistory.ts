/** 项目局部变更日志。只记录真正写过的属性；不遍历未修改的子树，也不制作整份 JSON。 */
type Slot = { exists: boolean; value: unknown }
type Patch = { target: object; key: PropertyKey; before: Slot; after: Slot }
type Order = { target: object; before: PropertyKey[]; after: PropertyKey[] }
type Step<C> = { patches: Patch[]; orders: Order[]; context?: { before: C; after: C } }
type ReadWithoutTracking = <R>(read: () => R) => R
export type HistoryObserver = {
  /** 同一笔操作的派生写入在取出补丁前完成，撤销和重做一起回放。 */
  beforeCommit?: (changes: readonly Readonly<Patch>[]) => void
  onRead?: (parent: object, key: PropertyKey, child: unknown) => void
  onMutation?: (change: {
    target: object
    key: PropertyKey
    before: Slot
    after: Slot
    replay: boolean
  }) => void
  onOrder?: (target: object, keys: PropertyKey[]) => void
  observeEnabled?: () => boolean
}
const unchanged = (a: Slot, b: Slot): boolean =>
  a.exists === b.exists && (!a.exists || Object.is(a.value, b.value))
const sameKeys = (a: readonly PropertyKey[], b: readonly PropertyKey[]): boolean =>
  a.length === b.length && a.every((key, i) => key === b[i])
const plain = (value: unknown): value is object => {
  if (!value || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === Array.prototype || prototype === null
}
const arrayIndex = (key: PropertyKey): number | null => {
  if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) return null
  const index = Number(key)
  return index < 0xffffffff ? index : null
}

export class PatchHistory<T extends object, C = unknown> {
  private root: T
  private view: T
  get value(): T {
    return this.view
  }
  private proxies = new WeakMap<object, object>()
  private targets = new WeakMap<object, object>()
  // Svelte 代理的原始属性描述符未必反映删除。首次写某个对象时只索引该对象的自有键。
  private keys = new WeakMap<object, Set<PropertyKey>>()
  private pending: Patch[] = []
  private pendingByTarget = new Map<object, Map<PropertyKey, Patch>>()
  private pendingOrders = new Map<object, PropertyKey[]>()
  private past: Step<C>[] = []
  private future: Step<C>[] = []
  private pendingContext: Step<C>['context']
  private appliedContext: Step<C>['context']
  private sameTurn = false
  private contextTicket = 0
  private readonly captureContext?: () => C
  private readonly contextKey?: (context: C) => string
  private readonly refineContext?: (before: C, current: C) => C
  get lastContext(): Step<C>['context'] {
    return this.appliedContext
  }
  private replaying = false
  private active = true
  private mutations = 0
  /** 包括尚未调用touch、或已经合并提交的绑定写入；用于保存期间的版本核对。 */
  get revision(): number {
    return this.mutations
  }
  private readonly untrack: ReadWithoutTracking
  private readonly observer: HistoryObserver
  private observedOrders = new WeakSet<object>()
  readonly limit: number

  constructor(
    value: T,
    options: {
      limit?: number
      untrack?: ReadWithoutTracking
      context?: () => C
      contextKey?: (context: C) => string
      refineContext?: (before: C, current: C) => C
    } & HistoryObserver = {}
  ) {
    this.limit = Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit!)) : 60
    this.untrack = options.untrack ?? ((read) => read())
    this.observer = options
    this.captureContext = options.context
    this.contextKey = options.contextKey
    this.refineContext = options.refineContext
    this.root = value
    this.view = this.wrap(value) as T
  }
  /** 旧异步操作以项目根身份判失效；换根视图即可，无须克隆子树。 */
  renewRoot(): T {
    this.proxies.delete(this.root)
    this.view = this.wrap(this.root) as T
    return this.view
  }
  /** 全量写盘边界：未修改的子树直接读底层响应式值，不为它们建立第二层观察代理。 */
  serialize(value: unknown = this.root): string {
    return JSON.stringify(value, (_key, value: unknown) => {
      if (!value || typeof value !== 'object') return value
      const target = this.targets.get(value) ?? value
      return !Array.isArray(target) && this.keys.has(target)
        ? (this.proxies.get(target) ?? target)
        : target
    })
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }
  get canRedo(): boolean {
    return this.future.length > 0
  }
  get hasPending(): boolean {
    return (
      this.pending.some((p) => !unchanged(p.before, p.after)) ||
      [...this.pendingOrders].some(([target, keys]) => !sameKeys(keys, [...this.ownKeys(target)]))
    )
  }
  get stats(): { past: number; future: number; pending: number; patches: number } {
    return {
      past: this.past.length,
      future: this.future.length,
      pending: this.pending.length,
      patches:
        this.past.reduce((n, step) => n + step.patches.length, 0) +
        this.future.reduce((n, step) => n + step.patches.length, 0)
    }
  }

  private ownKeys(target: object): Set<PropertyKey> {
    let keys = this.keys.get(target)
    if (!keys) this.keys.set(target, (keys = new Set(Reflect.ownKeys(target))))
    return keys
  }
  /** 一次同步操作只读一份小视图；新事件跨对象时在写入前分步，不拆开一次 push/splice。 */
  private beginContext(): void {
    if (!this.active || this.replaying || !this.captureContext || this.sameTurn) return
    const current = this.captureContext()
    if (
      this.pendingContext &&
      this.contextKey &&
      this.contextKey(this.pendingContext.after) !== this.contextKey(current)
    )
      this.commit()
    this.pendingContext ??= { before: current, after: current }
    this.sameTurn = true
    const ticket = ++this.contextTicket
    queueMicrotask(() => {
      if (ticket !== this.contextTicket) return
      this.refreshContext()
      this.sameTurn = false
    })
  }
  private refreshContext(): void {
    if (!this.pendingContext || !this.captureContext) return
    const current = this.captureContext()
    if (
      !this.sameTurn &&
      this.contextKey &&
      this.contextKey(this.pendingContext.after) !== this.contextKey(current)
    )
      return
    this.pendingContext.after = this.refineContext
      ? this.refineContext(this.pendingContext.after, current)
      : current
  }
  private slot(target: object, key: PropertyKey): Slot {
    const exists = this.ownKeys(target).has(key)
    return { exists, value: exists ? Reflect.get(target, key) : undefined }
  }
  private unwrap(value: unknown): unknown {
    return value && typeof value === 'object' ? (this.targets.get(value) ?? value) : value
  }
  private recordOrder(target: object): void {
    this.observeOrder(target)
    if (!this.active || this.replaying || Array.isArray(target) || this.pendingOrders.has(target))
      return
    this.pendingOrders.set(target, [...this.ownKeys(target)])
  }
  private observeOrder(target: object, force = false): void {
    if (
      !this.observer.onOrder ||
      this.observer.observeEnabled?.() === false ||
      (!force && this.observedOrders.has(target))
    )
      return
    this.observedOrders.add(target)
    queueMicrotask(() => this.observedOrders.delete(target))
    this.observer.onOrder(target, [...this.ownKeys(target)])
  }
  private wrap(value: unknown): unknown {
    if (!plain(value) || this.targets.has(value)) return value
    const cached = this.proxies.get(value)
    if (cached) return cached
    const proxy = new Proxy(value, {
      get: (target, key, receiver) => {
        const value = Reflect.get(target, key, receiver)
        this.observer.onRead?.(target, key, this.unwrap(value))
        return this.wrap(value)
      },
      ownKeys: (target) => {
        // 仍读取底层键以建立Svelte依赖；仅恢复被增删对象自己的属性顺序。
        const actual = Reflect.ownKeys(target),
          order = this.keys.get(target)
        if (!order || Array.isArray(target)) return actual
        const keys = [...order]
          .filter((key): key is string | symbol => typeof key !== 'number')
          .concat(actual.filter((key) => !order.has(key)))
        const indexes = keys
          .filter((key) => arrayIndex(key) !== null)
          .sort((a, b) => Number(a) - Number(b))
        return [
          ...indexes,
          ...keys.filter((key) => typeof key === 'string' && arrayIndex(key) === null),
          ...keys.filter((key) => typeof key === 'symbol')
        ]
      },
      set: (target, key, next) => this.untrack(() => this.write(target, key, next)),
      deleteProperty: (target, key) =>
        this.untrack(() => {
          const before = this.slot(target, key)
          if (before.exists) this.beginContext()
          if (before.exists) this.recordOrder(target)
          const ok = Reflect.deleteProperty(target, key)
          if (ok) {
            this.ownKeys(target).delete(key)
            this.record(target, key, before, { exists: false, value: undefined })
          }
          return ok
        }),
      defineProperty: (target, key, descriptor) =>
        this.untrack(() => {
          if ('value' in descriptor)
            return this.write(target, key, descriptor.value, () =>
              Reflect.defineProperty(target, key, {
                ...descriptor,
                value: this.unwrap(descriptor.value)
              })
            )
          const before = this.slot(target, key)
          this.beginContext()
          if (!before.exists) this.recordOrder(target)
          const ok = Reflect.defineProperty(target, key, {
            ...descriptor,
            ...('value' in descriptor ? { value: this.unwrap(descriptor.value) } : {})
          })
          if (ok) {
            this.ownKeys(target).add(key)
            this.record(target, key, before, this.slot(target, key))
          }
          return ok
        })
    })
    this.proxies.set(value, proxy)
    this.targets.set(proxy, value)
    return proxy
  }
  private write(
    target: object,
    key: PropertyKey,
    value: unknown,
    mutate: () => boolean = () => Reflect.set(target, key, this.unwrap(value))
  ): boolean {
    this.beginContext()
    const before = this.slot(target, key)
    if (!before.exists) this.recordOrder(target)
    const array = Array.isArray(target),
      length = array ? (Reflect.get(target, 'length') as number) : 0
    const truncated: { key: PropertyKey; before: Slot }[] = []
    if (array && key === 'length' && Number.isInteger(value) && Number(value) < length) {
      for (const candidate of this.ownKeys(target)) {
        const index = arrayIndex(candidate)
        if (index !== null && index >= Number(value))
          truncated.push({ key: candidate, before: this.slot(target, candidate) })
      }
    }
    const ok = mutate()
    if (!ok) return false
    for (const old of truncated) {
      this.ownKeys(target).delete(old.key)
      this.record(target, old.key, old.before, { exists: false, value: undefined })
    }
    // 某些底层代理会忽略对继承属性的赋值；没有实际建立属性就不伪造一次新增。
    if (before.exists || Reflect.getOwnPropertyDescriptor(target, key))
      this.ownKeys(target).add(key)
    this.record(target, key, before, this.slot(target, key))
    if (array && key !== 'length') {
      const afterLength = Reflect.get(target, 'length') as number
      if (afterLength !== length)
        this.record(
          target,
          'length',
          { exists: true, value: length },
          { exists: true, value: afterLength }
        )
    }
    return true
  }
  private record(target: object, key: PropertyKey, before: Slot, after: Slot): void {
    if (!this.active || this.replaying || unchanged(before, after)) return
    if (this.observer.observeEnabled?.() !== false)
      this.observer.onMutation?.({ target, key, before, after, replay: false })
    this.mutations++
    let properties = this.pendingByTarget.get(target)
    if (!properties) this.pendingByTarget.set(target, (properties = new Map()))
    const patch = properties.get(key)
    if (patch) patch.after = after
    else {
      const next = { target, key, before, after }
      properties.set(key, next)
      this.pending.push(next)
    }
  }
  private takePending(): Step<C> {
    this.refreshContext()
    const context = this.pendingContext
    const patches = this.pending.filter((p) => !unchanged(p.before, p.after))
    const orders = [...this.pendingOrders]
      .map(([target, before]) => ({ target, before, after: [...this.ownKeys(target)] }))
      .filter((order) => !sameKeys(order.before, order.after))
    this.pending = []
    this.pendingByTarget.clear()
    this.pendingOrders.clear()
    this.pendingContext = undefined
    this.sameTurn = false
    this.contextTicket++
    return { patches, orders, context }
  }
  commit(): boolean {
    if (this.active && this.pending.length && this.observer.beforeCommit) {
      // 追加的写入沿用原操作的位置，不能因切换页面而递归开启另一笔操作。
      const wasSameTurn = this.sameTurn
      this.sameTurn = true
      try {
        this.untrack(() => this.observer.beforeCommit!(this.pending))
      } finally {
        this.sameTurn = wasSameTurn
      }
    }
    const step = this.takePending()
    if (!this.active || (!step.patches.length && !step.orders.length)) return false
    this.past.push(step)
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
    return true
  }
  private apply(step: Step<C>, direction: 'before' | 'after'): void {
    this.untrack(() => {
      this.replaying = true
      try {
        for (const order of step.orders) this.observeOrder(order.target, true)
        const patches = direction === 'before' ? [...step.patches].reverse() : step.patches
        for (const patch of patches) {
          const slot = patch[direction]
          const before = this.slot(patch.target, patch.key)
          const arrayLength = Array.isArray(patch.target) ? patch.target.length : null
          const truncated: { key: PropertyKey; before: Slot }[] = []
          if (
            this.observer.observeEnabled?.() !== false &&
            Array.isArray(patch.target) &&
            patch.key === 'length' &&
            slot.exists &&
            typeof slot.value === 'number' &&
            slot.value < patch.target.length
          ) {
            for (const key of this.ownKeys(patch.target)) {
              const index = arrayIndex(key)
              if (index !== null && index >= slot.value)
                truncated.push({ key, before: this.slot(patch.target, key) })
            }
          }
          if (slot.exists) {
            Reflect.set(patch.target, patch.key, slot.value)
            this.ownKeys(patch.target).add(patch.key)
          } else {
            Reflect.deleteProperty(patch.target, patch.key)
            this.ownKeys(patch.target).delete(patch.key)
          }
          for (const item of truncated)
            this.observer.onMutation?.({
              target: patch.target,
              key: item.key,
              before: item.before,
              after: { exists: false, value: undefined },
              replay: true
            })
          if (this.observer.observeEnabled?.() !== false && !unchanged(before, slot))
            this.observer.onMutation?.({
              target: patch.target,
              key: patch.key,
              before,
              after: slot,
              replay: true
            })
          if (
            this.observer.observeEnabled?.() !== false &&
            arrayLength !== null &&
            patch.key !== 'length' &&
            Array.isArray(patch.target) &&
            patch.target.length !== arrayLength
          )
            this.observer.onMutation?.({
              target: patch.target,
              key: 'length',
              before: { exists: true, value: arrayLength },
              after: { exists: true, value: patch.target.length },
              replay: true
            })
        }
        for (const order of step.orders) {
          this.keys.set(order.target, new Set(order[direction]))
        }
      } finally {
        this.replaying = false
      }
    })
  }
  rollbackPending(): boolean {
    const step = this.takePending()
    if (!step.patches.length && !step.orders.length) return false
    this.apply(step, 'before')
    this.appliedContext = step.context
    return true
  }
  undo(): boolean {
    this.commit()
    const step = this.past.pop()
    if (!step) return false
    this.apply(step, 'before')
    this.appliedContext = step.context
    this.future.push(step)
    return true
  }
  redo(): boolean {
    if (this.hasPending) this.commit()
    const step = this.future.pop()
    if (!step) return false
    this.apply(step, 'after')
    this.appliedContext = step.context
    this.past.push(step)
    return true
  }
  reset(active = true): void {
    this.active = active
    this.pending = []
    this.pendingByTarget.clear()
    this.pendingOrders.clear()
    this.past = []
    this.future = []
    this.pendingContext = undefined
    this.appliedContext = undefined
    this.sameTurn = false
    this.contextTicket++
  }
  dispose(): void {
    this.reset(false)
  }
}
