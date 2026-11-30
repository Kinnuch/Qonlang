import { describe, expect, it } from 'vitest'
import { PatchHistory } from '$lib/core/patchHistory'

describe('local property history', () => {
  it('serializes the current data and restored key order without changing history', () => {
    const h = new PatchHistory({
      entries: { first: 'a', second: 'b' },
      untouched: [{ deep: 'value' }]
    })
    const before = h.serialize()
    delete (h.value.entries as Partial<typeof h.value.entries>).first
    h.commit()
    h.undo()
    expect(h.serialize()).toBe(before)
    h.redo()
    const history = h.stats
    expect(JSON.parse(h.serialize())).toEqual({
      entries: { second: 'b' },
      untouched: [{ deep: 'value' }]
    })
    expect(h.stats).toEqual(history)
  })
  it('groups writes, adds and deletes, including an explicit undefined property', () => {
    const h = new PatchHistory<{ title: string; nested: Record<string, unknown> }>({
      title: 'a',
      nested: { old: 1 }
    })
    h.value.title = 'b'
    h.value.title = 'c'
    delete h.value.nested.old
    h.value.nested.new = undefined
    expect(h.commit()).toBe(true)
    expect(h.stats.patches).toBe(3)
    h.undo()
    expect(h.value).toEqual({ title: 'a', nested: { old: 1 } })
    h.redo()
    expect(h.value.title).toBe('c')
    expect(Object.hasOwn(h.value.nested, 'new')).toBe(true)
    expect(Object.hasOwn(h.value.nested, 'old')).toBe(false)
  })
  it('cancels writes that return to their initial value', () => {
    const h = new PatchHistory({ value: 1, list: [1] })
    h.value.value = 2
    h.value.value = 1
    h.value.list.push(2)
    h.value.list.pop()
    expect(h.commit()).toBe(false)
    expect(h.canUndo).toBe(false)
  })
  it.each([
    'push',
    'pop',
    'shift',
    'unshift',
    'splice',
    'reverse',
    'sort',
    'truncate',
    'grow',
    'copyWithin',
    'fill'
  ] as const)('restores array %s, length, holes, and original element identities', (method) => {
    const original = [{ n: 3 }, { n: 1 }, { n: 2 }]
    const h = new PatchHistory({ list: original })
    const before = JSON.stringify(h.value)
    const first = h.value.list[0]
    switch (method) {
      case 'push':
        h.value.list.push({ n: 4 })
        break
      case 'pop':
        h.value.list.pop()
        break
      case 'shift':
        h.value.list.shift()
        break
      case 'unshift':
        h.value.list.unshift({ n: 4 })
        break
      case 'splice':
        h.value.list.splice(1, 1, { n: 7 }, { n: 8 })
        break
      case 'reverse':
        h.value.list.reverse()
        break
      case 'sort':
        h.value.list.sort((a, b) => a.n - b.n)
        break
      case 'truncate':
        h.value.list.length = 0
        break
      case 'grow':
        h.value.list.length = 6
        break
      case 'copyWithin':
        h.value.list.copyWithin(0, 1)
        break
      case 'fill':
        h.value.list.fill({ n: 9 }, 1)
        break
    }
    const after = JSON.stringify(h.value)
    expect(h.commit()).toBe(true)
    h.undo()
    expect(JSON.stringify(h.value)).toBe(before)
    expect(h.value.list[0]).toBe(first)
    h.redo()
    expect(JSON.stringify(h.value)).toBe(after)
  })
  it('supports sparse index insertion/deletion and literal prototype-like keys', () => {
    const h = new PatchHistory({
      list: [1, 2] as (number | undefined)[],
      dict: {} as Record<string, unknown>
    })
    h.value.list[6] = 7
    delete h.value.list[0]
    Reflect.set(h.value.dict, 'toString', 'literal')
    Reflect.set(h.value.dict, 'constructor', 'constructor value')
    h.commit()
    h.undo()
    expect(h.value.list).toEqual([1, 2])
    expect(Object.keys(h.value.dict)).toEqual([])
    h.redo()
    expect(h.value.list.length).toBe(7)
    expect(0 in h.value.list).toBe(false)
    expect(h.value.dict.toString).toBe('literal')
  })
  it('keeps moved objects live across nested changes and complete collection replacement', () => {
    const h = new PatchHistory({
      rows: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' }
      ]
    })
    const a = h.value.rows[0]
    h.value.rows = [...h.value.rows].reverse()
    a.text = 'edited'
    h.commit()
    h.undo()
    expect(h.value.rows.map((r) => r.id)).toEqual(['a', 'b'])
    expect(h.value.rows[0]).toBe(a)
    expect(a.text).toBe('A')
    h.redo()
    expect(h.value.rows[1]).toBe(a)
    expect(a.text).toBe('edited')
  })
  it('rolls back only pending changes and clears a redo branch after a new edit', () => {
    const h = new PatchHistory({ n: 0 })
    h.value.n = 1
    h.commit()
    h.value.n = 2
    h.commit()
    h.undo()
    h.value.n = 3
    expect(h.rollbackPending()).toBe(true)
    expect(h.value.n).toBe(1)
    expect(h.canRedo).toBe(true)
    h.value.n = 4
    h.commit()
    expect(h.canRedo).toBe(false)
    h.undo()
    expect(h.value.n).toBe(1)
  })
  it('bounds retained steps, discards stale histories and does not visit untouched data', () => {
    const untouched = new Proxy(
      {},
      {
        ownKeys() {
          throw Error('Full traversal is forbidden')
        }
      }
    )
    const h = new PatchHistory({ n: 0, untouched }, { limit: 3 })
    for (let n = 1; n <= 6; n++) {
      h.value.n = n
      h.commit()
    }
    expect(h.stats).toEqual({ past: 3, future: 0, pending: 0, patches: 3 })
    for (let i = 0; i < 3; i++) expect(h.undo()).toBe(true)
    expect(h.value.n).toBe(3)
    expect(h.undo()).toBe(false)
    h.dispose()
    h.value.n = 9
    expect(h.commit()).toBe(false)
    expect(h.stats.patches).toBe(0)
  })
  it('matches full-state checkpoints through mixed multi-operation undo and redo', () => {
    const h = new PatchHistory(
      {
        rows: [{ id: 0, text: 'start', notes: [] as string[] }],
        dict: {} as Record<string, string>
      },
      { limit: 150 }
    )
    let seed = 1234567,
      id = 1
    const random = (n: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % n
    }
    const checkpoints = [JSON.stringify(h.value)]
    for (let step = 0; step < 100; step++) {
      for (let j = 0; j < 5; j++) {
        const rows = h.value.rows
        switch (random(9)) {
          case 0:
            rows.push({ id: id++, text: 'new', notes: [] })
            break
          case 1:
            if (rows.length) rows[random(rows.length)].text = 'text-' + random(50)
            break
          case 2:
            if (rows.length) rows.splice(random(rows.length), 1)
            break
          case 3:
            rows.reverse()
            break
          case 4:
            rows.length = random(rows.length + 1)
            break
          case 5:
            h.value.rows = [...rows].sort((a, b) => a.id - b.id)
            break
          case 6:
            if (rows.length) rows[random(rows.length)].notes.push('note')
            break
          case 7:
            h.value.dict['field-' + random(5)] = 'value-' + random(10)
            break
          case 8:
            delete h.value.dict['field-' + random(5)]
            break
        }
      }
      if (h.commit()) checkpoints.push(JSON.stringify(h.value))
    }
    for (let i = checkpoints.length - 2; i >= 0; i--) {
      expect(h.undo()).toBe(true)
      expect(JSON.stringify(h.value)).toBe(checkpoints[i])
    }
    for (const expected of checkpoints.slice(1)) {
      expect(h.redo()).toBe(true)
      expect(JSON.stringify(h.value)).toBe(expected)
    }
  })
})
