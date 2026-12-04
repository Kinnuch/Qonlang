import { flushSentenceEdits } from '$lib/core/sentenceEdits'
import { platform, type AppInfo } from '$lib/platform'
import { ui, type Section, SECTIONS } from './ui.svelte'
import type { ProjectState, ProjectCoordinator } from './project.svelte'
import type { HistoryObserver } from '$lib/core/patchHistory'
import { ModelSync } from '$lib/core/modelSync'
import { parseProject } from '$lib/core/serialize'
import type { Project } from '$lib/core/model'
import type { HistoryLocation } from '$lib/ui/historyLocation'
import { refineHistoryLocation } from '$lib/ui/historyLocation'
import { t } from '$lib/i18n/index.svelte'
import type { SyncBatch } from '../../../../shared/model-sync'
import type {
  ModuleCommand,
  ModuleNavigation,
  ModuleInvoke,
  ModuleMessage,
  ModuleSnapshot,
  ModuleStatus
} from '../../../../shared/module-windows'
import type { WorkspaceSection, WorkspaceTransfer } from '../../../../shared/workspace'

type Update = Extract<ModuleMessage, { kind: 'update' }>
type LocationPair = { before: HistoryLocation; after: HistoryLocation }
class ModuleWindows {
  isClient = $state(false)
  windowId = 0
  peerCount = $state(0)
  connected = $state(true)
  conflict = $state(false)
  frozen = $state(false)
  pendingCount = $state(0)
  transitioning = $state(false)
  dockPreview = $state<WorkspaceSection | null>(null)
  closing = false
  get blocked(): boolean {
    return this.frozen || this.conflict || this.transitioning
  }
  private state: ProjectState | null = null
  private sync: ModelSync<Project> | null = null
  private session = ''
  private revision = 0
  private localBefore: HistoryLocation | null = null
  private remoteLocation: HistoryLocation | null = null
  private applying = false
  private accepted = new Set<string>()
  private queue: { batch: SyncBatch; context: LocationPair; force?: boolean }[] = []
  private updates: Update[] = []
  private running: Promise<boolean> | null = null
  private updateTask: Promise<void> | null = null
  private localEpoch = 0
  private receiving: Promise<void> = Promise.resolve()
  private allowClose = false
  private closeTask: Promise<boolean> | null = null
  private statusOverride: ModuleStatus | null = null
  private opening = false
  install(state: ProjectState): void {
    this.state = state
    if (platform.kind !== 'electron') return
    const coordinator: ProjectCoordinator = {
      get replica() {
        return moduleWindows.isClient
      },
      editable: () => this.connected,
      observe: (root, view) => this.observe(root, view),
      loaded: () => this.loaded(),
      closed: () => this.closed(),
      beforeSave: () => this.flushPeers(),
      beforeOpen: () => this.beforeOpen(),
      afterOpen: () => this.afterOpen(),
      save: (saveAs) => this.command(saveAs ? 'saveAs' : 'save'),
      open: () => this.command('open'),
      undo: () => {
        if (!this.isClient && !this.peerCount) return false
        void this.command('undo')
        return true
      },
      redo: () => {
        if (!this.isClient && !this.peerCount) return false
        void this.command('redo')
        return true
      },
      close: () => {
        if (this.allowClose) return false
        if (this.isClient || this.peerCount) {
          void this.closeProject()
          return true
        }
        return false
      },
      context: () => this.remoteLocation ?? this.location(),
      navigate: (location) => this.navigateHistory(location)
    }
    state.coordinator = coordinator
    platform.onModuleMessage((message) => {
      void this.message(message)
    })
  }
  configure(info: AppInfo): void {
    this.windowId = info.windowId ?? 0
    this.isClient = !!info.moduleWindow
    ui.isModuleWindow = this.isClient
    const fixed = info.moduleWindow?.section
    ui.moduleRedirect = fixed
      ? (navigation) => {
          if (navigation.section === fixed && !navigation.pluginId) return false
          void this.navigateModule(navigation)
          return true
        }
      : null
    ui.nextWorkingTransfer = info.moduleWindow?.initialState ?? null
    if (info.moduleWindow) ui.nextWorkingSection = info.moduleWindow.section as Section
  }
  private hasModal(): boolean {
    return !!(
      ui.chooseReq ||
      ui.promptReq ||
      ui.confirmReq ||
      (typeof document !== 'undefined' &&
        document.querySelector('dialog[open],[aria-modal="true"]'))
    )
  }
  private request(value: ModuleInvoke): Promise<unknown> {
    return platform.moduleRequest(value)
  }
  private location(): HistoryLocation {
    return { ...ui.captureHistoryLocation(), windowId: this.windowId }
  }
  private observe(root: Project, view: () => Project): HistoryObserver {
    this.sync?.reset()
    this.localBefore = null
    const sync = new ModelSync(root, {
      view,
      source: 'window:' + this.windowId + ':' + crypto.randomUUID(),
      enabled: () => (this.isClient && this.connected) || this.peerCount > 0,
      emit: (batch) => this.emit(batch),
      onError: () => {
        this.connected = false
        this.conflict = false
        if (!this.isClient) void this.request({ operation: 'control', command: 'disconnect-peers' })
        ui.error(t('moduleWindows.syncStopped'))
      }
    })
    this.sync = sync
    return {
      ...sync.historyHooks,
      observeEnabled: () => this.isClient || this.peerCount > 0,
      onMutation: (change: Parameters<typeof sync.historyHooks.onMutation>[0]) => {
        if (this.isClient && !this.applying && !this.localBefore) this.localBefore = this.location()
        sync.historyHooks.onMutation(change)
      },
      onOrder: (target: object, keys: PropertyKey[]) => {
        if (this.isClient && !this.applying && !this.localBefore) this.localBefore = this.location()
        sync.historyHooks.onOrder(target, keys)
      }
    }
  }
  private loaded(): void {
    if (!this.state) return
    if (this.state.project?.meta.readOnly) {
      this.sync?.reset()
      this.sync = null
    }
    if (this.isClient) return
    if (this.opening) void this.request({ operation: 'control', command: 'close-peers' })
    this.session = crypto.randomUUID()
    this.revision = 0
    this.accepted.clear()
    this.connected = true
    this.publish(undefined, true)
  }
  private closed(): void {
    if (this.isClient) return
    this.sync?.reset()
    this.sync = null
    this.session = ''
    this.revision = 0
    this.publish(undefined, true)
  }
  status(): ModuleStatus {
    const state = this.state!
    return {
      dirty: state.dirty,
      saving: state.saving,
      canUndo: state.canUndo,
      canRedo: state.canRedo,
      lastSavedAt: state.lastSavedAt,
      target: state.target
        ? { path: state.target.path, handleKey: state.target.handleKey, name: state.target.name }
        : null,
      example: state.example
    }
  }
  publishStatus(): void {
    if (!this.isClient && this.state && platform.kind === 'electron') this.publish()
  }
  private publish(batch?: SyncBatch, reset = false): void {
    if (!this.state || this.isClient) return
    void this.request({
      operation: 'publish',
      session: this.session,
      revision: ++this.revision,
      batch,
      status: this.status(),
      reset
    })
  }
  private emit(batch: SyncBatch): void {
    if (!this.isClient) {
      this.publish(batch)
      return
    }
    this.localEpoch++
    const before = this.localBefore ?? this.location(),
      after = refineHistoryLocation(before, this.location()) ?? before
    this.localBefore = null
    const tail = this.queue.length > 1 ? this.queue[this.queue.length - 1] : null
    // 在途请求不动；连续输入只合并尚未发送且同路径的标量变更，避免长文逐键排队持有副本。
    const merge =
      tail &&
      !tail.force &&
      tail.batch.ops.length === batch.ops.length &&
      tail.batch.ops.every((op, index) => {
        const next = batch.ops[index]
        return (
          op.kind === 'set' &&
          next.kind === 'set' &&
          JSON.stringify(op.path) === JSON.stringify(next.path) &&
          op.after.exists === next.before.exists &&
          Object.is(op.after.value, next.before.value) &&
          (!op.after.exists || op.after.value === null || typeof op.after.value !== 'object')
        )
      })
    if (merge && tail) {
      tail.batch = {
        ...tail.batch,
        ops: tail.batch.ops.map((op, index) =>
          op.kind === 'set' && batch.ops[index].kind === 'set'
            ? { ...op, after: batch.ops[index].after }
            : op
        )
      }
      tail.context.after = after
    } else this.queue.push({ batch, context: { before, after } })
    this.pendingCount = this.queue.length
    this.state?.clearReplicaHistory()
    this.startDrain()
  }
  async attach(): Promise<boolean> {
    const snapshot = (await this.request({ operation: 'attach' })) as ModuleSnapshot
    if (!snapshot?.json || !snapshot.session) {
      this.connected = false
      return false
    }
    this.session = snapshot.session
    this.revision = snapshot.revision
    this.connected = true
    this.applying = true
    try {
      this.state!.load(parseProject(snapshot.json), snapshot.status.target)
      this.applyStatus(snapshot.status)
      await ui.workingReady
    } finally {
      this.applying = false
    }
    await this.receiveUpdates()
    if ((await this.request({ operation: 'ready', session: this.session })) !== true) {
      this.connected = false
      return false
    }
    return true
  }
  private applyStatus(status: ModuleStatus): void {
    if (!this.state) return
    this.statusOverride = status
    this.state.saving = status.saving
    this.state.canUndo = status.canUndo
    this.state.canRedo = status.canRedo
    if (
      this.state.project &&
      (this.state.target?.path !== status.target?.path ||
        this.state.target?.handleKey !== status.target?.handleKey)
    )
      void ui.retargetWorkingState({
        projectId: this.state.project.meta.id,
        path: status.target?.path ?? null,
        handleKey: status.target?.handleKey ?? null
      })
    this.state.target = status.target
    this.state.lastSavedAt = status.lastSavedAt
    this.state.example = status.example
    this.state.dirty = status.dirty || this.queue.length > 0
  }
  private startDrain(): void {
    if (this.running || this.conflict || !this.connected || !this.queue.length) return
    this.running = this.drain().finally(() => {
      this.running = null
      this.startDrain()
    })
  }
  private async drain(): Promise<boolean> {
    while (this.queue.length && this.connected && !this.conflict) {
      const head = this.queue[0]
      let response: { ok?: boolean; error?: string; reason?: string }
      try {
        response = (await this.request({
          operation: 'edit',
          session: this.session,
          batch: head.batch,
          context: head.context,
          force: head.force
        })) as typeof response
      } catch {
        this.connected = false
        return false
      }
      if (!response?.ok) {
        if (response?.error === 'stale-session' || response?.error === 'disconnected')
          this.connected = false
        else this.conflict = true
        return false
      }
      this.queue.shift()
      this.pendingCount = this.queue.length
    }
    if (!this.queue.length) {
      await this.receiveUpdates()
      if (this.statusOverride) this.applyStatus(this.statusOverride)
    }
    return this.connected && !this.conflict && !this.queue.length
  }
  async flushLocal(): Promise<boolean> {
    const owner = this.state?.project
    const analyses = flushSentenceEdits(owner ?? null)
    if (analyses) await analyses
    if (this.state?.project !== owner) return false
    this.sync?.flush()
    if (this.conflict || !this.connected) return false
    this.startDrain()
    if (this.running) await this.running
    if (this.queue.length || this.conflict || !this.connected) return false
    await this.receiveUpdates()
    await ui.flushWorkingState()
    return !this.queue.length && !this.conflict && this.connected
  }
  private receiveUpdates(): Promise<void> {
    if (this.updateTask) return this.updateTask
    this.updateTask = this.processUpdates().finally(() => {
      this.updateTask = null
    })
    return this.updateTask
  }
  private async processUpdates(): Promise<void> {
    while (
      !this.queue.length &&
      this.isClient &&
      this.connected &&
      !this.conflict &&
      this.state?.project
    ) {
      this.updates = this.updates
        .filter((item) => item.session === this.session && item.revision > this.revision)
        .sort((a, b) => a.revision - b.revision)
      const update = this.updates[0]
      if (!update) return
      this.sync?.flush()
      if (this.queue.length) return
      if (update.batch) {
        this.applying = true
        let ok = false
        try {
          ok = !!this.sync?.apply(update.batch, { strict: false }).ok
          this.state.clearReplicaHistory()
        } finally {
          this.applying = false
        }
        if (!ok) {
          if (!(await this.refresh())) return
          continue
        }
      }
      this.revision = update.revision
      if (update.status) this.applyStatus(update.status)
      this.updates = this.updates.filter((item) => item !== update)
    }
  }
  private async refresh(): Promise<boolean> {
    if (this.queue.length || !this.state?.project) return false
    const root = this.state.project,
      session = this.session,
      sync = this.sync,
      revision = this.revision,
      epoch = this.localEpoch
    const snapshot = (await this.request({ operation: 'attach' })) as ModuleSnapshot
    if (this.state.project !== root || this.session !== session || this.sync !== sync) return false
    sync?.flush()
    // 等待快照时仍可继续打字；新草稿必须先提交，绝不能被较早的快照替换。
    if (this.queue.length || sync?.hasPending || this.revision !== revision) return false
    if (this.localEpoch !== epoch) return this.refresh()
    if (!snapshot?.json || snapshot.session !== session) {
      this.connected = false
      return false
    }
    if (snapshot.revision < revision) return false
    this.applying = true
    try {
      const position = ui.snapshotModuleView?.(ui.section)
      this.state.replaceReplica(parseProject(snapshot.json))
      if (position) ui.acceptModuleView?.(ui.section, position)
      this.revision = snapshot.revision
      this.applyStatus(snapshot.status)
      this.updates = this.updates.filter((update) => update.revision > this.revision)
    } finally {
      this.applying = false
    }
    return true
  }
  async keepMine(): Promise<void> {
    if (!this.queue.length) return
    this.queue[0].force = true
    this.conflict = false
    this.startDrain()
    await this.running
  }
  async useLatest(): Promise<void> {
    this.queue = []
    this.pendingCount = 0
    this.conflict = false
    this.sync?.reset()
    this.state?.clearReplicaHistory()
    await this.refresh()
  }
  private async flushPeers(freeze = false): Promise<boolean> {
    if (this.isClient) return this.flushLocal()
    this.sync?.flush()
    if (!this.peerCount) return true
    return (
      (await this.request({
        operation: 'control',
        command: freeze ? 'freeze-peers' : 'flush-peers'
      })) === true
    )
  }
  private async confirmClose(): Promise<boolean> {
    if (!this.state?.dirty) return true
    const choice = await ui.choose(t('native.closeTitle'), t('native.closeBody'), [
      { value: 'save', label: t('native.closeSave'), primary: true },
      { value: 'discard', label: t('native.closeDiscard'), danger: true },
      { value: 'cancel', label: t('native.closeCancel') }
    ])
    return choice === 'discard' || (choice === 'save' && (await this.state.save()))
  }
  private async beforeOpen(): Promise<boolean> {
    if (!(await this.flushPeers(true))) return false
    const ok = await this.confirmClose()
    if (ok) {
      this.opening = true
      this.frozen = true
    } else await this.request({ operation: 'control', command: 'unfreeze-peers' })
    return ok
  }
  private afterOpen(): void {
    this.opening = false
    this.frozen = false
    void this.request({ operation: 'control', command: 'unfreeze-peers' })
  }
  async closeProject(): Promise<boolean> {
    if (this.isClient) {
      await this.request({ operation: 'close' })
      return true
    }
    if (this.closeTask) return this.closeTask
    this.closeTask = (async () => {
      const frozen = this.frozen
      this.frozen = true
      try {
        if (!(await this.flushPeers(true))) return false
        if (!(await this.confirmClose())) return false
        await ui.flushWorkingState()
        await this.request({ operation: 'control', command: 'close-peers' })
        this.allowClose = true
        this.state!.close()
        return true
      } finally {
        this.allowClose = false
        this.frozen = frozen
        await this.request({ operation: 'control', command: 'unfreeze-peers' })
      }
    })().finally(() => {
      this.closeTask = null
    })
    return this.closeTask
  }
  async command(command: ModuleCommand): Promise<boolean> {
    if (this.isClient) {
      if (!(await this.flushLocal())) return false
      const result = (await this.request({
        operation: 'command',
        session: this.session,
        command
      })) as { ok?: boolean }
      return !!result?.ok
    }
    return this.ownerCommand(command)
  }
  private async ownerCommand(command: ModuleCommand): Promise<boolean> {
    if (!this.state) return false
    if (command === 'closeApplication') {
      if (this.hasModal()) return false
      if (!(await this.flushPeers(true))) return false
      this.frozen = true
      const ok = await this.confirmClose()
      if (!ok) {
        this.frozen = false
        await this.request({ operation: 'control', command: 'unfreeze-peers' })
      } else {
        await ui.flushWorkingState()
        this.closing = true
      }
      return ok
    }
    if (command === 'closeProject') return this.closeProject()
    if (command === 'save' || command === 'saveAs') return this.state.save(command === 'saveAs')
    if (command === 'open') return this.state.open()
    if (!(await this.flushPeers())) return false
    if (command === 'undo') this.state.undoLocal()
    else if (command === 'redo') this.state.redoLocal()
    this.sync?.flush()
    this.publishStatus()
    return true
  }
  private navigateHistory(location: HistoryLocation): boolean {
    if (this.isClient) return false
    this.sync?.flush()
    if (location.windowId && location.windowId !== this.windowId) {
      void this.request({
        operation: 'control',
        command: 'navigate',
        windowId: location.windowId,
        location
      }).then((ok) => {
        if (!ok) ui.restoreHistoryLocation(location)
      })
      return true
    }
    return false
  }
  async open(section: Section): Promise<void> {
    if (this.transitioning) return
    this.transitioning = true
    const session = this.session,
      root = this.state?.project
    try {
      if (this.isClient && !(await this.flushLocal())) return
      this.sync?.flush()
      await ui.flushWorkingState()
      const state = ui.snapshotModuleView(section)
      const result = (await this.request({
        operation: 'open',
        section: section as WorkspaceSection,
        state
      })) as { ok?: boolean }
      if (session !== this.session || root !== this.state?.project) return
      if (result?.ok) {
        if (!this.isClient) ui.releaseDetachedView(section, state)
      } else ui.error(t('moduleWindows.openFailed'))
    } catch {
      ui.error(t('moduleWindows.openFailed'))
    } finally {
      this.transitioning = false
    }
  }
  async dock(): Promise<void> {
    if (!this.isClient || this.transitioning) return
    this.transitioning = true
    try {
      const state = ui.snapshotModuleView(ui.section)
      if (!state || !(await this.flushLocal())) return
      const result = (await this.request({
        operation: 'dock',
        session: this.session,
        section: ui.section as WorkspaceSection,
        state
      })) as { ok?: boolean }
      if (result?.ok) this.closing = true
      else ui.error(t('moduleWindows.dockFailed'))
    } catch {
      ui.error(t('moduleWindows.dockFailed'))
    } finally {
      this.transitioning = false
    }
  }
  previewDrop(section: Section | null, x?: number, y?: number): void {
    if (!this.isClient) return
    void this.request({
      operation: 'drag-preview',
      section: section as WorkspaceSection | null,
      screenX: x,
      screenY: y
    }).catch(() => {})
  }
  async drop(section: Section, x: number, y: number): Promise<void> {
    if (this.transitioning) return
    this.transitioning = true
    const owner = this.state?.project,
      session = this.session
    try {
      if (this.isClient && !(await this.flushLocal())) return
      this.sync?.flush()
      await ui.flushWorkingState()
      const state = ui.snapshotModuleView(section)
      const result = (await this.request({
        operation: 'drag',
        section: section as WorkspaceSection,
        screenX: x,
        screenY: y,
        session: this.session,
        state
      })) as { ok?: boolean; kind?: string; cancelled?: boolean }
      if (owner !== this.state?.project || session !== this.session) return
      if (result?.ok && result.kind === 'opened' && !this.isClient)
        ui.releaseDetachedView(section, state)
      if (result?.ok && result.kind === 'docked') this.closing = true
      if (!result?.ok && !result?.cancelled) ui.error(t('moduleWindows.dockFailed'))
    } catch {
      ui.error(t('moduleWindows.dockFailed'))
    } finally {
      this.transitioning = false
    }
  }
  private async navigateModule(navigation: ModuleNavigation): Promise<void> {
    if (!this.isClient || !(await this.flushLocal())) return
    try {
      const result = (await this.request({
        operation: 'navigate-module',
        session: this.session,
        navigation
      })) as { ok?: boolean }
      if (!result?.ok) ui.error(t('moduleWindows.openFailed'))
    } catch {
      ui.error(t('moduleWindows.openFailed'))
    }
  }
  async showOwner(): Promise<void> {
    await this.request({ operation: 'control', command: 'show-owner' })
  }
  async saveRecovery(): Promise<boolean> {
    if (!this.state?.project || this.state.project.meta.readOnly) return false
    return platform.saveTextFile(
      this.state.project.meta.name + '-recovered.laim.json',
      this.state.serializeSession()
    )
  }
  private context(value: unknown, from: number): LocationPair {
    const own = this.location(),
      input = value as Partial<LocationPair> | null
    const clean = (location: HistoryLocation | undefined): HistoryLocation =>
      location &&
      SECTIONS.includes(location.section) &&
      (!location.view ||
        Object.values(location.view).every((v) => v === null || typeof v === 'string'))
        ? { ...location, windowId: from }
        : { ...own, windowId: from }
    return { before: clean(input?.before), after: clean(input?.after) }
  }
  private async message(message: ModuleMessage): Promise<void> {
    if (message.kind === 'dock-preview') {
      this.dockPreview = message.section
      return
    }
    if (message.kind === 'peers') {
      this.peerCount = message.count
      return
    }
    if (message.kind === 'disconnected') {
      this.connected = false
      return
    }
    if (message.kind === 'update') {
      if (!this.isClient) return
      this.updates.push(message)
      if (this.session && !this.queue.length)
        this.receiving = this.receiving.then(() => this.receiveUpdates())
      return
    }
    if (message.kind === 'navigate') {
      await this.receiving
      ui.restoreHistoryLocation(message.location as HistoryLocation)
      return
    }
    if (message.kind !== 'request') return
    if (['flush', 'freeze', 'prepare-close'].includes(message.operation) && this.hasModal()) {
      await this.request({
        operation: 'reply',
        id: message.id,
        result: { ok: false, error: 'busy' }
      }).catch(() => {})
      return
    }
    let result: unknown = { ok: false, error: 'unsupported' }
    try {
      if (message.operation === 'dock' && !this.isClient && this.state?.project) {
        const data = message.data as {
            session: string
            section: WorkspaceSection
            state: WorkspaceTransfer
          },
          session = this.session
        if (
          data.session === session &&
          SECTIONS.includes(data.section) &&
          !this.frozen &&
          !this.transitioning &&
          !ui.chooseReq &&
          !ui.confirmReq &&
          !ui.promptReq &&
          !(
            typeof document !== 'undefined' &&
            document.querySelector('dialog[open],[aria-modal="true"]')
          )
        ) {
          this.sync?.flush()
          await ui.flushWorkingState()
          let replace = true
          if (ui.moduleDraftConflict(data.section, data.state))
            replace =
              (await ui.choose(
                t('moduleWindows.draftConflictTitle'),
                t('moduleWindows.draftConflictBody'),
                [
                  { value: 'replace', label: t('moduleWindows.replaceDraft'), danger: true },
                  { value: 'cancel', label: t('common.cancel') }
                ]
              )) === 'replace'
          result = {
            ok: replace && session === this.session && ui.acceptModuleView(data.section, data.state)
          }
        }
      } else if (message.operation === 'navigate-module' && !this.isClient && this.state?.project) {
        const data = message.data as { session: string; navigation: ModuleNavigation },
          nav = data.navigation
        if (
          data.session === this.session &&
          SECTIONS.includes(nav.section) &&
          !this.frozen &&
          !this.transitioning &&
          !ui.chooseReq &&
          !ui.promptReq &&
          !ui.confirmReq &&
          !(
            typeof document !== 'undefined' &&
            document.querySelector('dialog[open],[aria-modal="true"]')
          )
        ) {
          this.sync?.flush()
          if (nav.pluginId) ui.goPlugin(nav.pluginId)
          else if (nav.location) ui.restoreHistoryLocation(nav.location as HistoryLocation)
          else if (nav.target) {
            if (nav.lexemeDraft) ui.lexemeDraft = nav.lexemeDraft
            ui.jump(
              nav.section,
              nav.target.kind,
              nav.target.id,
              nav.target.languageId,
              nav.target.sub
            )
          } else ui.go(nav.section)
          result = { ok: true }
        }
      } else if (message.operation === 'cache-conflict') {
        this.frozen = true
        this.closing = false
        const action = await ui.choose(
          t('moduleWindows.draftConflictTitle'),
          t('moduleWindows.closeDraftBody'),
          [
            { value: 'dock', label: t('moduleWindows.dock'), primary: true },
            { value: 'discard', label: t('moduleWindows.discardDraft'), danger: true },
            { value: 'cancel', label: t('common.cancel') }
          ]
        )
        result = { action: action ?? 'cancel' }
      } else if (message.operation === 'cache-view' && !this.isClient && this.state?.project) {
        const data = message.data as {
          session: string
          section: WorkspaceSection
          state: WorkspaceTransfer
        }
        const ok =
          data.session === this.session &&
          SECTIONS.includes(data.section) &&
          ui.acceptModuleView(data.section, data.state, { activate: false })
        result = { ok, error: ok ? undefined : 'view-conflict' }
      } else if (message.operation === 'snapshot' && !this.isClient && this.state?.project) {
        this.sync?.flush()
        result = {
          session: this.session,
          revision: this.revision,
          json: this.state.serializeSession(),
          status: this.status()
        } satisfies ModuleSnapshot
      } else if (message.operation === 'edit' && !this.isClient && this.state?.project) {
        const data = message.data as {
            batch: SyncBatch
            context: unknown
            force?: boolean
            session: string
          },
          key = message.from + ':' + data.batch.id
        if (data.session !== this.session) result = { ok: false, error: 'stale-session' }
        else if (this.state.readOnly) result = { ok: false, error: 'readonly' }
        else if (this.accepted.has(key)) result = { ok: true }
        else {
          this.sync?.flush()
          const location = this.context(data.context, message.from)
          this.remoteLocation = location.before
          result = this.sync?.apply(data.batch, { strict: !data.force }) ?? {
            ok: false,
            reason: 'unavailable'
          }
          if ((result as { ok?: boolean }).ok) {
            this.accepted.add(key)
            if (this.accepted.size > 2048)
              this.accepted.delete(this.accepted.values().next().value!)
            this.publish(data.batch)
            this.state.touch()
            this.remoteLocation = location.after
            this.sync?.flush()
            this.publishStatus()
          }
          queueMicrotask(() => {
            this.remoteLocation = null
          })
        }
      } else if (message.operation === 'command' && !this.isClient)
        result = {
          ok: await this.ownerCommand((message.data as { command: ModuleCommand }).command)
        }
      else if (message.operation === 'flush') {
        const ok = this.isClient
          ? await this.flushLocal()
          : (this.sync?.flush(), await ui.flushWorkingState(), true)
        result = { ok: ok && !this.hasModal() }
      } else if (message.operation === 'freeze') {
        this.frozen = true
        const ok = await this.flushLocal()
        if (!ok) this.frozen = false
        result = { ok }
      } else if (message.operation === 'unfreeze') {
        this.frozen = false
        this.closing = false
        result = { ok: true }
      } else if (message.operation === 'prepare-close') {
        this.frozen = true
        if (await this.flushLocal()) {
          await ui.flushWorkingState()
          this.closing = true
          result = { ok: true, section: ui.section, state: ui.snapshotModuleView(ui.section) }
        } else {
          this.frozen = false
          const choice = await ui.choose(
            t('moduleWindows.unsyncedTitle'),
            t('moduleWindows.unsyncedClose'),
            [
              { value: 'copy', label: t('moduleWindows.recovery') },
              { value: 'discard', label: t('native.closeDiscard'), danger: true },
              { value: 'cancel', label: t('native.closeCancel') }
            ]
          )
          const ok = choice === 'discard' || (choice === 'copy' && (await this.saveRecovery()))
          if (ok) {
            this.queue = []
            this.pendingCount = 0
            this.closing = true
            await ui.flushWorkingState()
          }
          result = { ok, allowDisconnected: ok }
        }
      }
    } catch (error) {
      if (message.operation === 'prepare-close' || message.operation === 'freeze') {
        this.frozen = false
        this.closing = false
        ui.error(t('moduleWindows.dockFailed'))
      }
      result = { ok: false, error: String(error) }
    }
    await this.request({ operation: 'reply', id: message.id, result }).catch(() => {})
  }
}
export const moduleWindows = new ModuleWindows()
