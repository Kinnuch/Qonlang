import { describe, expect, it } from 'vitest'
import { PatchHistory } from '$lib/core/patchHistory'
import {
  historyLocationKey,
  refineHistoryLocation,
  type HistoryLocation
} from '$lib/ui/historyLocation'

const location = (section: 'lexicon' | 'corpus', id: string | null): HistoryLocation => ({
  section,
  languageId: 'language',
  view: { kind: section === 'lexicon' ? 'lexeme' : 'sentence', id, lang: 'language' },
  scroll: 320,
  search: '',
  inspectorOpen: true,
  inspectorScroll: 500,
  field: { selector: '#own-qa-field', group: null }
})
const options = (read: () => HistoryLocation) => ({
  context: read,
  contextKey: historyLocationKey,
  refineContext: refineHistoryLocation
})

describe('局部历史的视图元数据', () => {
  it('换了对象不会沿用上一对象的字段选择器', () => {
    const before = location('lexicon', 'old')
    const after = { ...location('lexicon', 'new'), field: undefined }
    expect(refineHistoryLocation(before, after)?.field).toBeUndefined()
    expect(refineHistoryLocation(before, { ...before, field: undefined })?.field).toEqual(
      before.field
    )
  })
  it('跨页快速操作先分步；同位置连续输入仍可合并', async () => {
    let current = location('lexicon', 'word')
    const h = new PatchHistory(
      { word: 'before', sentence: 'before' },
      options(() => ({ ...current }))
    )
    h.value.word = 'first'
    await Promise.resolve()
    h.value.word = 'second'
    await Promise.resolve()
    current = location('corpus', 'sentence')
    h.value.sentence = 'after'
    await Promise.resolve()
    h.commit()
    expect(h.stats.past).toBe(2)
    h.undo()
    expect(h.value).toEqual({ word: 'second', sentence: 'before' })
    expect(h.lastContext?.before.section).toBe('corpus')
    h.undo()
    expect(h.value.word).toBe('before')
    expect(h.lastContext?.before.section).toBe('lexicon')
    h.redo()
    expect(h.value.word).toBe('second')
    expect(h.lastContext?.after.view?.id).toBe('word')
  })
  it('一次新增/删除保留操作前后选择，不因同步改选拆开数组变更', async () => {
    let current = location('lexicon', 'old')
    const h = new PatchHistory(
      { rows: [{ id: 'old' }] },
      options(() => ({ ...current, view: { ...current.view } }))
    )
    h.value.rows.push({ id: 'new' })
    current = location('lexicon', 'new')
    await Promise.resolve()
    h.commit()
    expect(h.stats.past).toBe(1)
    h.undo()
    expect(h.lastContext?.before.view?.id).toBe('old')
    expect(h.value.rows).toHaveLength(1)
    h.redo()
    expect(h.lastContext?.after.view?.id).toBe('new')
    h.value.rows.splice(1, 1)
    current = location('lexicon', null)
    await Promise.resolve()
    h.commit()
    h.undo()
    expect(h.lastContext?.before.view?.id).toBe('new')
    h.redo()
    expect(h.lastContext?.after.view?.id).toBeNull()
  })
  it('在400ms提交前切页或改选，不会把旧步骤重新归给新位置', async () => {
    let current = location('lexicon', 'word')
    const h = new PatchHistory(
      { value: 0 },
      options(() => ({ ...current }))
    )
    h.value.value = 1
    await Promise.resolve()
    current = location('corpus', 'sentence')
    h.commit()
    h.undo()
    expect(h.lastContext?.before.section).toBe('lexicon')
    expect(h.lastContext?.after.section).toBe('lexicon')
    h.redo()
    current = location('lexicon', 'word')
    h.value.value = 2
    await Promise.resolve()
    current = location('lexicon', 'other')
    h.commit()
    h.undo()
    expect(h.lastContext?.after.view?.id).toBe('word')
  })
  it('新分支丢弃redo及其定位，默认仍只保存60步', async () => {
    let current = location('lexicon', 'word')
    const h = new PatchHistory(
      { value: 0 },
      options(() => ({ ...current }))
    )
    for (let i = 1; i <= 70; i++) {
      h.value.value = i
      h.commit()
    }
    expect(h.stats.past).toBe(60)
    h.undo()
    current = location('corpus', 'sentence')
    h.value.value = 100
    await Promise.resolve()
    h.commit()
    expect(h.canRedo).toBe(false)
    h.undo()
    expect(h.lastContext?.before.section).toBe('corpus')
    h.reset()
    expect(h.lastContext).toBeUndefined()
    expect(h.stats.past).toBe(0)
  })
  it('一万次同步写入只读取常数次位置，不遍历未改子树', async () => {
    let reads = 0
    const untouched = new Proxy(
      {},
      {
        ownKeys() {
          throw Error('No whole-project traversal')
        }
      }
    )
    const h = new PatchHistory(
      { value: 0, untouched },
      options(() => {
        reads++
        return location('lexicon', 'word')
      })
    )
    for (let i = 1; i <= 10000; i++) h.value.value = i
    await Promise.resolve()
    h.commit()
    expect(reads).toBeLessThanOrEqual(3)
    expect(h.stats.patches).toBe(1)
    h.undo()
    expect(h.value.value).toBe(0)
  })
})
