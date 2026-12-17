import { visibleSearch } from '$lib/core/visibleSearch'
import type { DupPair } from '$lib/core/sentenceDedup'
import { platform, DEFAULT_PREFS, type Prefs } from '$lib/platform'
import { normalizeShortcuts } from '../../../../shared/shortcuts'
import { i18n, t } from '$lib/i18n/index.svelte'
import { applySkin } from '$lib/skin/apply'
import { DEFAULT_SKIN, EMPTY_FONTS } from '$lib/skin/presets'
import { cardHiddenBlocks, sizesFromScales } from '$lib/ui/cardBlocks'
import { corpusTextSize } from '$lib/ui/corpusTextSize'
import {
  normalizeAnalysisHardware,
  normalizeAnalysisPreferences,
  resolveAnalysisBudget,
  analysisHardwareKey,
  configureAnalysisBudget,
  type AnalysisHardware,
  type AnalysisBudgetUpdate,
  type AnalysisKey
} from '$lib/core/analysisBudget'
import { clearGlossCaches } from '$lib/engine/gloss'
import { fontSizeMap } from '$lib/skin/fontSizes'
import {
  normalizeWorkspaceState,
  normalizeWorkspaceTransfer,
  type WorkspaceTransfer,
  workspaceMemory,
  decodeWorkspaceValue,
  type WorkspaceIdentity,
  type WorkspaceState,
  type WorkspaceView,
  type WorkspaceEditor
} from '../../../../shared/workspace'
import type { ModuleNavigation } from '../../../../shared/module-windows'
import { workingEditor, workingScrolls, restoreWorkingDom } from '$lib/ui/workingDom'
import { captureDocumentPosition, type DocumentPosition } from '$lib/ui/documentPosition'
import {
  captureHistoryLocation,
  restoreHistoryField,
  type HistoryLocation
} from '$lib/ui/historyLocation'

/** ui.choose 的一个选项：danger 画成红色按钮，primary 画成主按钮 */
export interface ChoiceOption {
  value: string
  label: string
  danger?: boolean
  primary?: boolean
}

export type Section =
  | 'languages'
  | 'phonology'
  | 'script'
  | 'soundChanges'
  | 'morphemes'
  | 'lexicon'
  | 'paradigms'
  | 'corpus'
  | 'phrasebook'
  | 'docs'
  | 'skin'
  | 'settings'
  /** 自带插件「界面翻译」开着时才出现在导航里（所以不在 SECTIONS 里） */
  | 'uiTranslate'
  /** 「设置 → 导出」里点「导出学习包」进的页面（不在导航里） */
  | 'studyExport'

export const SECTIONS: Section[] = [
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
  'settings'
]

/** 再点一次导航按钮会回到上一个页面的：临时去一下就回来的页面；其他模块再点一次停在原地 */
export const TOGGLE_BACK_SECTIONS: ReadonlySet<Section> = new Set<Section>(['skin', 'settings'])

export interface Toast {
  id: number
  message: string
  /** crash：页面出错的红色条，不自动消失，要手动关 */
  kind: 'info' | 'error' | 'crash'
  /** 出错条的标题（出错的地方） */
  title?: string
  action?: { label: string; run: () => void }
  secondary?: { label: string; run: () => void }
  timeout: number
}

let toastSeq = 0

/** 页面报上来的当前位置：选中的对象（kind + id）、当前语言（lang），以及子页、视图、窗口这些，都是短字符串 */
export type PageView = Record<string, string | null>

/** 「返回」要回到的地方：页面、那一页的位置、列表滚到哪、搜索框里写着什么 */
export interface NavEntry {
  section: Section
  view: PageView | null
  scroll: number
  search: string
  reading?: DocumentPosition
}

const sameView = (a: PageView | null | undefined, b: PageView | null | undefined): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

class UiState {
  /** 支持开发单独显示，原项目与页面保留在内存里；金额只记输入，不记付款资料。 */
  supportOpen = $state(false)
  supportAmount = $state('6.00')
  section = $state<Section>('languages')
  /** 顶栏统一搜索框的内容；换页面时清空，各页面按自己的字段过滤 */
  searchText = $state('')
  visibleSearch = $derived(visibleSearch(this.searchText, this.section))
  get search(): string {
    return this.visibleSearch.data
  }
  set search(value: string) {
    this.searchText = value
  }
  /** 上一个页面（再次点击当前页的导航按钮时回到它） */
  previousSection = $state<Section | null>(null)
  inspectorOpen = $state(true)
  /** 右侧检视器里正开着规则语法说明；syntaxAnchor 是要滚到的那一节 */
  syntaxOpen = $state(false)
  syntaxAnchor = $state('')
  /** 本次启动已查看规则语法；关闭项目或面板后仍然有效。 */
  syntaxSeenThisSession = $state(false)
  openSyntax(anchor = ''): void {
    this.syntaxSeenThisSession = true
    this.syntaxAnchor = anchor
    this.syntaxOpen = true
    this.inspectorOpen = true
  }

