/** 每个列表各有一份筛选记忆。全部语言也有自己的范围，不借用任何单语的条件。 */
export interface TableFilters {
  colFilters?: Record<string, Set<string>>
  endingFilter?: Set<string> | null
  favOnly?: boolean
  markedOnly?: boolean
}
export type FilterScopes = Record<string, TableFilters>
export interface FilterMemory extends TableFilters {
  lang?: string | null
  filterScopes?: FilterScopes
  typeFilter?: string
}

export function filterScope(language: string | null): string {
  return language === null ? 'all' : 'lang:' + language
}

function knownColumn(kind: 'lexicon' | 'morphemes', scope: string, key: string): boolean {
  if (key === 'language') return scope === 'all'
  return kind === 'lexicon'
    ? ['lemma', 'pos', 'tags', 'dialect'].includes(key) || key.startsWith('feat:')
    : ['form', 'type', 'tags'].includes(key)
}

/** 工作状态来自磁盘，旧版只保存一份条件。仅归还给当时的语言，并丢弃单语界面不存在的语言列。 */
export function restoreFilters(memory: FilterMemory, kind: 'lexicon' | 'morphemes'): FilterScopes {
  const scopes: FilterScopes = {}
  const legacy = !memory.filterScopes
  const records =
    memory.filterScopes ?? (memory.lang === undefined ? {} : { [filterScope(memory.lang)]: memory })
  for (const [scope, saved] of Object.entries(records)) {
    if (!saved || (scope !== 'all' && !scope.startsWith('lang:'))) continue
    const cols: Record<string, Set<string>> = {}
    for (const [key, values] of Object.entries(saved.colFilters ?? {})) {
      if (!(values instanceof Set) || !knownColumn(kind, scope, key)) continue
      cols[key] = new Set(values)
    }
    if (legacy && kind === 'morphemes' && memory.typeFilter && !cols.type)
      cols.type = new Set([memory.typeFilter])
    const state: TableFilters = { colFilters: cols }
    if (kind === 'lexicon') {
      if (saved.endingFilter instanceof Set) state.endingFilter = new Set(saved.endingFilter)
      if (saved.favOnly === true) state.favOnly = true
      if (saved.markedOnly === true) state.markedOnly = true
    }
    if (hasFilters(state)) scopes[scope] = state
  }
  return scopes
}

export function hasFilters(state: TableFilters): boolean {
  // 空集合是特意选择了「全不选」，仍要提供清空入口。
  return !!(
    state.favOnly ||
    state.markedOnly ||
    state.endingFilter ||
    Object.keys(state.colFilters ?? {}).length
  )
}

export function changeFilters(
  scopes: FilterScopes,
  language: string | null,
  patch: TableFilters
): void {
  const scope = filterScope(language)
  const next = { ...scopes[scope], ...patch }
  if (hasFilters(next)) scopes[scope] = next
  else delete scopes[scope]
}
export function setColumnFilter(
  scopes: FilterScopes,
  language: string | null,
  key: string,
  selected: Set<string> | null
): void {
  const cols = { ...scopes[filterScope(language)]?.colFilters }
  if (selected && (key !== 'language' || language === null)) cols[key] = selected
  else delete cols[key]
  changeFilters(scopes, language, { colFilters: cols })
}

/**
 * 旧版切换语言可能已把异语言的条件存到当前语言名下。
 * 仅在迁移时清除没有一个选项属于本语言的限制，不干涉此后用户主动的「全不选」。
 */
export function reconcileLegacyFilters(
  scopes: FilterScopes,
  language: string | null,
  options: (key: string) => readonly string[]
): void {
  const state = scopes[filterScope(language)]
  if (!state) return
  for (const [key, values] of Object.entries(state.colFilters ?? {})) {
    if (values.size && !options(key).some((v) => values.has(v)))
      setColumnFilter(scopes, language, key, null)
  }
  if (state.endingFilter?.size && !options('ending').some((v) => state.endingFilter!.has(v)))
    changeFilters(scopes, language, { endingFilter: null })
  if (state.favOnly && !options('favorite').length)
    changeFilters(scopes, language, { favOnly: false })
  if (state.markedOnly && !options('marked').length)
    changeFilters(scopes, language, { markedOnly: false })
}

/** 列显示设置由整个项目共用，主动隐藏时所有语言都移除这列的限制。 */
export function forgetColumn(scopes: FilterScopes, key: string): void {
  for (const [scope, state] of Object.entries(scopes)) {
    if (!state.colFilters?.[key]) continue
    const cols = { ...state.colFilters }
    delete cols[key]
    const next = { ...state, colFilters: cols }
    if (hasFilters(next)) scopes[scope] = next
    else delete scopes[scope]
  }
}
