import { glossHistory, refreshStoredGloss } from '$lib/engine/gloss/refresh'
import { clearGlossCaches } from '$lib/engine/gloss'
import type { Sentence, Phrase } from '$lib/core/model'
import { flushSentenceEdits } from '$lib/core/sentenceEdits'
import type { Id, Language, Project } from '$lib/core/model'
import { untrack } from 'svelte'
import { PatchHistory, type HistoryObserver } from '$lib/core/patchHistory'
import { createProject, now, type CreateProjectOptions } from '$lib/core/factory'
import {
  PROJECT_EXTENSION,
  ProjectParseError,
  parseProject,
  projectToFolder,
  readProjectText,
  serializeForDisk
} from '$lib/core/serialize'
import { diskTextFromJson } from '$lib/core/diskText'
import { clearScriptCache, trustScriptCache } from '$lib/script/render'
import { isSealed } from '$lib/core/sealed'
import { setExportGuard } from '$lib/platform'
import { isProjectCsv, projectFromCsv, projectToCsv } from '$lib/core/projectCsv'
import { platform, type RecentEntry, type SaveTarget } from '$lib/platform'
import { t } from '$lib/i18n/index.svelte'
import { ui } from './ui.svelte'
import {
  historyLocationKey,
  refineHistoryLocation,
  type HistoryLocation
} from '$lib/ui/historyLocation'

export type RecentExportKind = 'folder' | 'csv' | 'readOnly' | 'study'
export interface ProjectCoordinator {
  replica: boolean
  editable: () => boolean
  observe: (root: Project, view: () => Project) => HistoryObserver
  loaded: (project: Project) => void
  closed: () => void
  beforeSave: () => Promise<boolean>
  beforeOpen: () => Promise<boolean>
  afterOpen: () => void
  save: (saveAs: boolean) => Promise<boolean>
  open: () => Promise<boolean>
  undo: () => boolean
  redo: () => boolean
  close: () => boolean
  context: () => HistoryLocation | null
  navigate: (location: HistoryLocation) => boolean
}

export class ProjectState {
  coordinator: ProjectCoordinator | null = null
  // 根只跟踪替换；深层使用显式Svelte代理，再由变更代理记录局部写入。
  project = $state.raw<Project | null>(null)
  target = $state<SaveTarget | null>(null)
  dirty = $state(false)
  saving = $state(false)
  lastSavedAt = $state<string | null>(null)
  private projectSession = 0
  private editRevision = $state(0)
  /** 仅供视图失效与异步任务归属检查；不扫描项目内容。 */
  get revision(): number {
    return this.editRevision
  }
  /** 包含已写入但控件尚未触发 touch 的修改；供异步批次检查输入版本。 */
  get calculationRevision(): string {
    return this.editRevision + ':' + (this.history?.revision ?? 0)
  }
  /** 开着的是随软件带的示例工程：随便改，但不能保存，只能复制一份成自己的项目 */
  example = $state(false)
  /** 顶栏选中的当前语言；null 表示全部 */
  currentLanguageId = $state<Id | null>(null)

  // ── 撤销 / 重做：合并400ms内的属性变更，不复制未修改的项目子树 ──
  private history: PatchHistory<Project, HistoryLocation | null> | null = null
  private commitTimer: ReturnType<typeof setTimeout> | null = null
  private commitTicket = 0
  /** 最近一次记进撤销栈的时间：页面出错时判断是不是刚做的那一步惹的 */
  private lastCommitAt = 0
  canUndo = $state(false)
  canRedo = $state(false)
  /** 撤销次数（供界面在撤销后闪一下） */
  undoTick = $state(0)
  /** 回放后的同一轮界面更新不重新执行自动分析；这个标志本身不触发响应式计算。 */
  restoringHistory = false
  private restoreTicket = 0

