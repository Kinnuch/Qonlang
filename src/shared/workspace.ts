/** 本机工作位置，不属于项目格式，也不保存项目正文、支付信息或导入临时工程。 */
export const WORKSPACE_SECTIONS = [
  'languages',
  'phonology',
  'script',
  'soundChanges',
  'morphemes',
  'lexicon',
  'paradigms',
  'corpus',
  'phrasebook',
  'docs',
  'skin',
  'settings',
  'uiTranslate',
  'studyExport'
] as const
export type WorkspaceSection = (typeof WORKSPACE_SECTIONS)[number]
export type WorkspaceValue =
  | null
  | string
  | number
  | boolean
  | { type: 'array' | 'set'; items: WorkspaceValue[] }
  | { type: 'object' | 'map'; entries: [string, WorkspaceValue][] }
export interface WorkspaceIdentity {
  projectId: string
  path: string | null
  handleKey: string | null
}
export interface WorkspaceEditor {
  selector: string
  start: number | null
  end: number | null
  direction: 'forward' | 'backward' | 'none'
  top: number
  left: number
}
export interface WorkspaceView {
  view: Record<string, string | null> | null
  languageId: string | null
  search: string
  scroll: number
  inspectorOpen: boolean
  inspectorScroll: number
  editor: WorkspaceEditor | null
  scrolls: { key: string; top: number; left: number }[]
  memory: Record<string, WorkspaceValue>
}
export interface WorkspaceTransfer {
  position: WorkspaceView
  benchJson?: string
}
export interface WorkspaceState {
  version: 1
  projectId: string
  section: WorkspaceSection
  views: Partial<Record<WorkspaceSection, WorkspaceView>>
}
export type WorkspaceRequest =
  | { operation: 'load'; identity: WorkspaceIdentity }
  | {
      operation: 'save'
      identity: WorkspaceIdentity
      state: WorkspaceState
      positionOnly?: boolean
    }

