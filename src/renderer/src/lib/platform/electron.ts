import type { AccountOperation, AccountInput, AccountResult } from '../../../../shared/account'
import type { SupportOperation, SupportInput, SupportResult } from '../../../../shared/support'
import type {
  AppInfo,
  OpenResult,
  PlatformAPI,
  Prefs,
  RecentEntry,
  SaveTarget,
  MenuAction,
  UpdateCheck
} from './types'
import { DEFAULT_PREFS } from './types'
import { normalizeAnalysisPreferences } from '../../../../shared/analysis-budget'

type Bridge = {
  support: (operation: SupportOperation, input?: SupportInput) => Promise<SupportResult>
  account: (operation: AccountOperation, input?: AccountInput) => Promise<AccountResult>
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  on: (channel: string, cb: (...args: unknown[]) => void) => void
}

function bridge(): Bridge {
  const b = (window as unknown as { qianyuji?: Bridge }).qianyuji
  if (!b) throw new Error('Electron bridge 未注入')
  return b
}

export const electronPlatform: PlatformAPI = {
  kind: 'electron',
  externalAnalysis: {
    read: () =>
      bridge().invoke('external:settings') as Promise<
        import('../../../../shared/external-analysis').ExternalOptions
      >,
    save: (settings) =>
      bridge().invoke('external:save', settings) as Promise<
        import('../../../../shared/external-analysis').ExternalOptions
      >,
    run: (id, input) =>
      bridge().invoke('external:analyze', id, input) as Promise<
        import('../../../../shared/external-analysis').ExternalResult
      >,
    cancel: async (id) => {
      await bridge().invoke('external:cancel', id)
    }
  },
  showContextMenu: (request) =>
    bridge().invoke('ui:contextMenu', request) as Promise<string | null>,
  closeContextMenu: async (id) => {
    await bridge().invoke('ui:closeContextMenu', id)
  },
  support(operation, input) {
    return bridge().support(operation, input)
  },
  account(operation, input) {
    return bridge().account(operation, input)
  },

  async info() {
    return (await bridge().invoke('app:info')) as AppInfo
  },

  async openProject() {
    const r = (await bridge().invoke('project:open')) as { path: string; content: string } | null
    if (!r) return null
    return { target: { path: r.path, handleKey: null, name: baseName(r.path) }, content: r.content }
  },

  async openRecent(entry) {
    if (!entry.path) return null
    const r = (await bridge().invoke('project:read', entry.path)) as { content: string } | null
    if (!r) return null
    return {
      target: { path: entry.path, handleKey: null, name: baseName(entry.path) },
      content: r.content
    } satisfies OpenResult
  },

  async chooseProjectDirectory() {
    return (await bridge().invoke('prefs:chooseProjectDirectory')) as string | null
  },
  async saveProject(target, content, suggestedName, force, sourceTarget) {
    let path = target?.path ?? null
    if (!path) {
      path = (await bridge().invoke('project:saveAs', suggestedName, sourceTarget?.path)) as
        string | null
      if (!path) return null
      // 另存为是用户自己挑的位置（要覆盖的话对话框已经问过了），不再比对
      force = true
    }
    const r = (await bridge().invoke('project:write', path, content, !!force)) as {
      conflict?: boolean
    } | null
    if (r?.conflict) return 'conflict'
    return { path, handleKey: null, name: baseName(path) } satisfies SaveTarget
  },

  async exportFolder(files, suggestedName) {
    return (await bridge().invoke('project:exportFolder', files, suggestedName)) as boolean
  },

  async readTextFiles(opts) {
    return (await bridge().invoke('file:readText', opts)) as { name: string; content: string }[]
  },
  async readBinaryFiles(opts) {
    return (await bridge().invoke('file:readBinary', opts)) as { name: string; base64: string }[]
  },
  async mcpStart(port: number, token: string) {
    return (await bridge().invoke('mcp:start', port, token)) as {
      ok: boolean
      url?: string
      port?: number
      error?: string
    }
  },
  async mcpStop() {
    await bridge().invoke('mcp:stop')
  },
  async mcpStatus() {
    return (await bridge().invoke('mcp:status')) as {
      running: boolean
      url?: string
      port?: number
    }
  },
  async mcpReply(id: number, result: unknown, error?: string) {
    await bridge().invoke('mcp:reply', id, result, error)
  },
  onMcpRequest(cb: (req: unknown) => void) {
    bridge().on('mcp:request', (req) => cb(req))
  },
  async listPlugins() {
    return (await bridge().invoke('plugins:list')) as {
      dir: string
      manifest: unknown
      error?: string
    }[]
  },
  async pluginsDir() {
    return (await bridge().invoke('plugins:dir')) as string
  },
  async openPluginsFolder() {
    return (await bridge().invoke('plugins:openFolder')) as string
  },
  async listFonts() {
    return (await bridge().invoke('fonts:list')) as { file: string; size: number }[]
  },
  async readFont(file) {
    return (await bridge().invoke('fonts:read', file)) as string | null
  },
  async saveFont(file, base64) {
    return (await bridge().invoke('fonts:save', file, base64)) as boolean
  },
  async deleteFont(file) {
    await bridge().invoke('fonts:delete', file)
  },
  async installBuiltinFont(file) {
    return (await bridge().invoke('fonts:installBuiltin', file)) as boolean
  },
  async downloadFont(url, file) {
    return (await bridge().invoke('fonts:download', url, file)) as { ok: boolean; error?: string }
  },
  async cancelFontDownload(file) {
    await bridge().invoke('fonts:cancelDownload', file)
  },
  onFontProgress(cb) {
    bridge().on('fonts:progress', (p) => cb(p as { file: string; received: number; total: number }))
  },
  onMenu(cb) {
    bridge().on('menu', (a) => cb(a as MenuAction))
  },
  async exportPdf(html, suggestedName) {
    return (await bridge().invoke('export:pdf', html, suggestedName)) as boolean
  },
  async saveTextFile(suggestedName, content) {
    return (await bridge().invoke('file:saveText', suggestedName, content)) as boolean
  },
  async saveBinaryFile(suggestedName, data) {
    return (await bridge().invoke('file:saveBinary', suggestedName, data)) as boolean
  },

  async getRecent() {
    return (await bridge().invoke('recent:get')) as RecentEntry[]
  },
  async addRecent(entry) {
    await bridge().invoke('recent:add', entry)
  },
  async clearRecent() {
    await bridge().invoke('recent:clear')
  },
  manageRecent: (request) =>
    bridge().invoke('recent:manage', request) as ReturnType<PlatformAPI['manageRecent']>,
  async setActiveProject(target) {
    await bridge().invoke('project:active', target?.path ?? null)
  },
  async setShortcutCapture(active) {
    await bridge().invoke('app:shortcutCapture', active)
  },
  async setTextEditing(state) {
    await bridge().invoke('app:setTextEditing', state)
  },
  workspace: (request) =>
    bridge().invoke('workspace:request', request) as ReturnType<PlatformAPI['workspace']>,
  moduleRequest: (request) => bridge().invoke('module:request', request),
  onModuleMessage: (callback) =>
    bridge().on('module:message', (value) => callback(value as Parameters<typeof callback>[0])),
  async viewZoom(action) {
    await bridge().invoke('app:viewZoom', action)
  },

  async getPrefs() {
    const p = (await bridge().invoke('prefs:get')) as Partial<Prefs> | null
    return { ...DEFAULT_PREFS, ...(p ?? {}) }
  },
  async setPrefs(p) {
    await bridge().invoke('prefs:set', p)
  },
  async updateAnalysisBudget(update) {
    return normalizeAnalysisPreferences(await bridge().invoke('prefs:analysisBudget', update))
  },
  onAnalysisBudgetChange(callback) {
    bridge().on('analysisBudget:changed', (value) => callback(normalizeAnalysisPreferences(value)))
  },

  async loadSnapshot() {
    return (await bridge().invoke('snapshot:load')) as string | null
  },
  async saveSnapshot(content) {
    await bridge().invoke('snapshot:save', content)
  },

  async loadStudySettings(projectId) {
    return (await bridge().invoke('study:load', projectId)) as string | null
  },
  async saveStudySettings(projectId, content) {
    await bridge().invoke('study:save', projectId, content)
  },

  setDirty(dirty) {
    void bridge().invoke('app:setDirty', dirty)
  },
  setReadOnly(readOnly) {
    // 只是个提醒：宿主不认（旧版本的主进程）也不算出错
    void bridge()
      .invoke('app:setReadOnly', readOnly)
      .catch(() => {})
  },
  setNativeText(locale, text) {
    void bridge()
      .invoke('app:setNativeText', locale, text)
      .catch(() => {})
  },
  onSaveAndClose(cb) {
    bridge().on('app:save-and-close', () => {
      void cb()
    })
  },
  closeNow() {
    void bridge().invoke('app:closeNow')
  },

  async showInFolder(path) {
    await bridge().invoke('shell:showInFolder', path)
  },
  async openExternal(url) {
    await bridge().invoke('shell:openExternal', url)
  },
  async checkUpdate() {
    return (await bridge().invoke('app:checkUpdate')) as UpdateCheck
  },
  async downloadUpdate(url, name, version) {
    return (await bridge().invoke('app:downloadUpdate', url, name, version)) as {
      ok: boolean
      path?: string
      error?: string
    }
  },
  async cancelUpdateDownload() {
    await bridge().invoke('app:cancelDownloadUpdate')
  },
  onUpdateProgress(cb) {
    bridge().on('update:progress', (p) => cb(p as { received: number; total: number }))
  },
  async installUpdate(path) {
    return (await bridge().invoke('app:installUpdate', path)) as {
      ok: boolean
      manual?: boolean
      error?: string
    }
  }
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}
