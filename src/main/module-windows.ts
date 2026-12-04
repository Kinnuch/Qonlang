import {
  app,
  BrowserWindow,
  screen,
  type BrowserWindowConstructorOptions,
  type WebContents
} from 'electron'
import { randomUUID } from 'node:crypto'
import {
  WORKSPACE_SECTIONS,
  normalizeWorkspaceTransfer,
  type WorkspaceTransfer,
  type WorkspaceSection
} from '../shared/workspace'
import { validSyncBatch } from '../shared/model-sync'
import type {
  ModuleInvoke,
  ModuleMessage,
  ModuleSnapshot,
  ModuleWindowInfo
} from '../shared/module-windows'

const childDenied = new Set([
  'project:open',
  'project:read',
  'project:write',
  'project:saveAs',
  'project:active',
  'recent:add',
  'recent:manage',
  'recent:clear',
  'snapshot:save',
  'snapshot:load',
  'mcp:start',
  'mcp:stop',
  'mcp:reply',
  'app:setDirty',
  'app:setReadOnly',
  'app:installUpdate',
  'app:closeNow'
])
type Peer = {
  contents: WebContents
  window: BrowserWindow
  section: WorkspaceSection
  session: string
  closing: boolean
  allowedClose: boolean
  initialState?: WorkspaceTransfer
  finishReady?: (ok: boolean) => void
}
export class ModuleWindowManager {
  private owner: BrowserWindow | null = null
  private peers = new Map<number, Peer>()
  private pending = new Map<
    string,
    { target: number; resolve: (result: unknown) => void; timer: ReturnType<typeof setTimeout> }
  >()
  private session = ''
  private force = false
  private quitting = false
  private ownerAlive = true
  private ownerClosePending = false
  private ownerCloseReady = false
  private previewSource: number | null = null
  constructor(
    private options: {
      entry: string
      preload: string
      windowOptions: () => BrowserWindowConstructorOptions
      install: (window: BrowserWindow) => void
      beforeDestroy?: () => void
      forcedOwnerClose?: () => boolean
    }
  ) {}
  get interceptQuit(): boolean {
    return !this.force && ((!!this.owner && this.ownerAlive) || this.peers.size > 0)
  }
  setOwner(window: BrowserWindow): void {
    this.owner = window
    const ownerId = window.webContents.id
    this.ownerAlive = true
    this.force = false
    this.cancelOwnerClose()
    this.session = ''
    window.on('close', (event) => {
      if (this.force || this.options.forcedOwnerClose?.()) return
      if ([...this.peers.values()].some((peer) => peer.session === this.session)) {
        event.preventDefault()
        if (this.ownerClosePending) return
        this.ownerClosePending = true
        void this.callOwner(window.webContents.id, 'flush').then((result) => {
          this.ownerClosePending = false
          if (window.isDestroyed()) return
          if (!(result as { ok?: boolean })?.ok) {
            window.show()
            window.focus()
            return
          }
          if ([...this.peers.values()].some((peer) => peer.session === this.session)) window.hide()
          else {
            this.ownerCloseReady = true
            window.close()
          }
        })
        return
      }
      if (this.ownerCloseReady) {
        this.ownerCloseReady = false
        return
      }
      if (window.webContents.isLoadingMainFrame()) return
      event.preventDefault()
      if (this.ownerClosePending) return
      this.ownerClosePending = true
      void this.callOwner(window.webContents.id, 'flush').then((result) => {
        if (window.isDestroyed()) return
        if ((result as { ok?: boolean })?.ok) {
          this.ownerCloseReady = true
          window.close()
        } else this.cancelOwnerClose()
      })
    })
    window.webContents.on('render-process-gone', () => {
      this.ownerAlive = false
      this.cancelPending(ownerId)
      for (const peer of this.peers.values())
        this.send(peer.contents, { kind: 'disconnected', reason: 'owner-gone' })
    })
    window.on('closed', () => {
      this.cancelPending(ownerId)
      this.owner = null
      this.ownerAlive = false
      for (const peer of this.peers.values())
        this.send(peer.contents, { kind: 'disconnected', reason: 'owner-closed' })
    })
  }
  cancelOwnerClose(): void {
    this.ownerClosePending = false
    this.ownerCloseReady = false
  }
  info(contents: WebContents): ModuleWindowInfo | null {
    const peer = this.peers.get(contents.id)
    return peer && this.owner
      ? {
          id: contents.id,
          ownerId: this.owner.webContents.id,
          section: peer.section,
          initialState: peer.initialState
        }
      : null
  }
  allowed(contents: WebContents, channel: string): boolean {
    return this.peers.has(contents.id) && !childDenied.has(channel)
  }
  focused(): BrowserWindow | null {
    const focused = BrowserWindow.getFocusedWindow()
    return focused && (focused === this.owner || this.peers.has(focused.webContents.id))
      ? focused
      : this.owner
  }
  private cancelPending(id: number): void {
    for (const [key, pending] of this.pending)
      if (pending.target === id) {
        this.pending.delete(key)
        clearTimeout(pending.timer)
        pending.resolve({ ok: false, error: 'disconnected' })
      }
  }
  private send(contents: WebContents, message: ModuleMessage): boolean {
    try {
      if (contents.isDestroyed()) return false
      contents.send('module:message', message)
      return true
    } catch {
      return false
    }
  }
  private call(
    contents: WebContents,
    from: number,
    operation: Extract<ModuleMessage, { kind: 'request' }>['operation'],
    data?: unknown
  ): Promise<unknown> {
    if (contents.isDestroyed()) return Promise.resolve({ ok: false, error: 'disconnected' })
    const id = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, error: 'timeout' })
      }, 30000)
      this.pending.set(id, { target: contents.id, resolve, timer })
      if (!this.send(contents, { kind: 'request', id, from, operation, data })) {
        this.pending.delete(id)
        clearTimeout(timer)
        resolve({ ok: false, error: 'disconnected' })
      }
    })
  }
  private callOwner(
    from: number,
    operation: Extract<ModuleMessage, { kind: 'request' }>['operation'],
    data?: unknown
  ): Promise<unknown> {
    return this.owner && this.ownerAlive
      ? this.call(this.owner.webContents, from, operation, data)
      : Promise.resolve({ ok: false, error: 'disconnected' })
  }
  private peerCount(): void {
    if (this.owner)
      this.send(this.owner.webContents, {
        kind: 'peers',
        count: [...this.peers.values()].filter((peer) => peer.session === this.session).length
      })
  }
  private async open(
    section: WorkspaceSection,
    source: WebContents,
    point?: { x: number; y: number },
    state?: WorkspaceTransfer
  ): Promise<unknown> {
    if (!WORKSPACE_SECTIONS.includes(section) || !this.owner || !this.session)
      return { ok: false, error: 'no-project' }
    const origin = BrowserWindow.fromWebContents(source) ?? this.owner,
      bounds = origin.getNormalBounds(),
      display = screen.getDisplayMatching(bounds).workArea
    const width = bounds.width,
      height = bounds.height,
      x = Math.max(
        display.x,
        Math.min(point?.x ?? bounds.x + 28, display.x + display.width - width)
      ),
      y = Math.max(
        display.y,
        Math.min(point?.y ?? bounds.y + 28, display.y + display.height - height)
      )
    const window = new BrowserWindow({
      ...this.options.windowOptions(),
      width,
      height,
      x,
      y,
      show: false
    })
    const contents = window.webContents,
      contentsId = contents.id
    let finishReady!: (ok: boolean) => void
    const ready = new Promise<boolean>((resolve) => {
      finishReady = resolve
    })
    const peer: Peer = {
      contents,
      window,
      section,
      session: this.session,
      closing: false,
      allowedClose: false,
      initialState: state,
      finishReady
    }
    this.peers.set(contentsId, peer)
    window.on('close', (event) => {
      if (this.force || peer.allowedClose) return
      event.preventDefault()
      void this.closePeer(peer)
    })
    window.on('closed', () => {
      finishReady(false)
      this.clearDockPreview(contentsId)
      this.peers.delete(contentsId)
      this.cancelPending(contentsId)
      this.peerCount()
    })
    window.webContents.on('render-process-gone', () => {
      peer.allowedClose = true
      window.destroy()
    })
    this.options.install(window)
    if (process.platform !== 'darwin') window.setMenu(null)
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) window.show()
    })
    this.peerCount()
    const url = new URL(this.options.entry)
    url.hash = 'module-window=' + randomUUID()
    try {
      await window.loadURL(url.href)
      let timer: ReturnType<typeof setTimeout> | undefined
      const complete = await Promise.race([
        ready,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), 30000)
        })
      ])
      if (timer) clearTimeout(timer)
      if (!complete || !this.ownerAlive || peer.session !== this.session)
        throw Error('VIEW_NOT_READY')
    } catch {
      peer.allowedClose = true
      if (!window.isDestroyed()) window.destroy()
      return { ok: false, error: 'open-failed' }
    }
    return { ok: true, id: contentsId, kind: 'opened' }
  }
  removePeerMenus(): void {
    if (process.platform !== 'darwin')
      for (const peer of this.peers.values())
        if (!peer.window.isDestroyed()) peer.window.setMenu(null)
  }
  private contains(window: BrowserWindow | null, x: number, y: number): boolean {
    if (!window || window.isDestroyed() || !window.isVisible() || window.isMinimized?.())
      return false
    const r = window.getBounds()
    return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
  }
  private dockTarget(peer: Peer, x: number, y: number): boolean {
    return (
      !this.contains(peer.window, x, y) &&
      this.contains(this.owner, x, y) &&
      ![...this.peers.values()].some((other) => other !== peer && this.contains(other.window, x, y))
    )
  }
  private clearDockPreview(source?: number): void {
    if (this.previewSource === null || (source !== undefined && this.previewSource !== source))
      return
    this.previewSource = null
    if (this.owner) this.send(this.owner.webContents, { kind: 'dock-preview', section: null })
  }
  private async dock(peer: Peer, section: WorkspaceSection, state: unknown): Promise<unknown> {
    const transfer = normalizeWorkspaceTransfer(section, state)
    if (
      peer.closing ||
      !this.owner ||
      !this.ownerAlive ||
      peer.session !== this.session ||
      !WORKSPACE_SECTIONS.includes(section) ||
      !transfer
    )
      return { ok: false, error: 'unavailable' }
    peer.closing = true
    const session = this.session
    try {
      const frozen = (await this.call(peer.contents, peer.contents.id, 'freeze')) as {
        ok?: boolean
      }
      if (!frozen?.ok || session !== this.session) return { ok: false, error: 'unsynced' }
      this.owner.show()
      this.owner.focus()
      this.clearDockPreview()
      const result = (await this.callOwner(peer.contents.id, 'dock', {
        session,
        section,
        state: transfer
      })) as { ok?: boolean }
      if (!result?.ok || session !== this.session || peer.session !== session)
        return { ok: false, error: 'unavailable' }
      peer.allowedClose = true
      setTimeout(() => {
        if (!peer.window.isDestroyed()) peer.window.close()
      }, 0)
      return { ok: true, kind: 'docked' }
    } finally {
      peer.closing = false
      if (!peer.allowedClose && !peer.contents.isDestroyed())
        await this.call(peer.contents, 0, 'unfreeze')
    }
  }
  private async closePeer(peer: Peer): Promise<void> {
    if (peer.closing) return
    peer.closing = true
    try {
      const response = (await this.call(peer.contents, peer.contents.id, 'prepare-close')) as {
        ok?: boolean
        section?: WorkspaceSection
        state?: WorkspaceTransfer
        allowDisconnected?: boolean
      }
      if (!response?.ok) return
      if (response.section && response.state && this.ownerAlive && peer.session === this.session) {
        const cached = (await this.callOwner(peer.contents.id, 'cache-view', {
          session: this.session,
          section: response.section,
          state: response.state
        })) as { ok?: boolean; error?: string }
        if (!cached?.ok && this.ownerAlive && peer.session === this.session) {
          const choice =
            cached?.error === 'view-conflict'
              ? ((await this.call(peer.contents, peer.contents.id, 'cache-conflict')) as {
                  action?: string
                })
              : null
          if (choice?.action === 'dock') {
            peer.closing = false
            await this.dock(peer, response.section, response.state)
            return
          }
          if (choice?.action !== 'discard') {
            await this.call(peer.contents, 0, 'unfreeze')
            return
          }
        }
      }
      if (
        (!this.ownerAlive || peer.session !== this.session) &&
        response.allowDisconnected !== true
      ) {
        this.send(peer.contents, { kind: 'disconnected', reason: 'authority-unavailable' })
        await this.call(peer.contents, 0, 'unfreeze')
        return
      }
      if (!this.ownerAlive && this.peers.size === 1 && response.allowDisconnected === true) {
        setTimeout(() => this.destroyAll(), 0)
        return
      }
      if (
        this.ownerAlive &&
        peer.session !== this.session &&
        this.peers.size === 1 &&
        this.owner &&
        !this.owner.isVisible()
      ) {
        this.owner.show()
        this.owner.focus()
      }
      if (
        this.owner &&
        !this.owner.isVisible() &&
        this.peers.size === 1 &&
        this.ownerAlive &&
        peer.session === this.session
      ) {
        this.owner.show()
        this.owner.focus()
        const done = (await this.callOwner(peer.contents.id, 'command', {
          command: 'closeApplication'
        })) as { ok?: boolean }
        if (!done?.ok) {
          this.owner.hide()
          peer.window.focus()
          this.send(peer.contents, {
            kind: 'request',
            id: randomUUID(),
            from: 0,
            operation: 'unfreeze'
          })
          return
        }
        setTimeout(() => this.destroyAll(), 0)
        return
      }
      peer.allowedClose = true
      setTimeout(() => {
        if (!peer.window.isDestroyed()) peer.window.close()
      }, 0)
    } finally {
      peer.closing = false
    }
  }
  private destroyAll(): void {
    this.force = true
    this.options.beforeDestroy?.()
    for (const peer of this.peers.values()) peer.window.destroy()
    this.owner?.destroy()
  }
  private async prepareDetachedViews(): Promise<{ ok: boolean; prepared: Peer[] }> {
    const prepared: Peer[] = []
    for (const peer of this.peers.values()) {
      if (peer.allowedClose || (this.ownerAlive && peer.session === this.session)) continue
      peer.window.show()
      peer.window.focus()
      const result = (await this.call(peer.contents, peer.contents.id, 'prepare-close')) as {
        ok?: boolean
      }
      if (!result?.ok) return { ok: false, prepared }
      prepared.push(peer)
    }
    return { ok: true, prepared }
  }
  private async releasePrepared(peers: Peer[]): Promise<void> {
    for (const peer of peers)
      if (!peer.contents.isDestroyed()) await this.call(peer.contents, 0, 'unfreeze')
  }
  async prepareExit(): Promise<boolean> {
    const detached = await this.prepareDetachedViews()
    if (!detached.ok) {
      await this.releasePrepared(detached.prepared)
      return false
    }
    if (!this.owner || !this.ownerAlive) {
      await this.releasePrepared(detached.prepared)
      return false
    }
    this.owner.show()
    this.owner.focus()
    const result = (await this.callOwner(this.owner.webContents.id, 'command', {
      command: 'closeApplication'
    })) as { ok?: boolean }
    if (!result?.ok) await this.releasePrepared(detached.prepared)
    return !!result?.ok
  }
  async resumeAfterExit(): Promise<void> {
    for (const window of [
      this.owner,
      ...[...this.peers.values()]
        .filter((peer) => peer.session === this.session)
        .map((peer) => peer.window)
    ])
      if (window && !window.isDestroyed()) await this.call(window.webContents, 0, 'unfreeze')
  }
  acceptPreparedExit(): void {
    this.force = true
    this.options.beforeDestroy?.()
  }
  async beforeQuit(): Promise<boolean> {
    if (this.force) return true
    if (this.quitting) return false
    this.quitting = true
    let prepared: Peer[] = [],
      accepted = false
    try {
      const detached = await this.prepareDetachedViews()
      prepared = detached.prepared
      if (!detached.ok) return false
      if (this.owner && this.ownerAlive) {
        this.owner.show()
        this.owner.focus()
        const result = (await this.callOwner(this.owner.webContents.id, 'command', {
          command: 'closeApplication'
        })) as { ok?: boolean }
        accepted = !!result?.ok
      } else accepted = true
      if (accepted)
        setTimeout(() => {
          this.destroyAll()
          app.quit()
        }, 0)
      return false
    } finally {
      this.quitting = false
      if (!accepted)
        await this.releasePrepared(this.ownerAlive ? prepared : [...this.peers.values()])
    }
  }
  async request(sender: WebContents, value: unknown): Promise<unknown> {
    if (!value || typeof value !== 'object') return { ok: false, error: 'invalid' }
    const request = value as ModuleInvoke,
      isOwner = sender === this.owner?.webContents,
      peer = this.peers.get(sender.id)
    if (!isOwner && !peer) return { ok: false, error: 'untrusted' }
    if (request.operation === 'reply') {
      const pending = this.pending.get(request.id)
      if (!pending || pending.target !== sender.id) return false
      this.pending.delete(request.id)
      clearTimeout(pending.timer)
      pending.resolve(request.result)
      return true
    }
    if (request.operation === 'publish') {
      if (
        !isOwner ||
        typeof request.session !== 'string' ||
        !Number.isSafeInteger(request.revision) ||
        request.revision < 0 ||
        (request.batch && !validSyncBatch(request.batch))
      )
        return false
      if (this.session !== request.session) {
        this.session = request.session
        for (const current of this.peers.values())
          if (current.session !== this.session) {
            current.finishReady?.(false)
            this.send(current.contents, {
              kind: 'disconnected',
              reason: 'project-changed'
            })
          }
      }
      for (const current of this.peers.values())
        if (current.session === this.session)
          this.send(current.contents, {
            kind: 'update',
            session: request.session,
            revision: request.revision,
            batch: request.batch,
            status: request.status
          })
      return true
    }
    if (request.operation === 'open') {
      const state =
        request.state === undefined
          ? undefined
          : normalizeWorkspaceTransfer(request.section, request.state)
      if (state === null) return { ok: false, error: 'invalid-view' }
      return this.open(request.section, sender, undefined, state)
    }
    if (request.operation === 'dock') {
      if (!peer || request.session !== this.session) return { ok: false, error: 'stale-session' }
      return this.dock(peer, request.section, request.state)
    }
    if (request.operation === 'drag-preview') {
      if (!peer) return false
      const target =
        request.section !== null &&
        WORKSPACE_SECTIONS.includes(request.section) &&
        Number.isFinite(request.screenX) &&
        Number.isFinite(request.screenY) &&
        this.dockTarget(peer, request.screenX!, request.screenY!)
          ? request.section
          : null
      if (target) {
        this.previewSource = sender.id
        if (this.owner) this.send(this.owner.webContents, { kind: 'dock-preview', section: target })
      } else this.clearDockPreview(sender.id)
      return !!target
    }
    if (request.operation === 'drag') {
      if (
        request.state !== undefined &&
        !normalizeWorkspaceTransfer(request.section, request.state)
      )
        return { ok: false, error: 'invalid-view' }
      if (
        !Number.isFinite(request.screenX) ||
        !Number.isFinite(request.screenY) ||
        !WORKSPACE_SECTIONS.includes(request.section)
      )
        return { ok: false, error: 'invalid' }
      this.clearDockPreview(sender.id)
      if (peer) {
        if (request.session !== this.session || peer.session !== this.session)
          return { ok: false, error: 'stale-session' }
        if (this.dockTarget(peer, request.screenX, request.screenY))
          return this.dock(peer, request.section, request.state)
        if (
          [this.owner, ...[...this.peers.values()].map((p) => p.window)].some((window) =>
            this.contains(window, request.screenX, request.screenY)
          )
        )
          return { ok: false, cancelled: true }
        const bounds = peer.window.getBounds(),
          area = screen.getDisplayMatching({
            x: request.screenX,
            y: request.screenY,
            width: 1,
            height: 1
          }).workArea
        peer.window.setPosition(
          Math.max(area.x, Math.min(request.screenX, area.x + area.width - bounds.width)),
          Math.max(area.y, Math.min(request.screenY, area.y + area.height - bounds.height))
        )
        return { ok: true, kind: 'moved' }
      }
      if (
        this.contains(this.owner, request.screenX, request.screenY) ||
        [...this.peers.values()].some((p) =>
          this.contains(p.window, request.screenX, request.screenY)
        )
      )
        return { ok: false, cancelled: true }
      return this.open(
        request.section,
        sender,
        { x: request.screenX, y: request.screenY },
        normalizeWorkspaceTransfer(request.section, request.state) ?? undefined
      )
    }
    if (request.operation === 'navigate-module') {
      if (
        !peer ||
        request.session !== this.session ||
        peer.session !== this.session ||
        !request.navigation ||
        !WORKSPACE_SECTIONS.includes(request.navigation.section)
      )
        return { ok: false, error: 'stale-session' }
      this.owner?.show()
      this.owner?.focus()
      return this.callOwner(sender.id, 'navigate-module', {
        session: this.session,
        navigation: request.navigation
      })
    }
    if (request.operation === 'ready') {
      if (!peer || request.session !== this.session || peer.session !== this.session) return false
      peer.initialState = undefined
      peer.finishReady?.(true)
      return true
    }
    if (request.operation === 'attach') {
      if (peer && peer.session !== this.session) return { ok: false, error: 'stale-session' }
      if (!peer) return { ok: false, error: 'not-view' }
      const snapshot = (await this.callOwner(sender.id, 'snapshot')) as ModuleSnapshot
      if (snapshot?.session) {
        peer.session = snapshot.session
        this.peerCount()
      }
      return snapshot
    }
    if (request.operation === 'edit') {
      if (
        !peer ||
        request.session !== peer.session ||
        request.session !== this.session ||
        !validSyncBatch(request.batch)
      )
        return { ok: false, error: 'stale-session' }
      return this.callOwner(sender.id, 'edit', { ...request, windowId: sender.id })
    }
    if (request.operation === 'command') {
      if (!peer || request.session !== peer.session || request.session !== this.session)
        return { ok: false, error: 'stale-session' }
      return this.callOwner(sender.id, 'command', { command: request.command })
    }
    if (request.operation === 'close') {
      if (peer) void this.closePeer(peer)
      return true
    }
    if (request.operation === 'control') {
      if (request.command === 'show-owner') {
        this.owner?.show()
        this.owner?.focus()
        return true
      }
      if (!isOwner) return false
      if (request.command === 'cancel-close') {
        this.cancelOwnerClose()
        return true
      }
      if (request.command === 'disconnect-peers') {
        for (const p of this.peers.values()) {
          this.send(p.contents, { kind: 'disconnected', reason: 'sync-failed' })
          p.session = 'disconnected:' + p.session
        }
        this.peerCount()
        return true
      }
      if (request.command === 'navigate') {
        const target = this.peers.get(request.windowId ?? -1)
        if (!target || target.session !== this.session) return false
        this.send(target.contents, { kind: 'navigate', location: request.location })
        target.window.show()
        target.window.focus()
        return true
      }
      const peers = [...this.peers.values()].filter((p) => p.session === this.session)
      if (request.command === 'close-peers') {
        for (const p of peers) {
          p.allowedClose = true
          p.window.close()
        }
        return true
      }
      const operation =
        request.command === 'freeze-peers'
          ? 'freeze'
          : request.command === 'unfreeze-peers'
            ? 'unfreeze'
            : 'flush'
      const frozen: Peer[] = []
      let complete = true
      for (const p of peers) {
        const result = (await this.call(p.contents, sender.id, operation)) as { ok?: boolean }
        if (!result?.ok) {
          complete = false
          if (operation === 'freeze')
            for (const previous of frozen) await this.call(previous.contents, sender.id, 'unfreeze')
          if (operation !== 'unfreeze') {
            p.window.show()
            p.window.focus()
            return false
          }
        } else if (operation === 'freeze') frozen.push(p)
      }
      return complete
    }
    return { ok: false, error: 'invalid' }
  }
}
