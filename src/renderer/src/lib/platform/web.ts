/**
 * 网页版平台实现。
 * 首选 File System Access API（Chromium 系）；不支持时退化为 <input type=file> + 下载。
 * 文件句柄与快照存在 IndexedDB，偏好与最近列表存在 localStorage。
 */
import type { OpenResult, PlatformAPI, Prefs, RecentEntry, SaveTarget } from './types'
import { DEFAULT_PREFS } from './types'
import { pickLocale } from '$lib/i18n/systemLocale'
import { decodeTextFile } from '../../../../shared/text-file'
import { nextZoomLevel } from '../../../../shared/view-zoom'
import { normalizeWorkspaceState } from '../../../../shared/workspace'
import {
  applyAnalysisBudgetUpdate,
  normalizeAnalysisPreferences,
  normalizeAnalysisHardware,
  type AnalysisPreferences
} from '../../../../shared/analysis-budget'

const DB_NAME = 'qianyuji'
const STORE = 'kv'
const LS_PREFS = 'qianyuji.prefs'
const LS_RECENT = 'qianyuji.recent'
const SNAPSHOT_KEY = 'snapshot'
let viewZoomLevel = 0
const analysisListeners = new Set<(value: AnalysisPreferences) => void>()
let analysisChannel: BroadcastChannel | null = null,
  analysisListening = false
const analysisChanged = (value: unknown): void => {
  const next = normalizeAnalysisPreferences(value)
  for (const callback of analysisListeners) callback(next)
}
async function withAnalysisPreferenceLock<T>(change: () => Promise<T>): Promise<T> {
  return typeof navigator.locks?.request === 'function'
    ? navigator.locks.request('qonlang-analysis-preferences', change)
    : change()
}

declare global {
  interface Window {
    showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>
    showSaveFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle>
    showDirectoryPicker?: (opts?: unknown) => Promise<FileSystemDirectoryHandle>
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => resolve(req.result as T | undefined)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return undefined
  }
}

async function kvSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      if (value === null || value === undefined) tx.objectStore(STORE).delete(key)
      else tx.objectStore(STORE).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    /* 隐私模式等场景下静默失败 */
  }
}

const pickerTypes = [{ description: 'Qonlang project', accept: { 'application/json': ['.json'] } }]
/** 打开项目时还认整个项目导出的 CSV */
const openPickerTypes = [
  {
    description: 'Qonlang project',
    accept: { 'application/json': ['.json'], 'text/csv': ['.csv'] }
  }
]

async function ensurePermission(
  handle: FileSystemFileHandle,
  mode: 'read' | 'readwrite'
): Promise<boolean> {
  const h = handle as unknown as {
    queryPermission?: (o: { mode: string }) => Promise<string>
    requestPermission?: (o: { mode: string }) => Promise<string>
  }
  if (!h.queryPermission) return true
  if ((await h.queryPermission({ mode })) === 'granted') return true
  return (await h.requestPermission?.({ mode })) === 'granted'
}

function lsGet<T>(key: string, fallback: T): T {
  try {
    const t = localStorage.getItem(key)
    return t ? (JSON.parse(t) as T) : fallback
  } catch {
    return fallback
  }
}

function lsSet(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* ignore */
  }
}

