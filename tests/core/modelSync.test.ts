import { describe, expect, it } from 'vitest'
import { ModelSync, type SyncBatch, type SyncOp } from '$lib/core/modelSync'
import { PatchHistory } from '$lib/core/patchHistory'
import { validSyncBatch } from '../../src/shared/model-sync'

const initial = () => ({
  meta: { updatedAt: '0' },
  lexemes: [
    {
      id: 'a',
      lemma: 'a',
      notes: '',
      updatedAt: '0',
      customValues: { updatedAt: 'custom' },
      relations: [{ kind: 'see', lexemeId: 'b' }]
    },
    {
      id: 'b',
      lemma: 'b',
      notes: '',
      updatedAt: '0',
      customValues: { updatedAt: 'custom' },
      relations: []
    }
  ],
  labels: ['x', 'y'],
  dict: { a: 'A', b: 'B', c: 'C' }
})
function client<T extends object>(root: T, source = 'client', enabled = () => true) {
  const sent: SyncBatch[] = [],
    errors: string[] = []
  const sync = new ModelSync(root, {
    source,
    view: () => history.value,
    emit: (batch) => sent.push(batch),
    enabled,
    onError: (error) => errors.push(error)
  })
  const history: PatchHistory<T> = new PatchHistory(root, { ...sync.historyHooks })
  return {
    root,
    sync,
    history,
    sent,
    errors,
    get view() {
      return history.value
    },
    take(change: (view: T) => void) {
      change(history.value)
      history.commit()
      return sync.flush()!
    }
  }
}
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const batch = (ops: SyncOp[]): SyncBatch => ({ version: 1, id: 'manual:1', source: 'manual', ops })