  /** 走过的位置（最多 100 步），供「返回」 */
  navHistory = $state<NavEntry[]>([])
  canBack = $derived(this.navHistory.length > 0)
  /** 各页面最近报上来的位置与滚动（不需要响应式） */
  private views: Partial<Record<Section, PageView>> = {}
  private viewReaders: Partial<Record<Section, () => PageView>> = {}
  private viewGeneration = $state(0)
  private historyRestoreGeneration = 0
  private scrolls: Partial<Record<Section, number>> = {}
  /** 跳转、返回之后这一小会儿里，页面自己调整位置（选中目标、切语言）不另记一步 */
  private quietUntil = 0
  /** 由项目状态注册进来：读写当前语言、判断记下的对象还在不在（ui 不直接 import 项目状态） */
  navAccess: {
    getLanguage: () => string | null
    setLanguage: (id: string | null) => void
    exists: (kind: string, id: string) => boolean
    languageOf?: (kind: string, id: string) => string | null
  } | null = null
  /** 「返回」时交给页面恢复的位置 */
  restoreReq = $state<{
    section: Section
    view: PageView | null
    scroll: number
    reading?: DocumentPosition
    history?: boolean
    working?: boolean
  } | null>(null)
  /**
   * 页面状态记忆：离开页面时的筛选、排序、子页、选中项、测试台输入……回到这一页接着用。
   * 只在内存里，关项目清空；「返回」时 takeRestore 给的位置再盖上去。
   */
  private memory: Partial<Record<Section, Record<string, unknown>>> = {}
  memo<T extends object>(section: Section): Partial<T> {
    return (this.memory[section] ??= {}) as Partial<T>
  }
  isModuleWindow = false
  moduleRedirect: ((navigation: ModuleNavigation) => boolean) | null = null
  workingReady: Promise<void> = Promise.resolve()
  nextWorkingTransfer: WorkspaceTransfer | null = null
  /** 子窗接收视图后才转移未保存的工作台草稿。打开期间继续编辑的草稿仍留在主窗。 */
  releaseDetachedView(section: Section, sent?: WorkspaceTransfer): void {
    if (this.isModuleWindow) return
    const memo = this.memory[section]
    if (sent?.benchJson !== undefined && JSON.stringify(memo?.bench ?? null) !== sent.benchJson)
      return
    if (section === this.section) {
      const next =
        this.previousSection && this.previousSection !== section
          ? this.previousSection
          : section === 'languages'
            ? 'lexicon'
            : 'languages'
      this.go(next, { focusEditor: false })
    }
    if (memo && sent?.benchJson !== undefined) memo.bench = null
  }
  snapshotModuleView(section: Section): WorkspaceTransfer | undefined {
    const position =
      section === this.section ? this.captureWorkingView() : this.workingViews[section]
    if (!position) return undefined
    const transfer: WorkspaceTransfer = { position }
    if (section === 'corpus' || section === 'phrasebook') {
      const json = JSON.stringify(this.memory[section]?.bench ?? null)
      if (json.length > 16000000) throw Error('WORKSPACE_DRAFT_TOO_LARGE')
      transfer.benchJson = json
    }
    return transfer
  }
  moduleDraftConflict(section: Section, source: unknown, includeEmpty = false): boolean {
    const transfer = normalizeWorkspaceTransfer(section, source)
    if (!transfer?.benchJson || transfer.benchJson === 'null') return false
    const existing = this.memory[section]?.bench ?? null
    if (existing === null) return includeEmpty && this.section === section
    try {
      return JSON.stringify(existing) !== transfer.benchJson
    } catch {
      return true
    }
  }
  acceptModuleView(
    section: Section,
    source: unknown,
    options: { activate?: boolean } = {}
  ): boolean {
    const transfer = normalizeWorkspaceTransfer(section, source)
    if (!transfer) return false
    if (options.activate === false) {
      if (this.moduleDraftConflict(section, transfer, true)) return false
      if (this.section === section || this.memory[section]?.bench) return true
    }
    if (options.activate !== false) {
      this.workingGeneration++
      this.workingInteractions++
      this.workingHydrating = false
    }
    const memory: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(transfer.position.memory))
      memory[key] = decodeWorkspaceValue(value)
    if (transfer.benchJson !== undefined)
      memory.bench = JSON.parse(transfer.benchJson) ?? this.memory[section]?.bench ?? null
    this.memory[section] = memory
    this.workingViews[section] = transfer.position
    if (transfer.position.editor) {
      this.workingEditors[section] = transfer.position.editor
      this.workingEditorKeys[section] = JSON.stringify([
        transfer.position.view?.id ?? null,
        transfer.position.view?.glyph ?? null
      ])
    } else {
      delete this.workingEditors[section]
      delete this.workingEditorKeys[section]
    }
    if (options.activate !== false) {
      this.pluginPage = null
      this.applyWorkingView(section, true)
    }
    this.saveWorkingStateSoon()
    return true
  }
  private workingIdentity: WorkspaceIdentity | null = null
  private workingViews: WorkspaceState['views'] = {}
  private workingEditors: Partial<Record<Section, WorkspaceEditor>> = {}
  private workingOwners = new WeakMap<Element, { section: Section; key: string }>()
  private workingEditorKeys: Partial<Record<Section, string>> = {}
  private workingViewKey(section: Section): string {
    const view = this.currentView(section)
    return JSON.stringify([view?.id ?? null, view?.glyph ?? null])
  }
  private workingTimer: ReturnType<typeof setTimeout> | null = null
  private workingGeneration = 0
  private workingInteractions = 0
  private workingHydrating = false
  private workingErrorShown = false
  nextWorkingSection: Section | null = null
  markWorkingInteraction(): void {
    this.workingInteractions++
    this.saveWorkingStateSoon()
  }
  markWorkingFocus(element: Element): void {
    this.workingOwners.set(element, {
      section: this.section,
      key: this.workingViewKey(this.section)
    })
    this.rememberWorkingEditor(element)
  }
  rememberWorkingEditor(element: Element): void {
    const owner = this.workingOwners.get(element),
      section = owner?.section ?? this.section
    const editor = workingEditor(element)
    if (editor) {
      this.workingEditors[section] = editor
      this.workingEditorKeys[section] = owner?.key ?? this.workingViewKey(section)
    }
    this.saveWorkingStateSoon()
  }
  private captureWorkingView(): WorkspaceView {
    const location = this.captureHistoryLocation(),
      previous = this.workingViews[this.section]
    const active = typeof document === 'undefined' ? null : document.activeElement
    const owner = active ? this.workingOwners.get(active) : undefined
    const key = this.workingViewKey(this.section)
    const editor =
      active && (owner === undefined || (owner.section === this.section && owner.key === key))
        ? workingEditor(active)
        : null
    const same =
      previous?.view?.id === location.view?.id && previous?.view?.glyph === location.view?.glyph
    const view: WorkspaceView = {
      view: location.view,
      languageId: location.languageId,
      search: this.searchText,
      scroll: location.scroll,
      inspectorOpen: this.inspectorOpen,
      inspectorScroll: location.inspectorScroll,
      editor:
        editor ??
        (this.workingEditorKeys[this.section] === key ? this.workingEditors[this.section] : null) ??
        (same ? (previous?.editor ?? null) : null),
      scrolls: typeof document === 'undefined' ? [] : workingScrolls(),
      memory: workspaceMemory(this.section, this.memory[this.section] ?? {})
    }
    if (view.view?.multiple === '1') {
      const key = this.section === 'script' ? 'glyph' : 'id'
      view.view = { ...view.view, [key]: null }
      view.memory[this.section === 'script' ? 'selectedGlyph' : 'selectedId'] = null
      view.editor = null
    }
    if (typeof document !== 'undefined' && this.section === 'settings') {
      const main = document.querySelector<HTMLElement>('[data-working-scroll="shell-main"]'),
        items = [...document.querySelectorAll<HTMLElement>('[data-settings-section]')]
      const anchor = main
        ? (items
            .filter(
              (item) => item.getBoundingClientRect().top <= main.getBoundingClientRect().top + 45
            )
            .at(-1) ?? items[0])
        : null
      if (anchor && main)
        view.view = {
          ...(view.view ?? {}),
          settingsAnchor: anchor.dataset.settingsSection!,
          settingsOffset: String(
            anchor.getBoundingClientRect().top - main.getBoundingClientRect().top
          )
        }
    }
    this.workingViews[this.section] = view
    return view
  }
  saveWorkingStateSoon(): void {
    if (!this.workingIdentity || this.workingHydrating) return
    if (this.workingTimer) clearTimeout(this.workingTimer)
    this.workingTimer = setTimeout(() => {
      this.workingTimer = null
      void this.flushWorkingState()
    }, 350)
  }
  flushWorkingState(): Promise<void> {
    if (this.workingTimer) clearTimeout(this.workingTimer)
    this.workingTimer = null
    const identity = this.workingIdentity
    if (!identity || this.workingHydrating) return Promise.resolve()
    const state: WorkspaceState = {
      version: 1,
      projectId: identity.projectId,
      section: this.section,
      views: { [this.section]: this.captureWorkingView() }
    }
    return platform
      .workspace({ operation: 'save', identity, state, positionOnly: this.isModuleWindow })
      .then((ok) => {
        if (ok === false) throw Error('WORKSPACE_SAVE_FAILED')
      })
      .catch(() => {
        if (!this.workingErrorShown) {
          this.workingErrorShown = true
          this.error(t('moduleWindows.positionSaveFailed'))
        }
      })
  }
  async retargetWorkingState(identity: WorkspaceIdentity): Promise<void> {
    await this.flushWorkingState()
    this.workingIdentity = identity
    const state: WorkspaceState = {
      version: 1,
      projectId: identity.projectId,
      section: this.section,
      views: { ...this.workingViews, [this.section]: this.captureWorkingView() }
    }
    await platform
      .workspace({ operation: 'save', identity, state, positionOnly: this.isModuleWindow })
      .catch(() => false)
  }
  attachWorkingState(identity: WorkspaceIdentity): Promise<void> {
    const task = this.hydrateWorkingState(identity)
    this.workingReady = task
    return task
  }
  private async hydrateWorkingState(identity: WorkspaceIdentity): Promise<void> {
    this.workingIdentity = identity
    const preferred = this.nextWorkingSection,
      transfer = this.nextWorkingTransfer
    this.nextWorkingSection = null
    this.nextWorkingTransfer = null
    if (this.isModuleWindow && preferred) this.section = preferred
    const generation = ++this.workingGeneration,
      interactions = this.workingInteractions
    const loaded = await platform.workspace({ operation: 'load', identity }).catch(() => null)
    if (generation !== this.workingGeneration || this.workingIdentity !== identity) return
    let state = normalizeWorkspaceState(loaded, identity.projectId)
    if (preferred && transfer) {
      const incoming = normalizeWorkspaceTransfer(preferred, transfer)
      if (incoming)
        state = {
          version: 1,
          projectId: identity.projectId,
          section: preferred,
          ...state,
          views: { ...state?.views, [preferred]: incoming.position }
        }
    }
    if (!state) {
      if (preferred) this.section = preferred
      return
    }
    this.workingViews = state.views
    for (const [section, view] of Object.entries(state.views)) {
      if (!view || (interactions !== this.workingInteractions && section === this.section)) continue
      const memory: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(view.memory))
        memory[key] = decodeWorkspaceValue(value)
      this.memory[section as Section] = memory
      if (view.editor) {
        this.workingEditors[section as Section] = view.editor
        this.workingEditorKeys[section as Section] = JSON.stringify([
          view.view?.id ?? null,
          view.view?.glyph ?? null
        ])
      }
    }
    if (interactions !== this.workingInteractions) return
    if (preferred && transfer?.benchJson !== undefined)
      this.memory[preferred]!.bench = JSON.parse(transfer.benchJson)
    this.workingHydrating = true
    // 检视器属于整个窗口。只在打开项目时读取一次，之后切模块保留最近一次展开或收起。
    this.inspectorOpen = state.views[preferred ?? state.section]?.inspectorOpen ?? true
    this.applyWorkingView(preferred ?? state.section, true)
    queueMicrotask(() => {
      if (generation === this.workingGeneration) this.workingHydrating = false
    })
  }
  private applyWorkingView(section: Section, remount = false, focusEditor = true): void {
    const saved = this.workingViews[section]
    this.section = section
    // 重开工程或接收独立窗口时还原完整位置；普通模块切换沿用顶栏当前语言。
    const languageChanged =
      !remount && this.navAccess && saved?.languageId !== this.navAccess.getLanguage()
    if (!saved || (languageChanged && saved.view && 'lang' in saved.view)) {
      this.searchText = ''
      this.restoreReq = null
      return
    }
    const view = saved.view ? { ...saved.view } : null
    if (view?.kind && view.id && this.navAccess && !this.navAccess.exists(view.kind, view.id))
      view.id = null
    const lang = saved.languageId
    if (remount && this.navAccess && (lang === null || this.navAccess.exists('language', lang)))
      this.navAccess.setLanguage(lang)
    if (view && 'lang' in view) view.lang = this.navAccess?.getLanguage() ?? null
    this.quiet()
    this.searchText = saved.search
    this.restoreReq = { section, view, scroll: saved.scroll, working: true }
    this.scrolls[section] = saved.scroll
    if (remount) this.pageNonce++
    const generation = ++this.historyRestoreGeneration
    if (typeof document !== 'undefined')
      restoreWorkingDom(
        { ...saved, view },
        () => this.section === section && generation === this.historyRestoreGeneration,
        { focus: focusEditor }
      )
    if (typeof document !== 'undefined') this.restoreScroll(section, saved.scroll)
  }
  /** 这一页上次离开时主列表滚到哪 */
  lastScroll(section: Section): number {
    return this.scrolls[section] ?? 0
  }
  /** 多选离开模块后完全解选；返回历史也不能重新亮起组内最后一个对象。 */
  clearViewSelection(
    section: Section,
    viewKey: 'id' | 'glyph' = 'id',
    memoryKey = 'selectedId'
  ): void {
    if (this.memory[section]) this.memory[section]![memoryKey] = null
    if (this.views[section]) this.views[section] = { ...this.views[section], [viewKey]: null }
    this.navHistory = this.navHistory.map((entry) =>
      entry.section === section && entry.view
        ? { ...entry, view: { ...entry.view, [viewKey]: null } }
        : entry
    )
    if (this.restoreReq?.section === section && this.restoreReq.view)
      this.restoreReq = { ...this.restoreReq, view: { ...this.restoreReq.view, [viewKey]: null } }
    const working = this.workingViews[section]
    if (working) {
      if (working.view) working.view = { ...working.view, [viewKey]: null }
      working.memory[memoryKey] = null
      working.editor = null
      delete this.workingEditors[section]
    }
  }
  /** 这次进页面是「返回」带来的：滚动交给 takeRestore，页面自己不另外恢复 */
  restoring(section: Section): boolean {
    return this.restoreReq?.section === section
  }

  resetHistory(): void {
    if (this.workingTimer) clearTimeout(this.workingTimer)
    this.workingTimer = null
    this.workingIdentity = null
    this.workingViews = {}
    this.workingEditors = {}
    this.workingEditorKeys = {}
    this.workingGeneration++
    this.workingHydrating = false
    this.navHistory = []
    this.previousSection = null
    this.views = {}
    this.viewReaders = {}
    this.viewGeneration++
    this.historyRestoreGeneration++
    this.restoreReq = null
    for (const section of Object.keys(this.scrollGen) as Section[])
      this.cancelScrollRestore(section)
    this.scrolls = {}
    this.memory = {}
  }
  private quiet(): void {
    this.quietUntil = performance.now() + 700
  }
  private snapshot(): NavEntry {
    return {
      section: this.section,
      view: this.currentView(this.section),
      scroll: this.scrolls[this.section] ?? 0,
      search: this.searchText
    }
  }
  private push(entry: NavEntry): void {
    const last = this.navHistory[this.navHistory.length - 1]
    if (entry.section === 'docs' && entry.view?.id)
      entry.reading = captureDocumentPosition(entry.view.id)
    // 同一篇文章连续跳到两个小节时，页面 ID 没变，但返回栈必须保留两个出发位置。
    const moved =
      entry.section === 'docs' &&
      last?.reading &&
      entry.reading &&
      (['visual', 'preview', 'source'] as const).some((side) => {
        const before = last.reading?.[side],
          after = entry.reading?.[side]
        return (
          before &&
          after &&
          (Math.abs(before.top - after.top) > 1 || Math.abs(before.left - after.left) > 1)
        )
      })
    if (!moved && last && last.section === entry.section && sameView(last.view, entry.view)) {
      if (entry.reading) last.reading = entry.reading
      return
    }
    this.navHistory = [...this.navHistory.slice(-99), entry]
  }
  /**
   * 页面报位置：选中了别的对象、切了子页、打开了关系图、换了语言……跟上一次不一样，就把上一次记成一步。
   * 跳转、返回之后页面自己调整的那一下不记。
   */
  reportView(section: Section, source: PageView | (() => PageView)): (() => void) | undefined {
    void this.viewGeneration
    const reader = typeof source === 'function' ? source : null
    const view = reader ? reader() : (source as PageView)
    if (reader) this.viewReaders[section] = reader
    const cleanup = reader
      ? () => {
          if (this.viewReaders[section] === reader) delete this.viewReaders[section]
        }
      : undefined
    const prev = this.views[section]
    this.views[section] = view
    if (section === this.section) this.saveWorkingStateSoon()
    if (section !== this.section || !prev || sameView(prev, view)) return cleanup
    if (performance.now() < this.quietUntil) return cleanup
    this.push({ section, view: prev, scroll: this.scrolls[section] ?? 0, search: this.searchText })
    return cleanup
  }
  /** 主列表滚到哪（navScroll 动作报上来） */
  noteScroll(section: Section, top: number): void {
    this.scrolls[section] = top
    if (section === this.section) this.saveWorkingStateSoon()
  }
  back(): void {
    while (this.navHistory.length) {
      const prev = this.navHistory[this.navHistory.length - 1]
      this.navHistory = this.navHistory.slice(0, -1)
      const v = prev.view
      // 指向已经删掉的东西的那一步直接跳过
      if (v?.kind && v.id && this.navAccess && !this.navAccess.exists(v.kind, v.id)) continue
      this.quiet()
      // 先换回当时的语言（那门语言删了就不换）：别的语言的列表里找不到原来那条
      const lang = v && 'lang' in v ? v.lang : undefined
      if (
        this.navAccess &&
        lang !== undefined &&
        lang !== this.navAccess.getLanguage() &&
        (lang === null || this.navAccess.exists('language', lang))
      )
        this.navAccess.setLanguage(lang)
      this.searchText = prev.search
      this.restoreReq = {
        section: prev.section,
        view: v,
        scroll: prev.scroll,
        reading: prev.reading
      }
      if (prev.section !== this.section) {
        this.previousSection = this.section
        this.section = prev.section
      }
      return
    }
  }
  takeRestore(section: Section): {
    view: PageView | null
    scroll: number
    reading?: DocumentPosition
    history?: boolean
    working?: boolean
  } | null {
    const r = this.restoreReq
    if (!r || r.section !== section) return null
    this.restoreReq = null
    return r
  }
  /** 每个页面滚动恢复的轮次：跳转定位要自己滚时加一，还在重试的恢复就不再往回拉 */
  private scrollGen: Partial<Record<Section, number>> = {}
  /** 恢复主列表的滚动：列表可能还在渲染，多试几帧 */
  restoreScroll(section: Section, top: number): void {
    const gen = (this.scrollGen[section] = (this.scrollGen[section] ?? 0) + 1)
    let tries = 12
    const apply = (): void => {
      if (this.scrollGen[section] !== gen) return
      const el = document.querySelector<HTMLElement>(`[data-nav-scroll="${section}"]`)
      if (el) el.scrollTop = top
      if ((!el || Math.abs(el.scrollTop - top) > 2) && tries-- > 0) requestAnimationFrame(apply)
    }
    requestAnimationFrame(apply)
  }
  /** 跳过来定位时调：这一页进来时排队的「恢复上次滚动位置」停手，不跟定位抢 */
  cancelScrollRestore(section: Section): void {
    this.scrollGen[section] = (this.scrollGen[section] ?? 0) + 1
  }
  /** 刷新当前页：主区按它重新挂一遍（页面状态照旧从记忆里读回来） */
  pageNonce = $state(0)
  /** 眼下在哪个插件页（不在插件页时为 null）；插件页占着主区，模块按钮一点就回去 */
  pluginPage = $state<string | null>(null)
  /** 打开插件注册的页面 */
  goPlugin(id: string): void {
    if (this.moduleRedirect?.({ section: this.section, pluginId: id })) return
    if (this.pluginPage === id) return
    this.push(this.snapshot())
    this.quiet()
    this.searchText = ''
    this.pluginPage = id
  }
  go(s: Section, options: { focusEditor?: boolean } = {}): void {
    if (this.moduleRedirect?.({ section: s })) return
    this.pluginPage = null
    if (s === this.section) {
      // 再点一次当前页的导航按钮：皮肤、设置回到上一个页面；语言、词库这些模块停在原地不动
      if (TOGGLE_BACK_SECTIONS.has(s) && this.previousSection && this.previousSection !== s) {
        void this.flushWorkingState()
        this.push(this.snapshot())
        this.quiet()
        const back = this.previousSection
        this.previousSection = s
        this.applyWorkingView(back)
      }
      return
    }
    void this.flushWorkingState()
    this.push(this.snapshot())
    this.quiet()
    this.previousSection = this.section
    this.applyWorkingView(s, false, options.focusEditor)
  }
  /**
   * 图文引导带着切界面：不记进「返回」历史，讲完由引导自己恢复。
   * view 走各页面自己的位置恢复机制（跟「返回」同一套），传进来的几项盖在页面当前的位置上，
   * 没提到的（选中的对象、当前语言）保持原样。
   */
  tourGo(section: Section, view?: PageView | null): void {
    if (this.moduleRedirect?.({ section })) return
    this.pluginPage = null
    this.quiet()
    if (this.section !== section) this.section = section
    if (!view) return
    this.restoreReq = {
      section,
      view: { ...(this.views[section] ?? {}), ...view },
      scroll: this.scrolls[section] ?? 0
    }
  }
  /** 这一页眼下报上来的位置（引导记下来，讲完照原样切回去） */
  currentView(section: Section): PageView | null {
    return this.viewReaders[section]?.() ?? this.views[section] ?? null
  }
  captureHistoryLocation(): HistoryLocation {
    return captureHistoryLocation(
      this.snapshot(),
      this.navAccess?.getLanguage() ?? null,
      this.inspectorOpen
    )
  }
  restoreHistoryLocation(location: HistoryLocation): void {
    if (this.moduleRedirect?.({ section: location.section, location })) return
    this.push(this.snapshot())
    this.quiet()
    this.pluginPage = null
    const view = location.view ? { ...location.view } : null
    if (view?.kind && view.id && this.navAccess && !this.navAccess.exists(view.kind, view.id))
      view.id = null
    const ownerLanguage =
      view?.kind && view.id ? this.navAccess?.languageOf?.(view.kind, view.id) : null
    const language =
      location.languageId !== null && ownerLanguage ? ownerLanguage : location.languageId
    if (this.navAccess && (language === null || this.navAccess.exists('language', language)))
      this.navAccess.setLanguage(language)
    if (view && 'lang' in view) view.lang = language
    this.searchText = location.search
    if (location.field?.inspector) this.inspectorOpen = true
    this.syntaxOpen = false
    this.restoreReq = { section: location.section, view, scroll: location.scroll, history: true }
    if (this.section !== location.section) {
      this.previousSection = this.section
      this.section = location.section
    }
    const generation = ++this.historyRestoreGeneration
    restoreHistoryField(
      { ...location, view },
      () => generation === this.historyRestoreGeneration && this.section === location.section
    )
  }
  /** 新建项目后要自动打开的导入向导 */
  pendingImport = $state<'csv' | null>(null)
  /** 跳到词库页时要选中的词位 */
  pendingLexemeId = $state<string | null>(null)
  /**
   * 跳到词库新建词条时预先填好的（译文工作台里「没有找到对应的词」点过来的：释义填好那一段）。
   * 只有 jump('lexicon', 'new', 'lexeme') 那一次取走，不会带进之后手点的「新增词条」
   */
  lexemeDraft: { definition: Record<string, string> } | null = null
  /** 命令面板等跳转后要选中的对象：各页面按 kind 取走 */
  pendingSelect = $state<{ kind: string; id: string } | null>(null)
  /**
   * 选中之后还要定位到里面的哪一小块（音变的阶段、构形的槽位）：
   * 页面 takePending 拿到 id 之后紧接着用 takePendingSub 取走
   */
  pendingSub: string | null = null
  /** 跳到语料某一句之后，直接打开第 at 个词的「应该是哪个词」（开始页画廊的铅笔）；index 是切分里的第几段 */
  pendingWordEdit: { sentenceId: string; at: number; index: number | null } | null = null
  /** 命令面板开关 */
  paletteOpen = $state(false)
  /** 应用内输入框请求（Electron 不支持 window.prompt） */
  promptReq = $state<{ title: string; value: string; resolve: (v: string | null) => void } | null>(
    null
  )
  prompt(title: string, value = ''): Promise<string | null> {
    return new Promise((resolve) => {
      if (this.promptReq) this.promptReq.resolve(null)
      this.promptReq = { title, value, resolve }
    })
  }
  /** 危险操作的确认框：确认了才返回 true */
  confirmReq = $state<{
    title: string
    body: string
    okLabel: string
    review?: import('$lib/mcp/review').McpReview
    resolve: (v: boolean) => void
  } | null>(null)
  confirm(
    title: string,
    body = '',
    okLabel = '',
    review?: import('$lib/mcp/review').McpReview
  ): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.confirmReq) this.confirmReq.resolve(false)
      this.confirmReq = { title, body, okLabel, resolve, review }
    })
  }
  /**
   * 几个选项挑一个的对话框（保存冲突：覆盖 / 另存为 / 先不保存；只给一项就是一句提醒）。
   * 返回挑的那一项的 value，按 Esc 或点对话框外面返回 null
   */
  chooseReq = $state<{
    title: string
    body: string
    options: ChoiceOption[]
    resolve: (v: string | null) => void
  } | null>(null)
  choose(title: string, body: string, options: ChoiceOption[]): Promise<string | null> {
    return new Promise((resolve) => {
      if (this.chooseReq) this.chooseReq.resolve(null)
      this.chooseReq = { title, body, options, resolve }
    })
  }
  /** 语料查重确认框：返回用户勾选要合并的那些 */
  mergeReq = $state<{ pairs: DupPair[]; resolve: (v: DupPair[]) => void } | null>(null)
  askMerge(pairs: DupPair[]): Promise<DupPair[]> {
    return new Promise((resolve) => {
      if (this.mergeReq) this.mergeReq.resolve([])
      this.mergeReq = { pairs, resolve }
    })
  }
  /**
   * 跳到某页并选中某对象。languageId：目标在哪门语言——先记下原来的位置再切语言，
   * 「返回」才回得到原来那门语言。
   */
  jump(section: Section, kind: string, id: string, languageId?: string | null, sub?: string): void {
    if (
      this.moduleRedirect?.({
        section,
        target: { kind, id, languageId, sub },
        ...(section === 'lexicon' && kind === 'new' && this.lexemeDraft
          ? { lexemeDraft: { definition: { ...this.lexemeDraft.definition } } }
          : {})
      })
    )
      return
    this.push(this.snapshot())
    this.quiet()
    if (languageId !== undefined && this.navAccess && languageId !== this.navAccess.getLanguage())
      this.navAccess.setLanguage(languageId)
    this.pendingSub = sub || null
    // 快速连续点击时只保留最近的目标，避免以后切回另一个模块时消费过期的跳转。
    this.pendingLexemeId = kind === 'lexeme' ? id : null
    this.pendingSelect = kind === 'lexeme' ? null : { kind, id }
    if (this.section !== section) {
      this.searchText = ''
      this.previousSection = this.section
      this.section = section
    }
  }
  takePending(kind: string): string | null {
    if (this.pendingSelect?.kind !== kind) return null
    const id = this.pendingSelect.id
    this.pendingSelect = null
    return id
  }
  /** 取走要定位的那一小块（紧跟在 takePending 后面调；没有就是 null） */
  takePendingSub(): string | null {
    const sub = this.pendingSub
    this.pendingSub = null
    return sub
  }
  prefs = $state<Prefs>({ ...DEFAULT_PREFS })
  prefsLoaded = $state(false)
  analysisHardware = $state<AnalysisHardware>(normalizeAnalysisHardware(null))
  analysis = $state(resolveAnalysisBudget({}, this.analysisHardware))
  analysisPreferenceRevision = $state(0)
  private analysisListening = false
  private applyAnalysisPreferences(value: unknown): void {
    const prefs = normalizeAnalysisPreferences(value),
      resolved = resolveAnalysisBudget(prefs, this.analysisHardware)
    const changed =
      JSON.stringify(this.prefs.analysisBudget ?? {}) !== JSON.stringify(prefs) ||
      JSON.stringify(this.analysis) !== JSON.stringify(resolved)
    this.prefs.analysisBudget = prefs
    this.analysis = resolved
    if (configureAnalysisBudget(resolved.values)) clearGlossCaches()
    if (changed) this.analysisPreferenceRevision++
  }
  private async loadAnalysisPreferences(): Promise<void> {
    let hardware: unknown = null
    try {
      hardware = (await platform.info?.())?.analysisHardware
    } catch {
      /* 旧平台没有硬件资料时使用保守推荐。 */
    }
    this.analysisHardware = normalizeAnalysisHardware(hardware)
    if (!this.analysisListening) {
      platform.onAnalysisBudgetChange?.((value) => this.applyAnalysisPreferences(value))
      this.analysisListening = true
    }
    const revision = this.analysisPreferenceRevision,
      prefs = await platform.getPrefs()
    if (revision === this.analysisPreferenceRevision)
      this.applyAnalysisPreferences(prefs.analysisBudget)
  }
  async setAnalysisBudget(
    key: AnalysisKey,
    value: number | null,
    confirmed = false
  ): Promise<void> {
    const update: AnalysisBudgetUpdate = {
      key,
      value,
      ...(confirmed && value !== null
        ? { approval: { value, hardware: analysisHardwareKey(this.analysisHardware) } }
        : {})
    }
    this.applyAnalysisPreferences(await platform.updateAnalysisBudget(update))
  }
  async restoreAnalysisBudget(): Promise<void> {
    this.applyAnalysisPreferences(await platform.updateAnalysisBudget({ key: 'all', value: null }))
  }
  toasts = $state<Toast[]>([])
  /** 系统是否为深色（跟随系统时用） */
  systemDark = $state(false)

  get resolvedTheme(): 'light' | 'dark' {
    if (this.prefs.theme === 'system') return this.systemDark ? 'dark' : 'light'
    return this.prefs.theme
  }

  private documentLookupChannel: BroadcastChannel | null = null
  async setDocumentSelectionLookup(enabled: boolean): Promise<void> {
    this.prefs.documentSelectionLookup = enabled
    this.documentLookupChannel?.postMessage(enabled)
    await this.savePrefs()
  }

  async loadPrefs(): Promise<void> {
    // 独立的文档窗口与主窗口共用这一项显示偏好；关闭时同步收起当前词卡。
    if (
      !this.documentLookupChannel &&
      typeof window !== 'undefined' &&
      'BroadcastChannel' in window
    ) {
      this.documentLookupChannel = new BroadcastChannel('qonlang-document-selection-lookup')
      this.documentLookupChannel.onmessage = (event: MessageEvent<unknown>): void => {
        if (typeof event.data === 'boolean') this.prefs.documentSelectionLookup = event.data
      }
    }
    this.prefs = await platform.getPrefs()
    this.prefs.shortcuts = normalizeShortcuts(
      this.prefs.shortcuts,
      typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
    )
    if (!this.prefs.skin) this.prefs.skin = structuredClone(DEFAULT_SKIN)
    this.prefs.skin.fonts = { ...EMPTY_FONTS, ...(this.prefs.skin.fonts ?? {}) }
    this.prefs.skin.fontSizes = fontSizeMap(this.prefs.skin.fontSizes, true)
    this.prefs.skin.scriptFontSizes = fontSizeMap(this.prefs.skin.scriptFontSizes)
    this.prefs.skin.light ??= {}
    this.prefs.skin.dark ??= {}
    this.prefs.skin.mirror ??= ''
    if (!Array.isArray(this.prefs.skinPresets)) this.prefs.skinPresets = []
    this.prefs.lexiconColWidths ??= {}
    this.prefs.panelSizes ??= {}
    this.prefs.documentSelectionLookup ??= true
    this.prefs.highlightDuplicates ??= true
    this.prefs.showHelpDots ??= true
    this.prefs.examplesPerEntry ??= 3
    this.prefs.examplesShowScript ??= false
    this.prefs.corpusTextScale = corpusTextSize(this.prefs.corpusTextScale)
    this.prefs.showDerivedMark ??= true
    if (this.prefs.registerDisplay !== 'full') this.prefs.registerDisplay = 'short'
    if (!Array.isArray(this.prefs.cardOrder)) this.prefs.cardOrder = []
    if (!this.prefs.cardBlockSize || typeof this.prefs.cardBlockSize !== 'object')
      this.prefs.cardBlockSize = {}
    this.prefs.cardHidden = cardHiddenBlocks(this.prefs.cardHidden, this.prefs.showHistory)
    this.prefs.showHistory = !this.prefs.cardHidden.includes('history')
    // 0.8.0 的字号是倍数（整张卡 × 每块）：换算成每块的字号一次，旧的两项不再留着
    const legacy = this.prefs as Prefs & { cardScale?: unknown; cardBlockScale?: unknown }
    if ('cardScale' in legacy || 'cardBlockScale' in legacy) {
      if (!Object.keys(this.prefs.cardBlockSize).length)
        this.prefs.cardBlockSize = sizesFromScales(legacy.cardScale, legacy.cardBlockScale)
      delete legacy.cardScale
      delete legacy.cardBlockScale
    }
    if (this.prefs.pronBrackets !== 'bracket' && this.prefs.pronBrackets !== 'none')
      this.prefs.pronBrackets = 'slash'
    if (!Array.isArray(this.prefs.collapsedSections)) this.prefs.collapsedSections = []
    if (this.prefs.formsLayout !== 'table' && this.prefs.formsLayout !== 'tree')
      this.prefs.formsLayout = 'list'
    this.prefs.checkUpdates ??= true
    if (!(Number(this.prefs.updateCheckMinutes) >= 1)) this.prefs.updateCheckMinutes = 20
    // 旧版本默认 5 分钟查一次，匿名接口的额度几个人一分就不够用：没改过的升级时改成 20 分钟一次
    if ((this.prefs.updateCheckV ?? 1) < 2) {
      if (Number(this.prefs.updateCheckMinutes) === 5) this.prefs.updateCheckMinutes = 20
      this.prefs.updateCheckV = 2
      void this.savePrefs()
    }
    this.prefs.skippedVersion ??= ''
    this.prefs.guideTourAlways ??= false
    if (!Array.isArray(this.prefs.seenTours)) this.prefs.seenTours = []
    // 旧版本的检视器是固定宽度（默认 360，窗口一宽主区里就空出一大块）：升级时改成跟着窗口走一次
    if ((this.prefs.inspectorWidthV ?? 1) < 2) {
      this.prefs.inspectorAuto = true
      this.prefs.inspectorWidthV = 2
      void this.savePrefs()
    }
    this.prefs.inspectorAuto ??= true
    if (!Array.isArray(this.prefs.builtinPlugins)) this.prefs.builtinPlugins = []
    if (!Array.isArray(this.prefs.uiLocales)) this.prefs.uiLocales = []
    // 自己翻的界面语言要先交给 i18n，下一行按 prefs.locale 切过去时才认得它
    i18n.setCustomLocales($state.snapshot(this.prefs.uiLocales))
    i18n.locale = this.prefs.locale
    await this.loadAnalysisPreferences()
    this.prefsLoaded = true
    this.applyTheme()
  }

  progress = $state<{ label: string; done: number; total: number } | null>(null)
  private progressController: AbortController | null = null
  cancelProgress(): void {
    this.progressController?.abort()
  }
  /** 一次只接受一个前台长任务。取消与失败均丢弃暂存结果。 */
  async withProgress<T>(
    label: string,
    total: number,
    work: (signal: AbortSignal, report: (done: number) => void) => Promise<T>,
    lifetime?: AbortSignal
  ): Promise<T | null> {
    if (this.progressController || lifetime?.aborted) return null
    const controller = new AbortController()
    const abort = (): void => controller.abort()
    lifetime?.addEventListener('abort', abort, { once: true })
    this.progressController = controller
    const update = (done: number): void => {
      if (!controller.signal.aborted) this.progress = { label, done, total }
    }
    update(0)
    try {
      await new Promise((resolve) => setTimeout(resolve, 0))
      controller.signal.throwIfAborted()
      const result = await work(controller.signal, update)
      return controller.signal.aborted ? null : result
    } catch (error) {
      if (!controller.signal.aborted) this.error(String(error))
      return null
    } finally {
      lifetime?.removeEventListener('abort', abort)
      this.progressController = null
      this.progress = null
    }
  }

  #prefsTimer: ReturnType<typeof setTimeout> | null = null
  /** 高频改动（列宽、面板尺寸）用这个，避免每拖一像素就写盘 */
  savePrefsSoon(): void {
    if (this.#prefsTimer) clearTimeout(this.#prefsTimer)
    this.#prefsTimer = setTimeout(() => {
      this.#prefsTimer = null
      void this.savePrefs()
    }, 500)
  }

  async savePrefs(): Promise<void> {
    i18n.setCustomLocales($state.snapshot(this.prefs.uiLocales ?? []))
    i18n.locale = this.prefs.locale
    this.applyTheme()
    await platform.setPrefs($state.snapshot(this.prefs))
  }

  /** 自带插件开着没有（默认都不开） */
  builtinOn(id: string): boolean {
    return (this.prefs.builtinPlugins ?? []).includes(id)
  }
  /** 勾上 / 取消一个自带插件；关掉时正待在它那一页就回语言页 */
  async setBuiltin(id: string, on: boolean, section?: Section): Promise<void> {
    const set = new Set(this.prefs.builtinPlugins ?? [])
    on ? set.add(id) : set.delete(id)
    this.prefs.builtinPlugins = [...set]
    if (!on && section && this.section === section) this.go('languages')
    await this.savePrefs()
  }

  applyTheme(): void {
    if (typeof document === 'undefined') return
    document.documentElement.dataset.theme = this.resolvedTheme
    applySkin(this.prefs.skin ?? DEFAULT_SKIN, this.resolvedTheme)
  }

  watchSystemTheme(): () => void {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {}
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const update = (): void => {
      this.systemDark = mq.matches
      this.applyTheme()
    }
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }

  toast(message: string, opts: Partial<Omit<Toast, 'id' | 'message'>> = {}): number {
    const id = ++toastSeq
    const toast: Toast = { id, message, kind: 'info', timeout: opts.action ? 8000 : 4000, ...opts }
    this.toasts = [...this.toasts, toast]
    if (toast.timeout > 0) setTimeout(() => this.dismiss(id), toast.timeout)
    return id
  }

  /** 最近的报错（新的在后，最多 20 条）：「复制诊断信息」里带上最后几条 */
  recentErrors: { at: string; message: string }[] = []
  private noteError(message: string): void {
    this.recentErrors.push({ at: new Date().toISOString().slice(0, 19), message })
    if (this.recentErrors.length > 20) this.recentErrors.shift()
  }

  error(message: string): number {
    this.noteError(message)
    return this.toast(message, { kind: 'error', timeout: 8000 })
  }
  /** 页面出错：底部一条红色的条，写明哪里出的错和报错信息；不自动消失。同样的报错已经挂着就不再叠一条 */
  crash(title: string, message: string): number {
    this.noteError(`${title}: ${message}`)
    const same = this.toasts.find(
      (x) => x.kind === 'crash' && x.title === title && x.message === message
    )
    if (same) return same.id
    return this.toast(message, { kind: 'crash', title, timeout: 0 })
  }

  dismiss(id: number): void {
    this.toasts = this.toasts.filter((t) => t.id !== id)
  }
}

export const ui = new UiState()