  /**
   * 整份项目的 JSON。直接对状态代理 stringify：$state.snapshot 会先把整份项目逐个值克隆一遍
   * （每个字符串、数字都过一次 structuredClone），几 MB 的项目一次要多卡上百毫秒，结果一样
   */
  private serializeNow(): string {
    return this.history?.serialize() ?? JSON.stringify(this.project)
  }
  private resetHistory(p: Project | null): void {
    this.cancelCommit()
    if (p && p === this.project && this.history) {
      this.history.reset(!p.meta.readOnly)
      this.canUndo = false
      this.canRedo = false
      this.lastCommitAt = 0
      return
    }
    this.history?.dispose()
    this.history = null
    if (p) {
      const reactive = $state(p)
      if (p.meta.readOnly) {
        this.project = reactive
      } else {
        const view = (): Project => this.history!.value
        const peer = this.coordinator?.observe(reactive, view)
        this.history = new PatchHistory(reactive, {
          ...(this.coordinator?.replica ? peer : glossHistory(reactive, view, peer)),
          untrack,
          context: () => this.coordinator?.context() ?? ui.captureHistoryLocation(),
          contextKey: historyLocationKey,
          refineContext: refineHistoryLocation
        })
        this.project = this.history.value
      }
    } else {
      this.project = null
    }
    this.canUndo = false
    this.canRedo = false
    this.lastCommitAt = 0
  }
  private cancelCommit(): void {
    if (this.commitTimer) clearTimeout(this.commitTimer)
    this.commitTimer = null
    this.commitTicket++
  }
  private scheduleCommit(): void {
    this.cancelCommit()
    const ticket = this.commitTicket
    // 空闲回调也核对代次，换工程或继续输入后旧回调不会提前提交新操作。
    this.commitTimer = setTimeout(() => {
      if (ticket !== this.commitTicket) return
      if (typeof requestIdleCallback === 'function')
        requestIdleCallback(
          () => {
            if (ticket === this.commitTicket) this.commitIfPending()
          },
          { timeout: 1500 }
        )
      else this.commit()
    }, 400)
  }
  /** 定时器已经到点、还没记的那一次：空闲回调里真正记 */
  private commitIfPending(): void {
    if (this.commitTimer) this.commit()
  }
  /** 有还没记进撤销栈的改动就马上记（撤销、写快照、存盘之前） */
  private flushCommit(): void {
    if (this.commitTimer || this.history?.hasPending) this.commit()
  }
  /** 用户确认的一整笔同步操作，和前后400ms普通编辑隔开。 */
  transaction<T>(change: () => T): T {
    this.flushCommit()
    try {
      return change()
    } finally {
      this.flushCommit()
    }
  }
  private commit(): void {
    this.cancelCommit()
    if (this.history?.commit()) this.lastCommitAt = Date.now()
    this.syncHistory()
  }
  private syncHistory(): void {
    if (this.coordinator?.replica) return
    this.canUndo = !!this.history && (this.history.canUndo || this.history.hasPending)
    this.canRedo = !!this.history?.canRedo && !this.history.hasPending
  }
  private restored(): void {
    this.restoringHistory = true
    const ticket = ++this.restoreTicket
    clearScriptCache()
    if (this.history) this.project = this.history.renewRoot()
    const p = this.project
    if (!p) return
    const lang = this.currentLanguageId
    this.currentLanguageId =
      lang && p.languages.some((l) => l.id === lang) ? lang : (p.languages[0]?.id ?? null)
    this.editRevision++
    if (!this.example) this.markDirty()
    this.undoTick++
    this.syncHistory()
    queueMicrotask(() => {
      if (ticket === this.restoreTicket) this.restoringHistory = false
    })
  }
  undo(navigate = true): void {
    if (navigate && this.coordinator?.undo()) return
    this.undoLocal(navigate)
  }
  undoLocal(navigate = true): void {
    this.flushCommit()
    if (this.history?.undo()) {
      const location = this.history.lastContext?.before
      this.restored()
      if (navigate && location && !this.coordinator?.navigate(location))
        ui.restoreHistoryLocation(location)
    }
  }
  /**
   * 页面出错后，把项目退回到上一次操作之前：还没记进撤销栈的改动（400ms 以内的）直接丢掉；
   * 没有这种改动、而刚记进去的那一步是 3 秒以内的，就撤销那一步。两样都没有就不动（多半跟改动无关，比如换页面时出的错）。
   * 返回有没有退回。
   */
  recoverFromCrash(): boolean {
    if (!this.project) return false
    this.cancelCommit()
    if (this.history?.rollbackPending()) {
      this.restored()
      return true
    }
    if (this.history?.canUndo && Date.now() - this.lastCommitAt < 3000) {
      this.undo(false)
      return true
    }
    return false
  }
  redo(): void {
    if (this.coordinator?.redo()) return
    this.redoLocal()
  }
  redoLocal(): void {
    this.flushCommit()
    if (this.history?.redo()) {
      const location = this.history.lastContext?.after
      this.restored()
      if (location && !this.coordinator?.navigate(location)) ui.restoreHistoryLocation(location)
    }
  }