export const WORKSPACE_MEMORY_KEYS: Record<WorkspaceSection, readonly string[]> = {
  languages: ['selectedId', 'view', 'compareIds', 'statsTab'],
  phonology: [
    'lang',
    'tab',
    'selectedPhoneme',
    'selectedOrtho',
    'orthoDir',
    'orthoView',
    'orthoTest',
    'syllTest',
    'syllInput',
    'queryDim',
    'queryVal',
    'genCount',
    'genMin',
    'genMax',
    'genLearn',
    'legacyOrthoId',
    'legacyTest'
  ],
  script: [
    'lang',
    'tab',
    'selectedScript',
    'selectedGlyph',
    'catFilter',
    'rulesView',
    'testText',
    'componentMode'
  ],
  soundChanges: ['activeId', 'view', 'selectedLine', 'selectedWord'],
  morphemes: [
    'lang',
    'selectedId',
    'mode',
    'typeFilter',
    'sortKey',
    'sortDir',
    'customOrder',
    'filterScopes',
    'colFilters',
    'editMode'
  ],
  lexicon: [
    'lang',
    'mode',
    'editMode',
    'mainView',
    'graphMode',
    'selectedId',
    'sortKey',
    'sortDir',
    'customOrder',
    'sortFromEnd',
    'endingFilter',
    'filterScopes',
    'colFilters',
    'favOnly',
    'markedOnly',
    'graphListReturn'
  ],
  paradigms: [
    'activeId',
    'view',
    'openKinds',
    'testLemma',
    'testLexemeId',
    'editVariantId',
    'layout',
    'benchMode',
    'freeInput',
    'dimFilter',
    'slotFilters'
  ],
  corpus: [
    'lang',
    'mode',
    'selectedId',
    'collapsedId',
    'folderId',
    'folderView',
    'browserFolderId',
    'browserRoot',
    'directoryRoot',
    'directoryFilter',
    'directoryCollapsed',
    'sidebarOpen',
    'exportFormat',
    'batchExampleFormat',
    'batchExampleLayout',
    'templateId'
  ],
  phrasebook: [
    'lang',
    'selectedId',
    'category',
    'folderId',
    'folderView',
    'browserFolderId',
    'browserRoot',
    'directoryRoot',
    'directoryFilter',
    'directoryCollapsed',
    'sidebarOpen'
  ],
  docs: [
    'recentDocs',
    'expandedDocGroups',
    'editorMode',
    'lang',
    'selectedId',
    'view',
    'folderId',
    'folderView',
    'directoryRoot',
    'directoryFilter',
    'directoryCollapsed',
    'sidebarOpen',
    'editorPositions'
  ],
  skin: ['tab', 'preview'],
  settings: ['section', 'selected', 'shortcutQuery', 'shortcutScope', 'shortcutStatus'],
  uiTranslate: ['code', 'group', 'onlyTodo', 'onlyStale', 'query', 'sourceLocale', 'selectedKey'],
  studyExport: ['languageId', 'tab', 'audioKind']
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const safeKey = (key: string): boolean => !['__proto__', 'prototype', 'constructor'].includes(key)
export function encodeWorkspaceValue(value: unknown, depth = 0): WorkspaceValue | undefined {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') return value.length <= 1000000 ? value : undefined
  if (depth > 8) return undefined
  if (Array.isArray(value) || value instanceof Set) {
    const items = [...value]
    if (items.length > 10000) return undefined
    const encoded = items.map((item) => encodeWorkspaceValue(item, depth + 1))
    return encoded.some((item) => item === undefined)
      ? undefined
      : { type: value instanceof Set ? 'set' : 'array', items: encoded as WorkspaceValue[] }
  }
  if (value instanceof Map || record(value)) {
    const entries = value instanceof Map ? [...value.entries()] : Object.entries(value)
    if (entries.length > 10000) return undefined
    const encoded: [string, WorkspaceValue][] = []
    for (const [key, item] of entries) {
      if (typeof key !== 'string' || !safeKey(key)) continue
      const next = encodeWorkspaceValue(item, depth + 1)
      if (next !== undefined) encoded.push([key, next])
    }
    return { type: value instanceof Map ? 'map' : 'object', entries: encoded }
  }
  return undefined
}
export function decodeWorkspaceValue(value: WorkspaceValue, depth = 0): unknown {
  if (depth > 8) throw Error('INVALID_WORKSPACE_MEMORY')
  if (!value || typeof value !== 'object') return value
  if (value.type === 'array' || value.type === 'set') {
    const items = value.items.slice(0, 10000).map((item) => decodeWorkspaceValue(item, depth + 1))
    return value.type === 'set' ? new Set(items) : items
  }
  if (!('entries' in value)) return undefined
  const entries = value.entries
    .slice(0, 10000)
    .filter(([key]) => safeKey(key))
    .map(([key, item]) => [key, decodeWorkspaceValue(item, depth + 1)] as const)
  return value.type === 'map' ? new Map(entries) : Object.fromEntries(entries)
}
export function workspaceMemory(
  section: WorkspaceSection,
  memory: Record<string, unknown>
): Record<string, WorkspaceValue> {
  const result: Record<string, WorkspaceValue> = {}
  for (const key of WORKSPACE_MEMORY_KEYS[section]) {
    // 新版已按语言记录条件，不再同时写入旧版本残留的单份筛选。
    if (
      (section === 'lexicon' || section === 'morphemes') &&
      memory.filterScopes &&
      ['colFilters', 'endingFilter', 'favOnly', 'markedOnly', 'typeFilter'].includes(key)
    )
      continue
    const encoded = encodeWorkspaceValue(memory[key])
    if (encoded !== undefined) result[key] = encoded
  }
  return result
}
export function validWorkspaceIdentity(value: unknown): value is WorkspaceIdentity {
  return (
    record(value) &&
    typeof value.projectId === 'string' &&
    value.projectId.length > 0 &&
    value.projectId.length <= 256 &&
    [value.path, value.handleKey].every(
      (item) =>
        item === null ||
        (typeof item === 'string' && item.length > 0 && item.length <= 8192 && !item.includes('\0'))
    )
  )
}
const position = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100000000, value)) : 0
export function normalizeWorkspaceState(value: unknown, projectId: string): WorkspaceState | null {
  if (
    !record(value) ||
    value.version !== 1 ||
    value.projectId !== projectId ||
    !WORKSPACE_SECTIONS.includes(value.section as WorkspaceSection) ||
    !record(value.views)
  )
    return null
  const views: WorkspaceState['views'] = {}
  for (const section of WORKSPACE_SECTIONS) {
    const source = value.views[section]
    if (!record(source)) continue
    const view: Record<string, string | null> = {}
    if (record(source.view))
      for (const [key, item] of Object.entries(source.view))
        if (safeKey(key) && (item === null || (typeof item === 'string' && item.length <= 4096)))
          view[key] = item
    const memory: Record<string, WorkspaceValue> = {}
    if (record(source.memory))
      for (const key of WORKSPACE_MEMORY_KEYS[section])
        if (key in source.memory) {
          try {
            const decoded = decodeWorkspaceValue(source.memory[key] as WorkspaceValue),
              encoded = encodeWorkspaceValue(decoded)
            if (encoded !== undefined) memory[key] = encoded
          } catch {
            /* 损坏的单项偏好不影响其余位置。 */
          }
        }
    let editor: WorkspaceEditor | null = null
    if (
      record(source.editor) &&
      typeof source.editor.selector === 'string' &&
      source.editor.selector.length <= 2048
    )
      editor = {
        selector: source.editor.selector,
        start: source.editor.start === null ? null : position(source.editor.start),
        end: source.editor.end === null ? null : position(source.editor.end),
        direction:
          source.editor.direction === 'forward' || source.editor.direction === 'backward'
            ? source.editor.direction
            : 'none',
        top: position(source.editor.top),
        left: position(source.editor.left)
      }
    const scrolls = Array.isArray(source.scrolls)
      ? source.scrolls
          .filter(record)
          .filter((item) => typeof item.key === 'string' && item.key.length <= 100)
          .slice(0, 30)
          .map((item) => ({
            key: item.key as string,
            top: position(item.top),
            left: position(item.left)
          }))
      : []
    views[section] = {
      view: Object.keys(view).length ? view : null,
      languageId: typeof source.languageId === 'string' ? source.languageId : null,
      search: typeof source.search === 'string' ? source.search.slice(0, 1000000) : '',
      scroll: position(source.scroll),
      inspectorOpen: source.inspectorOpen !== false,
      inspectorScroll: position(source.inspectorScroll),
      editor,
      scrolls,
      memory
    }
  }
  return {
    version: 1,
    projectId,
    section: value.section as WorkspaceSection,
    views
  }
}

/** 仅在同一工程窗口间交接；工作台草稿不写入本机位置文件。 */
export function normalizeWorkspaceTransfer(
  section: WorkspaceSection,
  value: unknown
): WorkspaceTransfer | null {
  if (!record(value)) return null
  const position = normalizeWorkspaceState(
    { version: 1, projectId: 'module-transfer', section, views: { [section]: value.position } },
    'module-transfer'
  )?.views[section]
  if (!position) return null
  const transfer: WorkspaceTransfer = { position }
  if ((section === 'corpus' || section === 'phrasebook') && Object.hasOwn(value, 'benchJson')) {
    if (typeof value.benchJson !== 'string' || value.benchJson.length > 16000000) return null
    try {
      const bench = JSON.parse(value.benchJson)
      if (
        bench !== null &&
        (!record(bench) ||
          !Object.hasOwn(bench, 'targetId') ||
          (bench.targetId !== null && typeof bench.targetId !== 'string') ||
          typeof bench.initial !== 'string' ||
          (bench.glossLang !== undefined &&
            (typeof bench.glossLang !== 'string' || !safeKey(bench.glossLang))))
      )
        return null
      transfer.benchJson = value.benchJson
    } catch {
      return null
    }
  }
  return transfer
}