function download(name: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function pickViaInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json,.csv,text/csv'
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

let saveAndCloseCb: (() => Promise<void>) | null = null
let dirtyFlag = false

window.addEventListener('beforeunload', (e) => {
  if (dirtyFlag) {
    e.preventDefault()
    e.returnValue = ''
  }
})

const downloadingFonts = new Map<string, AbortController>()

export const webPlatform: PlatformAPI = {
  moduleRequest: async () => ({ ok: false, error: 'desktop-only' }),
  onModuleMessage: () => {},
  async workspace(request) {
    const key =
      'workspace:' +
      request.identity.projectId +
      ':' +
      (request.identity.handleKey ?? request.identity.path ?? '')
    const previous = normalizeWorkspaceState(await kvGet(key), request.identity.projectId)
    if (request.operation === 'load') return previous
    const next = normalizeWorkspaceState(request.state, request.identity.projectId)
    if (!next) return false
    await kvSet(key, {
      ...next,
      section: request.positionOnly && previous ? previous.section : next.section,
      views: { ...previous?.views, ...next.views }
    })
    return true
  },
  showContextMenu: async () => null,
  closeContextMenu: async () => {},
  kind: 'web',
  async support() {
    return {
      ok: false,
      error: 'DESKTOP_ONLY',
      state: { supported: false, online: false, persisted: false, user: null }
    }
  },
  async account() {
    return {
      ok: false,
      error: 'DESKTOP_ONLY',
      state: { supported: false, online: false, persisted: false, user: null }
    }
  },

  async info() {
    return {
      version: __APP_VERSION__,
      platform: 'web',
      userDataPath: null,
      analysisHardware: normalizeAnalysisHardware({
        source: 'browser',
        logicalCores: navigator.hardwareConcurrency,
        parallelism: navigator.hardwareConcurrency,
        memoryGiB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      })
    }
  },

  async openProject() {
    if (window.showOpenFilePicker) {
      try {
        const [handle] = await window.showOpenFilePicker({
          types: openPickerTypes,
          multiple: false
        })
        const file = await handle.getFile()
        const key = `handle:${crypto.randomUUID()}`
        await kvSet(key, handle)
        return {
          target: { path: null, handleKey: key, name: file.name },
          content: await file.text()
        } satisfies OpenResult
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return null
        throw e
      }
    }
    const file = await pickViaInput()
    if (!file) return null
    return { target: { path: null, handleKey: null, name: file.name }, content: await file.text() }
  },

  async openRecent(entry) {
    if (!entry.handleKey) return null
    const handle = await kvGet<FileSystemFileHandle>(entry.handleKey)
    if (!handle) return null
    if (!(await ensurePermission(handle, 'read'))) return null
    try {
      const file = await handle.getFile()
      return {
        target: { path: null, handleKey: entry.handleKey, name: file.name },
        content: await file.text()
      }
    } catch {
      return null
    }
  },

  async saveProject(target, content, suggestedName) {
    if (window.showSaveFilePicker) {
      let handle: FileSystemFileHandle | undefined
      let key = target?.handleKey ?? null
      if (key) handle = await kvGet<FileSystemFileHandle>(key)
      if (!handle) {
        try {
          handle = await window.showSaveFilePicker({ suggestedName, types: pickerTypes })
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return null
          throw e
        }
        key = `handle:${crypto.randomUUID()}`
        await kvSet(key, handle)
      }
      if (!(await ensurePermission(handle, 'readwrite'))) return null
      const w = await handle.createWritable()
      await w.write(content)
      await w.close()
      return { path: null, handleKey: key, name: handle.name } satisfies SaveTarget
    }
    download(suggestedName, content)
    return { path: null, handleKey: null, name: suggestedName }
  },

  async exportFolder(files, suggestedName) {
    if (window.showDirectoryPicker) {
      let dir: FileSystemDirectoryHandle
      try {
        dir = await window.showDirectoryPicker({ mode: 'readwrite' })
      } catch {
        return false
      }
      for (const [rel, content] of Object.entries(files)) {
        const parts = rel.split('/')
        let cur = dir
        for (const p of parts.slice(0, -1)) cur = await cur.getDirectoryHandle(p, { create: true })
        const fh = await cur.getFileHandle(parts[parts.length - 1], { create: true })
        const w = await fh.createWritable()
        await w.write(content)
        await w.close()
      }
      return true
    }
    // 退化：把所有文件打成一个 JSON 下载
    download(suggestedName + '.folder.json', JSON.stringify(files, null, 2))
    return true
  },

  async readTextFiles(opts) {
    const files = await new Promise<File[]>((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = opts.multiple
      input.accept = opts.extensions.map((e) => '.' + e).join(',')
      input.onchange = () => resolve(Array.from(input.files ?? []))
      input.oncancel = () => resolve([])
      input.click()
    })
    return Promise.all(
      files.map(async (f) => ({
        name: f.name,
        content: decodeTextFile(new Uint8Array(await f.arrayBuffer()))
      }))
    )
  },
  async readBinaryFiles(opts) {
    const files = await new Promise<File[]>((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = opts.multiple
      input.accept = opts.extensions.map((e) => '.' + e).join(',')
      input.onchange = () => resolve(Array.from(input.files ?? []))
      input.oncancel = () => resolve([])
      input.click()
    })
    return Promise.all(
      files.map(async (f) => {
        const buf = new Uint8Array(await f.arrayBuffer())
        let bin = ''
        for (let i = 0; i < buf.length; i += 0x8000)
          bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
        return { name: f.name, base64: btoa(bin) }
      })
    )
  },
  // 网页版没有 MCP 服务，也没有插件目录
  async mcpStart() {
    return { ok: false, error: 'web' }
  },
  async mcpStop() {
    // 网页版没有服务可停
  },
  async mcpStatus() {
    return { running: false }
  },
  async mcpReply() {
    // 网页版没有主进程可回话
  },
  onMcpRequest() {
    // 网页版收不到请求
  },
  // 网页版没有插件目录
  async listPlugins() {
    return [] as { dir: string; manifest: unknown; error?: string }[]
  },
  async pluginsDir() {
    return ''
  },
  async openPluginsFolder() {
    return ''
  },
  async listFonts() {
    return (await kvGet<{ file: string; size: number }[]>('fonts:index')) ?? []
  },
  async readFont(file) {
    return (await kvGet<string>('font:' + file)) ?? null
  },
  async saveFont(file, base64) {
    const idx = ((await kvGet<{ file: string; size: number }[]>('fonts:index')) ?? []).filter(
      (f) => f.file !== file
    )
    idx.push({ file, size: Math.floor((base64.length * 3) / 4) })
    await kvSet('font:' + file, base64)
    await kvSet('fonts:index', idx)
    return true
  },
  async deleteFont(file) {
    const idx = ((await kvGet<{ file: string; size: number }[]>('fonts:index')) ?? []).filter(
      (f) => f.file !== file
    )
    await kvSet('font:' + file, null)
    await kvSet('fonts:index', idx)
  },
  async installBuiltinFont() {
    // 网页版没有随软件带的字体文件
    return false
  },
  async downloadFont(url, file) {
    if (downloadingFonts.has(file)) return { ok: false, error: 'DOWNLOAD_IN_PROGRESS' }
    const controller = new AbortController()
    downloadingFonts.set(file, controller)
    try {
      const res = await fetch(url, { signal: controller.signal })
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      const buf = new Uint8Array(await res.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000)
        bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      controller.signal.throwIfAborted()
      await this.saveFont(file, btoa(bin))
      return { ok: true }
    } catch (e) {
      if (controller.signal.aborted) return { ok: false, cancelled: true }
      return { ok: false, error: String(e) }
    } finally {
      downloadingFonts.delete(file)
    }
  },
  async cancelFontDownload(file) {
    downloadingFonts.get(file)?.abort()
  },
  onFontProgress() {
    /* 浏览器版不报进度 */
  },
  onMenu() {
    /* 网页版没有应用菜单 */
  },
  async exportPdf(html) {
    const w = window.open('', '_blank')
    if (!w) return false
    w.document.open()
    w.document.write(html)
    w.document.close()
    setTimeout(() => w.print(), 300)
    return true
  },
  async saveTextFile(suggestedName, content) {
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName })
        const w = await handle.createWritable()
        await w.write(content)
        await w.close()
        return true
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return false
        throw e
      }
    }
    download(suggestedName, content)
    return true
  },
  async saveBinaryFile(suggestedName, data) {
    const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' })
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName })
        const w = await handle.createWritable()
        await w.write(blob)
        await w.close()
        return true
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return false
        throw e
      }
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = suggestedName
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  },

  async getRecent() {
    return lsGet<RecentEntry[]>(LS_RECENT, [])
  },
  async addRecent(entry) {
    const list = lsGet<RecentEntry[]>(LS_RECENT, []).filter(
      (r) => !(r.handleKey && r.handleKey === entry.handleKey) && r.name !== entry.name
    )
    list.unshift(entry)
    lsSet(LS_RECENT, list.slice(0, 10))
  },
  async clearRecent() {
    lsSet(LS_RECENT, [])
  },
  async manageRecent(request) {
    const key = request.entry.handleKey
    const list = lsGet<RecentEntry[]>(LS_RECENT, [])
    const index = list.findIndex((r) =>
      key
        ? r.handleKey === key && r.openedAt === request.entry.openedAt
        : r.name === request.entry.name && r.openedAt === request.entry.openedAt
    )
    if (index < 0) return { ok: false, error: 'not-recent' }
    if (request.action !== 'remove') return { ok: false, error: 'desktop-only' }
    lsSet(
      LS_RECENT,
      list.filter((_, i) => i !== index)
    )
    return { ok: true }
  },
  async setActiveProject() {
    // 浏览器没有桌面文件管理操作，也无需登记跨进程的文件占用标记。
  },

  async setShortcutCapture() {
    // 网页没有需要在录键期间屏蔽的桌面菜单。
  },
  async setTextEditing() {
    // 网页版由浏览器直接处理原生文本编辑。
  },
  async viewZoom(action) {
    viewZoomLevel = nextZoomLevel(viewZoomLevel, action)
    document.documentElement.style.zoom = viewZoomLevel ? String(1.2 ** viewZoomLevel) : ''
  },
  async getPrefs() {
    const saved = lsGet<Partial<Prefs>>(LS_PREFS, {})
    // 第一次打开跟着浏览器的语言走
    return {
      ...DEFAULT_PREFS,
      locale: saved.locale ?? pickLocale(navigator.languages ?? []),
      ...saved
    }
  },
  async setPrefs(p) {
    await withAnalysisPreferenceLock(async () => {
      lsSet(LS_PREFS, { ...p, analysisBudget: lsGet<Partial<Prefs>>(LS_PREFS, {}).analysisBudget })
    })
  },
  async updateAnalysisBudget(update) {
    return withAnalysisPreferenceLock(async () => {
      const prefs = lsGet<Partial<Prefs>>(LS_PREFS, {}),
        next = applyAnalysisBudgetUpdate(prefs.analysisBudget, update)
      if (!next) throw Error('INVALID_ANALYSIS_PREFERENCES')
      localStorage.setItem(LS_PREFS, JSON.stringify({ ...prefs, analysisBudget: next }))
      analysisChanged(next)
      analysisChannel?.postMessage(next)
      return next
    })
  },
  onAnalysisBudgetChange(callback) {
    analysisListeners.add(callback)
    if (analysisListening) return
    analysisListening = true
    window.addEventListener('storage', (event) => {
      if (event.key === LS_PREFS)
        analysisChanged(lsGet<Partial<Prefs>>(LS_PREFS, {}).analysisBudget)
    })
    if (typeof BroadcastChannel !== 'undefined') {
      analysisChannel = new BroadcastChannel('qonlang-analysis-budget')
      analysisChannel.onmessage = (event) => analysisChanged(event.data)
    }
  },

  async loadSnapshot() {
    return (await kvGet<string>(SNAPSHOT_KEY)) ?? null
  },
  async saveSnapshot(content) {
    await kvSet(SNAPSHOT_KEY, content)
  },

  async loadStudySettings(projectId) {
    return (await kvGet<string>(`study:${projectId}`)) ?? null
  },
  async saveStudySettings(projectId, content) {
    await kvSet(`study:${projectId}`, content)
  },

  setDirty(d) {
    dirtyFlag = d
  },
  setReadOnly() {
    // 网页版没有开发者工具可关
  },
  setNativeText() {
    // 网页版没有原生菜单
  },
  onSaveAndClose(cb) {
    saveAndCloseCb = cb
  },
  closeNow() {
    dirtyFlag = false
  },

  async showInFolder() {
    /* 网页版无此能力 */
  },
  async openExternal(url) {
    window.open(url, '_blank', 'noopener')
  },
  async checkUpdate() {
    // 网页版跟着页面走，没有安装包要更新
    return { status: 'latest' as const }
  },
  async downloadUpdate() {
    return { ok: false, error: 'web' }
  },
  async cancelUpdateDownload() {
    /* 网页版由浏览器加载更新，无安装包下载任务。 */
  },
  onUpdateProgress() {
    /* 网页版没有安装包 */
  },
  async installUpdate() {
    // 网页版没有安装包
    return { ok: false, error: 'web' }
  }
}

// 让 lint 不抱怨未使用
void saveAndCloseCb