  get currentLanguage(): Language | null {
    if (!this.project || !this.currentLanguageId) return null
    return this.project.languages.find((l) => l.id === this.currentLanguageId) ?? null
  }

  get fileName(): string {
    return this.target?.name ?? (this.project?.meta.name || t('app.untitled')) + PROJECT_EXTENSION
  }

  /** 纯欣赏模式：文件带只读标记时为真 */
  get readOnly(): boolean {
    return (
      !!this.project?.meta.readOnly || (!!this.coordinator?.replica && !this.coordinator.editable())
    )
  }
  /** 进入分析界面前完成词库批次，旧项目中有分词但缺少候选的记录也在此补齐。 */
  prepareGloss(rows: readonly (Sentence | Phrase)[]): void {
    const p = this.project
    if (!p || this.readOnly || this.restoringHistory || this.coordinator?.replica) return
    this.flushCommit()
    let changed = false
    for (const row of rows) if (refreshStoredGloss(p, row)) changed = true
    if (changed) this.touch()
  }
  /** 每次修改项目数据后调用 */
  touch(): void {
    if (!this.project) return
    if (this.readOnly) {
      ui.toast(t('readonly.blocked'))
      return
    }
    // 同一毫秒内写入多次、或分离窗口接收修改时，时间戳和词条数均可能不变。
    clearGlossCaches(this.project)
    if (this.coordinator?.replica) {
      this.editRevision++
      clearScriptCache()
      this.dirty = true
      return
    }
    this.project.meta.updatedAt = now()
    this.editRevision++
    clearScriptCache()
    this.scheduleCommit()
    this.syncHistory()
    if (!this.example) this.markDirty()
  }

  private markDirty(): void {
    if (this.dirty) return
    this.dirty = true
    if (!this.coordinator?.replica) platform.setDirty(true)
  }

  private markClean(): void {
    this.dirty = false
    if (!this.coordinator?.replica) platform.setDirty(false)
  }

  create(
    opts: Omit<CreateProjectOptions, 'appVersion' | 'uiLocale'> & {
      appVersion: string
      uiLocale: string
    }
  ): void {
    const p = createProject(opts)
    this.load(p, null)
    this.dirty = true
    platform.setDirty(true)
  }

  load(p: Project, target: SaveTarget | null): void {
    void ui.flushWorkingState?.()
    this.projectSession++
    this.editRevision++
    this.conflictAsk = null
    clearScriptCache()
    this.resetHistory(p)
    this.target = target
    if (!this.coordinator?.replica) void platform.setActiveProject(target).catch(() => {})
    this.example = false
    // 纯欣赏项目开着时，桌面版不让开开发者工具
    if (!this.coordinator?.replica) platform.setReadOnly(!!p.meta.readOnly)
    this.currentLanguageId = p.settings.defaultLanguageId ?? p.languages[0]?.id ?? null
    this.lastSavedAt = target ? p.meta.updatedAt : null
    this.conflictPaused = false
    this.markClean()
    ui.resetHistory()
    ui.section = 'languages'
    void ui.attachWorkingState?.({
      projectId: p.meta.id,
      path: target?.path ?? null,
      handleKey: target?.handleKey ?? null
    })
    this.coordinator?.loaded(p)
  }

  private handleParseError(e: unknown): void {
    if (e instanceof ProjectParseError) {
      const key = {
        'invalid-json': 'invalidJson',
        'not-a-project': 'notAProject',
        'newer-schema': 'newerSchema',
        'invalid-csv': 'invalidCsv',
        'sealed-broken': 'sealedBroken'
      }[e.code]
      ui.error(t(`errors.${key}`, { msg: e.message }))
    } else {
      ui.error(t('errors.openFailed', { msg: (e as Error).message }))
    }
  }

  async open(): Promise<boolean> {
    if (this.coordinator?.replica) return this.coordinator.open()
    if (this.project && this.coordinator && !(await this.coordinator.beforeOpen())) return false
    try {
      const r = await platform.openProject()
      if (!r) return false
      // 整个项目导出的 CSV：读回来当成还没存盘的项目，保存时再问存到哪
      if (isProjectCsv(r.content)) {
        this.load(projectFromCsv(r.content), null)
        this.dirty = true
        platform.setDirty(true)
        ui.toast(t('projectCsv.opened'))
        return true
      }
      const p = parseProject(await readProjectText(r.content))
      this.load(p, r.target)
      await this.remember()
      return true
    } catch (e) {
      this.handleParseError(e)
      return false
    } finally {
      this.coordinator?.afterOpen()
    }
  }