describe('稳定ID的模型增量与原子CAS', () => {
  it('同批重排在前、保留记录编辑在后时仍按当前ID定位目标代理', () => {
    const owner = client(initial())
    const change = batch([
      {
        kind: 'array',
        path: ['lexemes'],
        beforeIds: ['a', 'b'],
        afterIds: ['b', 'a'],
        inserted: [],
        removed: []
      },
      {
        kind: 'set',
        path: ['lexemes', { id: 'a' }, 'lemma'],
        before: { exists: true, value: 'a' },
        after: { exists: true, value: 'A' }
      }
    ])
    expect(owner.sync.apply(change)).toEqual({ ok: true })
    expect(owner.root.lexemes.map((w) => [w.id, w.lemma])).toEqual([
      ['b', 'b'],
      ['a', 'A']
    ])
  })
  it('替换同ID对象后旧缓存引用的迟到修改不广播到新对象', () => {
    const a = client(initial()),
      old = a.view.lexemes[0]
    a.take((p) => {
      p.lexemes[0] = clone(p.lexemes[0])
    })
    old.notes = 'detached'
    expect(a.sync.flush()).toBeNull()
    expect(a.root.lexemes[0].notes).toBe('')
  })
  it('万条批改保持一个原子批次，不逐项深克隆全工程或做两两路径比较', () => {
    const data = initial()
    data.lexemes = Array.from({ length: 10000 }, (_, i) => ({
      ...clone(data.lexemes[0]),
      id: 'word' + i
    }))
    const a = client(clone(data)),
      owner = client(data)
    const change = a.take((p) => {
      for (const word of p.lexemes) word.notes = 'batch'
    })
    expect(change.ops).toHaveLength(10000)
    expect(validSyncBatch(change)).toBe(true)
    expect(owner.sync.apply(change)).toEqual({ ok: true })
    expect(owner.root.lexemes.every((w) => w.notes === 'batch')).toBe(true)
  })
  it('同轮修改子字段再删除父字段，不将中途值当作远端CAS基础', () => {
    const a = client(initial()),
      owner = client(initial())
    const change = a.take((p) => {
      p.lexemes[0].customValues.updatedAt = 'intermediate'
      Reflect.deleteProperty(p.lexemes[0], 'customValues')
    })
    expect(owner.sync.apply(change)).toEqual({ ok: true })
    expect(Object.hasOwn(owner.root.lexemes[0], 'customValues')).toBe(false)
  })
  it('无ID容器里的嵌套数组push/截断仍还原正确的CAS基础', () => {
    const start = { items: [{ values: ['a', 'b'] }] },
      a = client(clone(start)),
      owner = client(clone(start))
    const push = a.take((p) => p.items[0].values.push('c'))
    expect(owner.sync.apply(push)).toEqual({ ok: true })
    expect(owner.root.items[0].values).toEqual(['a', 'b', 'c'])
    const pop = a.take((p) => p.items[0].values.pop())
    expect(owner.sync.apply(pop)).toEqual({ ok: true })
    expect(owner.root).toEqual(start)
  })
  it('协议拒绝稀疏ID序列和外部数字下标，不沿原型链写对象', () => {
    const owner = client(initial()),
      before = JSON.stringify(owner.root)
    const numeric = batch([
      {
        kind: 'set',
        path: ['lexemes', '0', 'lemma'],
        before: { exists: true, value: 'a' },
        after: { exists: true, value: 'wrong' }
      }
    ])
    expect(owner.sync.apply(numeric, { strict: false }).ok).toBe(false)
    const pollution = batch([
      {
        kind: 'set',
        path: ['__proto__', 'polluted'],
        before: { exists: false },
        after: { exists: true, value: 'wrong' }
      }
    ])
    expect(owner.sync.apply(pollution, { strict: false }).ok).toBe(false)
    expect(JSON.stringify(owner.root)).toBe(before)
    const sparse = batch([
      {
        kind: 'array',
        path: ['lexemes'],
        beforeIds: new Array(1),
        afterIds: [],
        inserted: [],
        removed: []
      }
    ])
    expect(validSyncBatch(sparse)).toBe(false)
  })
  it('同基版相邻词条编辑可合并，前方插入不会把旧数字下标指向另一词条', () => {
    const a = client(initial(), 'a'),
      b = client(initial(), 'b'),
      owner = client(initial(), 'owner')
    const first = a.take((p) => {
        p.lexemes[0].lemma = 'A'
      }),
      second = b.take((p) => {
        p.lexemes[1].lemma = 'B'
      })
    expect(first.ops[0].path).toEqual(['lexemes', { id: 'a' }, 'lemma'])
    expect(owner.sync.apply(first)).toEqual({ ok: true })
    owner.take((p) => {
      p.lexemes.unshift({ ...clone(p.lexemes[0]), id: 'insert', lemma: 'insert' })
    })
    expect(owner.sync.apply(second)).toEqual({ ok: true })
    expect(owner.root.lexemes.map((x) => [x.id, x.lemma])).toEqual([
      ['insert', 'insert'],
      ['a', 'A'],
      ['b', 'B']
    ])
  })
  it('同词不同字段与易变时间戳可并行，自定义同名字段仍严格校验', () => {
    const a = client(initial(), 'a'),
      b = client(initial(), 'b'),
      owner = client(initial())
    const x = a.take((p) => {
      p.lexemes[0].lemma = 'A'
      p.lexemes[0].updatedAt = '1'
      p.meta.updatedAt = '1'
    })
    const y = b.take((p) => {
      p.lexemes[0].notes = 'note'
      p.lexemes[0].updatedAt = '2'
      p.meta.updatedAt = '2'
    })
    expect(owner.sync.apply(x).ok).toBe(true)
    expect(owner.sync.apply(y).ok).toBe(true)
    expect(owner.root.lexemes[0]).toMatchObject({ lemma: 'A', notes: 'note', updatedAt: '2' })
    owner.root.lexemes[0].customValues.updatedAt = 'new'
    const custom = b.take((p) => {
      p.lexemes[0].customValues.updatedAt = 'other'
    })
    expect(owner.sync.apply(custom).ok).toBe(false)
    expect(owner.root.lexemes[0].customValues.updatedAt).toBe('new')
  })
  it('同字段冲突整批拒绝，不先写其它无冲突字段，来源草稿不丢', () => {
    const a = client(initial(), 'a'),
      b = client(initial(), 'b'),
      owner = client(initial())
    expect(
      owner.sync.apply(
        a.take((p) => {
          p.lexemes[0].lemma = 'first'
        })
      ).ok
    ).toBe(true)
    const pending = b.take((p) => {
      p.lexemes[1].notes = 'should not leak'
      p.lexemes[0].lemma = 'second'
    })
    expect(owner.sync.apply(pending).ok).toBe(false)
    expect(owner.root.lexemes[1].notes).toBe('')
    expect(owner.root.lexemes[0].lemma).toBe('first')
    expect(b.root.lexemes[0].lemma).toBe('second')
  })
  it('同时在相同锚点插入都保留，同数组相邻删除也不会删错对象', () => {
    const a = client(initial(), 'a'),
      b = client(initial(), 'b'),
      owner = client(initial())
    const x = a.take((p) => p.lexemes.splice(1, 0, { ...clone(p.lexemes[0]), id: 'x', lemma: 'x' }))
    const y = b.take((p) => p.lexemes.splice(1, 0, { ...clone(p.lexemes[0]), id: 'y', lemma: 'y' }))
    expect(owner.sync.apply(x)).toEqual({ ok: true })
    expect(owner.sync.apply(y)).toEqual({ ok: true })
    expect(owner.root.lexemes.map((x) => x.id)).toEqual(['a', 'x', 'y', 'b'])
    const c = client(initial(), 'c'),
      d = client(initial(), 'd')
    const removeA = c.take((p) => p.lexemes.splice(0, 1)),
      removeB = d.take((p) => p.lexemes.splice(1, 1))
    const clean = client(initial())
    expect(clean.sync.apply(removeA).ok).toBe(true)
    expect(clean.sync.apply(removeB).ok).toBe(true)
    expect(clean.root.lexemes).toEqual([])
  })
  it('删除遇到另一窗口对目标记录的编辑会拒绝；不会在缺路径时静默成功', () => {
    const a = client(initial()),
      owner = client(initial())
    const remove = a.take((p) => p.lexemes.splice(0, 1))
    owner.root.lexemes[0].notes = 'remote edit'
    expect(owner.sync.apply(remove).ok).toBe(false)
    expect(owner.root.lexemes).toHaveLength(2)
    const edit = client(initial()).take((p) => {
      p.lexemes[0].lemma = 'changed'
    })
    owner.root.lexemes.shift()
    expect(owner.sync.apply(edit, { strict: false }).ok).toBe(false)
  })
  it('新增后同轮继续编辑只传最终新实体，撤销/重做真实历史可继续广播', () => {
    const a = client(initial()),
      owner = client(initial())
    const add = a.take((p) => {
      p.lexemes.push({ ...clone(p.lexemes[0]), id: 'new', lemma: 'draft' })
      p.lexemes[2].lemma = 'finished'
    })
    expect(add.ops).toHaveLength(1)
    expect(add.ops[0].kind).toBe('array')
    expect(owner.sync.apply(add)).toEqual({ ok: true })
    expect(owner.root.lexemes[2].lemma).toBe('finished')
    a.history.undo()
    const undo = a.sync.flush()!
    expect(owner.sync.apply(undo)).toEqual({ ok: true })
    expect(owner.root.lexemes).toHaveLength(2)
    a.history.redo()
    expect(owner.sync.apply(a.sync.flush()!).ok).toBe(true)
    expect(owner.root.lexemes[2].lemma).toBe('finished')
  })
  it('同轮先编辑再删除，删除CAS仍对照这一轮开始前的内容', () => {
    const a = client(initial()),
      owner = client(initial())
    const remove = a.take((p) => {
      p.lexemes[0].notes = 'local intermediate'
      p.lexemes.splice(0, 1)
    })
    expect(owner.sync.apply(remove)).toEqual({ ok: true })
    expect(owner.root.lexemes.map((x) => x.id)).toEqual(['b'])
  })
  it('ID数组重排保留实体身份和并发新插入，竞争重排拒绝', () => {
    const a = client(initial()),
      b = client(initial()),
      owner = client(initial()),
      original = owner.root.lexemes[0]
    const reorder = a.take((p) => p.lexemes.reverse()),
      insert = b.take((p) => p.lexemes.unshift({ ...clone(p.lexemes[0]), id: 'new' }))
    expect(owner.sync.apply(insert).ok).toBe(true)
    expect(owner.sync.apply(reorder).ok).toBe(true)
    expect(owner.root.lexemes.map((x) => x.id)).toEqual(['b', 'new', 'a'])
    expect(owner.root.lexemes.find((x) => x.id === 'a')).toBe(original)
    expect(owner.sync.apply(reorder).ok).toBe(false)
  })
  it('无ID数组内部编辑保守比较整个小容器，不发送不稳定数字下标', () => {
    const a = client(initial()),
      b = client(initial()),
      owner = client(initial())
    const change = a.take((p) => {
      p.lexemes[0].relations[0].kind = 'contrast'
    })
    expect(change.ops[0].path).toEqual(['lexemes', { id: 'a' }, 'relations'])
    expect(owner.sync.apply(change)).toEqual({ ok: true })
    const conflict = b.take((p) => p.lexemes[0].relations.push({ kind: 'new', lexemeId: 'a' }))
    expect(owner.sync.apply(conflict).ok).toBe(false)
    const primitive = a.take((p) => {
      p.labels[0] = 'z'
    })
    expect(owner.sync.apply(primitive).ok).toBe(true)
  })
  it('纯字典重排及删除后撤销恢复的中间位置，通过真实History读视图传递', () => {
    const a = client(initial()),
      owner = client(initial())
    const reorder = a.take((p) => {
      const value = p.dict.a
      delete p.dict.a
      p.dict.a = value
    })
    expect(reorder.ops.some((x) => x.kind === 'order')).toBe(true)
    expect(owner.sync.apply(reorder).ok).toBe(true)
    expect(Object.keys(owner.view.dict)).toEqual(['b', 'c', 'a'])
    a.history.undo()
    expect(owner.sync.apply(a.sync.flush()!).ok).toBe(true)
    expect(Object.keys(owner.view.dict)).toEqual(['a', 'b', 'c'])
    const remove = a.take((p) => {
      delete p.dict.b
    })
    expect(owner.sync.apply(remove).ok).toBe(true)
    a.history.undo()
    expect(owner.sync.apply(a.sync.flush()!).ok).toBe(true)
    expect(Object.keys(owner.view.dict)).toEqual(['a', 'b', 'c'])
  })
  it('after-only更新仍拒绝本地未发草稿，手动flush和自动微任务不重复发', async () => {
    const a = client(initial()),
      remote = client(initial()).take((p) => {
        p.lexemes[1].lemma = 'remote'
      })
    a.view.lexemes[0].lemma = 'pending'
    expect(a.sync.apply(remote, { strict: false })).toEqual({ ok: false, reason: 'local-pending' })
    a.sync.flush()
    await Promise.resolve()
    expect(a.sent).toHaveLength(1)
    expect(a.sync.apply(remote, { strict: false }).ok).toBe(true)
    await Promise.resolve()
    expect(a.sent).toHaveLength(1)
  })
  it('发送的值已冻结，不会随新一轮本地修改漂移；无同伴时不制作待传副本', () => {
    let enabled = false
    const a = client(initial(), 'a', () => enabled)
    a.view.lexemes[0].lemma = 'alone'
    expect(a.sync.flush()).toBeNull()
    enabled = true
    const change = a.take((p) => {
      p.lexemes.push({ ...clone(p.lexemes[0]), id: 'new' })
    })
    a.view.lexemes[2].notes = 'later'
    expect((change.ops[0] as Extract<SyncOp, { kind: 'array' }>).inserted[0].value).toMatchObject({
      notes: ''
    })
  })
  it('局部编辑在万词数据上只发小叶子，不读取其它词的正文', () => {
    const root = initial()
    root.lexemes = Array.from({ length: 10000 }, (_, i) => ({
      ...clone(root.lexemes[0]),
      id: 'word' + i
    }))
    let touched = 0
    for (const word of root.lexemes.slice(1))
      Object.defineProperty(word, 'notes', {
        get() {
          touched++
          return 'private-sized filler'
        },
        enumerable: true,
        configurable: true
      })
    const a = client(root)
    const change = a.take((p) => {
      p.lexemes[0].lemma = 'edited'
    })
    expect(change.ops).toHaveLength(1)
    expect(JSON.stringify(change).length).toBeLessThan(400)
    expect(touched).toBe(0)
  })
  it('非法包、重复ID、冻结数组都在写入前拒绝，不部分改动', () => {
    const owner = client(initial()),
      a = client(initial())
    const operation = a.take((p) => p.lexemes.reverse())
    Object.freeze(owner.root.lexemes)
    const mixed = clone(operation)
    mixed.ops.unshift({
      kind: 'set',
      path: ['meta', 'updatedAt'],
      before: { exists: true, value: '0' },
      after: { exists: true, value: 'changed' }
    })
    expect(owner.sync.apply(mixed).ok).toBe(false)
    expect(owner.root.meta.updatedAt).toBe('0')
    expect(validSyncBatch({ ...operation, version: 2 })).toBe(false)
    const duplicate = batch([
      {
        kind: 'array',
        path: ['lexemes'],
        beforeIds: ['a', 'a'],
        afterIds: [],
        inserted: [],
        removed: []
      }
    ])
    expect(validSyncBatch(duplicate)).toBe(false)
  })
})
