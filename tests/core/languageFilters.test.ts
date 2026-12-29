import { describe, expect, it } from 'vitest'
import {
  changeFilters,
  filterScope,
  forgetColumn,
  hasFilters,
  reconcileLegacyFilters,
  restoreFilters,
  setColumnFilter,
  type FilterMemory
} from '$lib/ui/languageFilters'
import { decodeWorkspaceValue, workspaceMemory } from '../../src/shared/workspace'

function roundtrip(kind: 'lexicon' | 'morphemes', memory: FilterMemory): FilterMemory {
  const encoded = workspaceMemory(kind, { ...memory })
  const saved = JSON.parse(JSON.stringify(encoded)) as typeof encoded
  return Object.fromEntries(
    Object.entries(saved).map(([key, value]) => [key, decodeWorkspaceValue(value)])
  )
}
describe.each(['lexicon', 'morphemes'] as const)('列表筛选 %s', (kind) => {
  it('全部语言范围内只选子语言，切回单语后完整显示，回来仍是原条件', () => {
    const scopes = restoreFilters({}, kind)
    setColumnFilter(scopes, null, 'language', new Set(['B']))
    setColumnFilter(scopes, 'B', 'tags', new Set(['b']))
    expect(scopes[filterScope('A')]).toBeUndefined()
    expect(scopes[filterScope('B')].colFilters).toEqual({ tags: new Set(['b']) })
    expect(scopes[filterScope(null)].colFilters).toEqual({ language: new Set(['B']) })
    setColumnFilter(scopes, 'A', 'language', new Set(['B']))
    expect(scopes[filterScope('A')]).toBeUndefined()
    expect(filterScope('all')).not.toBe(filterScope(null))
  })
  it('全选只清一列，空集合、跨语言的其它列和全部语言的选择可存盘恢复', () => {
    const scopes = restoreFilters({}, kind)
    setColumnFilter(scopes, 'A', 'tags', new Set())
    setColumnFilter(scopes, 'B', 'tags', new Set(['other']))
    setColumnFilter(scopes, null, 'tags', new Set(['x']))
    setColumnFilter(scopes, null, 'language', new Set(['B']))
    setColumnFilter(scopes, null, 'tags', null)
    const restored = restoreFilters(roundtrip(kind, { filterScopes: scopes, lang: 'A' }), kind)
    expect(restored).toEqual(scopes)
    expect(hasFilters(restored[filterScope('A')])).toBe(true)
    setColumnFilter(restored, 'A', 'tags', null)
    expect(restored[filterScope('A')]).toBeUndefined()
    expect(restored[filterScope('B')].colFilters?.tags).toEqual(new Set(['other']))
    expect(restored[filterScope(null)].colFilters).toEqual({ language: new Set(['B']) })
  })
  it('旧工作区只给当时的语言恢复可用条件，不写回已废弃的共用列筛选', () => {
    const legacy: FilterMemory = {
      lang: 'A',
      colFilters: { language: new Set(['B']), tags: new Set(['a']), invalid: new Set(['stale']) }
    }
    const migrated = restoreFilters(roundtrip(kind, legacy), kind)
    expect(migrated).toEqual({ [filterScope('A')]: { colFilters: { tags: new Set(['a']) } } })
    expect(roundtrip(kind, { ...legacy, filterScopes: migrated })).not.toHaveProperty('colFilters')
    expect(restoreFilters(roundtrip(kind, { ...legacy, filterScopes: {} }), kind)).toEqual({})
    expect(
      restoreFilters({ lang: null, colFilters: { language: new Set(['B']) } }, kind)[
        filterScope(null)
      ].colFilters
    ).toEqual({ language: new Set(['B']) })
  })
  it('旧工作状态中仅属于另一门语言的值不再排除所有记录', () => {
    const migrated = restoreFilters(
      {
        lang: 'A',
        colFilters: { tags: new Set(['B-only']) },
        favOnly: true,
        markedOnly: true,
        endingFilter: new Set(['lost'])
      },
      kind
    )
    reconcileLegacyFilters(migrated, 'A', (key) => (key === 'tags' ? ['A-only'] : []))
    expect(migrated).toEqual({})
  })
})
it('隐藏某列时各语言均解除该列限制，保留其它列以及首尾、记号和收藏条件', () => {
  const scopes = restoreFilters({}, 'lexicon')
  setColumnFilter(scopes, 'A', 'lemma', new Set(['a']))
  setColumnFilter(scopes, 'A', 'tags', new Set(['tag']))
  setColumnFilter(scopes, 'B', 'tags', new Set(['another']))
  changeFilters(scopes, 'A', { endingFilter: new Set(['b']), favOnly: true, markedOnly: true })
  forgetColumn(scopes, 'tags')
  expect(scopes[filterScope('B')]).toBeUndefined()
  expect(
    restoreFilters(roundtrip('lexicon', { filterScopes: scopes }), 'lexicon')[filterScope('A')]
  ).toEqual({
    colFilters: { lemma: new Set(['a']) },
    endingFilter: new Set(['b']),
    favOnly: true,
    markedOnly: true
  })
})
it('旧语素类型筛选迁入可见的类型列，全选后不再限制语素', () => {
  const scopes = restoreFilters({ lang: 'A', typeFilter: 'root' }, 'morphemes')
  expect(scopes[filterScope('A')].colFilters?.type).toEqual(new Set(['root']))
  setColumnFilter(scopes, 'A', 'type', null)
  expect(scopes).toEqual({})
})