  async openRecent(entry: RecentEntry): Promise<boolean> {
    try {
      const r = await platform.openRecent(entry)
      if (!r) {
        ui.error(t('welcome.recentMissing'))
        return false
      }
      const p = parseProject(await readProjectText(r.content))
      this.load(p, r.target)
      await this.remember()
      return true
    } catch (e) {
      this.handleParseError(e)
      return false
    }
  }

  /** 从崩溃快照恢复 */
  restoreSnapshot(content: string): boolean {
    try {
      const p = parseProject(content)
      this.load(p, null)
      this.dirty = true
      platform.setDirty(true)
      return true
    } catch (e) {
      this.handleParseError(e)
      return false
    }
  }

  /**
   * 保存时发现文件在别处被改过（另一个千语集窗口、网盘同步……）、用户挑了「先不保存」：
   * 自动保存先停下，免得每隔几十秒问一次；手动保存（Ctrl+S）会再问，存成功了就恢复
   */
  conflictPaused = $state(false)
  /** 正在问「文件在别处被改过」时又来的保存（Ctrl+S、关窗保存）等同一个回答，不再叠一个对话框 */
  private conflictAsk: Promise<boolean> | null = null
  private saveTask: Promise<boolean> | null = null

  /**
   * 保存。auto：自动保存（暂停着就不存）。文件在别处被改过时先问：覆盖、另存为，或者先不保存
   */
  async save(saveAs = false, opts: { auto?: boolean } = {}): Promise<boolean> {
    const session = this.projectSession
    while (this.saveTask) {
      if (opts.auto) return false
      if (this.conflictAsk) return this.conflictAsk
      // 手动再次保存可能包含刚输入的新内容，等前一次写盘结束再取最新快照。
      await this.saveTask
      if (session !== this.projectSession) return false
    }
    const task = this.performSave(saveAs, opts)
    this.saveTask = task
    try {
      return await task
    } finally {
      if (this.saveTask === task) this.saveTask = null
    }
  }

  private async performSave(saveAs: boolean, opts: { auto?: boolean }): Promise<boolean> {
    if (this.coordinator?.replica) return opts.auto ? false : this.coordinator.save(saveAs)
    const owner = this.project
    if (this.coordinator && !(await this.coordinator.beforeSave())) return false
    const analyses = flushSentenceEdits(owner)
    if (analyses) await analyses
    if (this.project !== owner) return false
    if (this.conflictAsk) return this.conflictAsk
    if (opts.auto && this.conflictPaused) return false
    const r = await this.saveOnce(saveAs, false)
    if (r !== 'conflict') return r
    const ask = this.askConflict()
    this.conflictAsk = ask
    try {
      return await ask
    } finally {
      if (this.conflictAsk === ask) this.conflictAsk = null
    }
  }

  private async askConflict(): Promise<boolean> {
    const session = this.projectSession
    // 问的时候先把自动保存停下，免得对话框还开着又来一次
    this.conflictPaused = true
    const choice = await ui.choose(
      t('saveConflict.title'),
      t('saveConflict.body', { name: this.fileName }),
      [
        { value: 'cancel', label: t('saveConflict.cancel') },
        { value: 'saveAs', label: t('saveConflict.saveAs') },
        { value: 'overwrite', label: t('saveConflict.overwrite'), danger: true }
      ]
    )
    if (session !== this.projectSession) return false
    if (choice === 'overwrite' || choice === 'saveAs') {
      const done = await this.saveOnce(choice === 'saveAs', true)
      if (done === true) return true
    }
    ui.toast(t('saveConflict.paused'))
    return false
  }

  private async saveOnce(saveAs: boolean, force: boolean): Promise<boolean | 'conflict'> {
    if (!this.project || this.saving) return false
    if (this.readOnly && !saveAs) {
      ui.toast(t('readonly.blocked'))
      return false
    }
    if (this.example && !saveAs) {
      ui.toast(t('example.blocked'))
      return false
    }
    // 提交词库编辑会在同一笔历史里补齐语料。必须在捕获待保存版本之前完成。
    this.flushCommit()
    this.saving = true
    const session = this.projectSession
    const revision = this.editRevision
    const history = this.history
    const mutationRevision = history?.revision
    const unchanged = (): boolean =>
      session === this.projectSession &&
      revision === this.editRevision &&
      history === this.history &&
      mutationRevision === this.history?.revision
    const destination = saveAs ? null : this.target
    const filename = this.fileName
    try {
      // 排版、加密交给后台线程。
      const json = this.serializeNow()
      const content = await diskTextFromJson(json)
      if (session !== this.projectSession) return false
      const target = await platform.saveProject(
        destination,
        content,
        filename,
        force,
        saveAs ? this.target : null
      )
      if (session !== this.projectSession) return false
      if (target === 'conflict') return 'conflict'
      if (!target) return false
      this.target = target
      void ui.retargetWorkingState?.({
        projectId: this.project!.meta.id,
        path: target.path,
        handleKey: target.handleKey
      })
      void platform.setActiveProject(target).catch(() => {})
      this.conflictPaused = false
      // 示例另存出去的那份就是自己的项目了
      this.example = false
      this.lastSavedAt = now()
      // 磁盘里只有保存开始时的版本，后来编辑的内容仍要保存或写入崩溃快照。
      if (unchanged()) {
        this.markClean()
        await platform.saveSnapshot(null)
      } else {
        this.markDirty()
      }
      await this.remember()
      const complete = unchanged()
      if (!complete && session === this.projectSession) this.markDirty()
      return complete
    } catch (e) {
      ui.error(t('errors.saveFailed', { msg: (e as Error).message }))
      return false
    } finally {
      this.saving = false
    }
  }

  /** 打开示例工程：没有文件目标，改动不算未保存，也不写崩溃快照 */
  openExample(p: Project): void {
    this.load(p, null)
    this.example = true
  }

  /** 把一个项目（示例工程）另存一份再打开，打开的就是存下来的那份 */
  async saveCopy(p: Project): Promise<boolean> {
    try {
      const target = await platform.saveProject(
        null,
        await diskTextFromJson(JSON.stringify(p)),
        (p.meta.name || 'qonlang') + PROJECT_EXTENSION
      )
      if (!target || target === 'conflict') return false
      this.load(p, target)
      this.lastSavedAt = now()
      await this.remember()
      return true
    } catch (e) {
      ui.error(t('errors.saveFailed', { msg: (e as Error).message }))
      return false
    }
  }

  /** 恢复文件是明确的全量保存边界；撤销日志本身不保留这份字符串。 */
  async snapshot(): Promise<void> {
    if (this.coordinator?.replica) return
    if (!this.project || !this.dirty || this.readOnly) return
    this.flushCommit()
    await platform.saveSnapshot(this.serializeNow())
  }

  /** 纯欣赏模式导出：另存一份带只读标记、加过密的项目文件（别人用千语集打开只能看，拿记事本打开是一串乱码） */
  async exportReadOnly(project = this.project): Promise<void> {
    if (!project) return
    const copy = $state.snapshot(project) as Project
    copy.meta = { ...copy.meta, readOnly: true }
    const name = (copy.meta.name || 'qonlang') + '-' + t('readonly.suffix') + PROJECT_EXTENSION
    const ok = await platform.saveTextFile(name, await serializeForDisk(copy))
    if (ok) ui.toast(t('readonly.exported'))
  }

  async exportFolder(project = this.project): Promise<void> {
    if (!project) return
    if (project.meta.readOnly) {
      ui.toast(t('readonly.exportBlocked'))
      return
    }
    const files = projectToFolder($state.snapshot(project) as Project)
    await platform.exportFolder(files, project.meta.name || 'qianyuji')
  }

  /** 整个项目导出成一个 CSV（改完从「打开项目」选它就能读回来） */
  async exportCsv(project = this.project): Promise<void> {
    if (!project) return
    if (project.meta.readOnly) {
      ui.toast(t('readonly.exportBlocked'))
      return
    }
    const csv = projectToCsv($state.snapshot(project) as Project)
    const ok = await platform.saveTextFile(`${project.meta.name || 'qonlang'}.csv`, '\ufeff' + csv)
    if (ok) ui.toast(t('projectCsv.exported'))
  }

  /** 开始页直接导出所选文件的已保存内容；学习包使用现有的逐项设置页。 */
  async exportRecent(entry: RecentEntry, kind: RecentExportKind): Promise<void> {
    if (this.project) return
    const session = this.projectSession
    try {
      const source = await platform.openRecent(entry)
      if (!source) {
        ui.error(t('recentProjects.errors.missing'))
        return
      }
      const project = parseProject(await readProjectText(source.content), {
        requireCollections: true
      })
      if (this.projectSession !== session || this.project) return
      if (isSealed(source.content)) project.meta.readOnly = true
      if (kind === 'readOnly') await this.exportReadOnly(project)
      else if (kind === 'csv') await this.exportCsv(project)
      else if (kind === 'folder') await this.exportFolder(project)
      else if (project.meta.readOnly) ui.toast(t('readonly.exportBlocked'))
      else {
        this.load(project, source.target)
        ui.go('studyExport')
        await this.remember()
      }
    } catch (error) {
      if (error instanceof ProjectParseError) this.handleParseError(error)
      else ui.error(t('errors.saveFailed', { msg: (error as Error).message }))
    }
  }

  close(): void {
    if (this.coordinator?.close()) return
    void ui.flushWorkingState?.()
    this.projectSession++
    this.editRevision++
    this.resetHistory(null)
    ui.resetHistory()
    this.target = null
    void platform.setActiveProject(null).catch(() => {})
    this.example = false
    platform.setReadOnly(false)
    this.currentLanguageId = null
    this.markClean()
    this.coordinator?.closed()
  }
  /** 长任务按记录取快照，避免在主线程一次遍历整份大型工程。 */
  serializeRecord(value: unknown): string {
    return this.history?.serialize(value) ?? JSON.stringify(value)
  }
  serializeSession(): string {
    return this.serializeNow()
  }
  clearReplicaHistory(): void {
    this.cancelCommit()
    this.history?.reset(!this.readOnly)
  }
  replaceReplica(project: Project): void {
    this.projectSession++
    this.editRevision++
    clearScriptCache()
    const language = this.currentLanguageId
    this.resetHistory(project)
    this.currentLanguageId = project.languages.some((l) => l.id === language)
      ? language
      : (project.settings.defaultLanguageId ?? project.languages[0]?.id ?? null)
  }

  private async remember(): Promise<void> {
    if (!this.target || !this.project) return
    await platform.addRecent({
      name: this.project.meta.name || this.target.name,
      path: this.target.path,
      handleKey: this.target.handleKey,
      openedAt: now()
    })
  }
}

export const projectState = new ProjectState()
// 改项目都经过 touch / 撤销 / 打开：文字转写的缓存按这几处失效就够了
trustScriptCache()
// 纯欣赏项目开着时，导出类的操作（另存文本、导出文件夹、PDF）一律不做——内容只能在软件里看；
// 加过密的纯欣赏副本本身可以照样写出去
setExportGuard((content) => {
  if (!projectState.project?.meta.readOnly || (content !== undefined && isSealed(content)))
    return false
  ui.toast(t('readonly.exportBlocked'))
  return true
})
// 「返回」要记下与恢复当前语言，还要知道记下的对象还在不在
ui.navAccess = {
  languageOf: (kind, id) => {
    const p = projectState.project
    if (!p) return null
    if (kind === 'lexeme') return p.lexemes.find((x) => x.id === id)?.languageId ?? null
    if (kind === 'morpheme') return p.morphemes.find((x) => x.id === id)?.languageId ?? null
    if (kind === 'sentence') return p.sentences.find((x) => x.id === id)?.languageId ?? null
    if (kind === 'phrase') return p.phrasebook.find((x) => x.id === id)?.languageId ?? null
    return null
  },
  getLanguage: () => projectState.currentLanguageId,
  setLanguage: (id) => {
    projectState.currentLanguageId = id
  },
  exists: (kind, id) => {
    const p = projectState.project
    if (!p) return false
    switch (kind) {
      case 'language':
        return p.languages.some((x) => x.id === id)
      case 'lexeme':
        return p.lexemes.some((x) => x.id === id)
      case 'morpheme':
        return p.morphemes.some((x) => x.id === id)
      case 'sentence':
        return p.sentences.some((x) => x.id === id)
      case 'phrase':
        return p.phrasebook.some((x) => x.id === id)
      case 'doc':
        return p.docs.some((x) => x.id === id)
      case 'paradigm':
        return p.paradigms.some((x) => x.id === id)
      case 'ruleSet':
        return p.ruleSets.some((x) => x.id === id)
      case 'script':
        return p.languages.some((l) => l.scripts.some((sc) => sc.id === id))
      default:
        return true
    }
  }
}
