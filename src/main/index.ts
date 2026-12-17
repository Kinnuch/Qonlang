import { gpuAdapters } from '../shared/gpu-adapters'
import {
  app,
  safeStorage,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  net,
  protocol,
  Menu,
  clipboard,
  screen,
  type MenuItemConstructorOptions
} from 'electron'
import { join, basename, dirname, isAbsolute } from 'path'
import lockfile from 'proper-lockfile'
import { cancelDownload, downloadTo, runDownload, waitForUpdateCheck } from './cancellable-download'
import { ProjectActivity } from './project-activity'
import { ExternalAnalysisClient } from './external-analysis'
import type { ExternalInput, ExternalUpdate } from '../shared/external-analysis'
import { AnalysisPreferenceStore, nativeAnalysisHardware } from './analysis-preferences'
import type { AnalysisPreferences } from '../shared/analysis-budget'
import { WorkspaceStore } from './workspaces'
import { ModuleWindowManager } from './module-windows'
import { validWorkspaceIdentity, type WorkspaceRequest } from '../shared/workspace'
import { projectSaveDialogPath } from './project-save-location'
import { RecentProjectManager } from './recent-projects'
import { startMcpServer, type McpServerHandle, type McpTool } from './mcp'
import { nativeLabel, pickLocale } from './locale'
import { AccountClient } from './account'
import { atomicWrite, projectContentHash, writeProjectFile } from './project-files'
import { SUPPORT_PAYMENT_MODE } from '../shared/support-mode'
import { validContextMenu } from '../shared/context-menu'
import { installMacZoomOut } from './mac-zoom'
import { nextZoomLevel } from '../shared/view-zoom'
import { installShortcutRouting, resetMenuShortcutState } from './shortcut-routing'
import { applicationMenuAccelerator, setTextEditing } from './editing-shortcuts'
import {
  nativeAccelerator,
  normalizeShortcuts,
  type ShortcutOverrides,
  type ShortcutAction
} from '../shared/shortcuts'
import { decodeTextFile } from '../shared/text-file'
import { pathToFileURL } from 'node:url'
import {
  guardIpcHandlers,
  rendererEntryUrl,
  safeExternalUrl,
  secureRendererContents,
  trustedIpcSender
} from './renderer-security'
import {
  promises as fs,
  accessSync,
  constants as fsConstants,
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'fs'
import { createHash, randomUUID } from 'node:crypto'
import { promisify } from 'util'
import type { AppUpdater } from 'electron-updater'
import { execFile, spawn } from 'child_process'
import { electronApp, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import gilatodFont from '../../resources/fonts/Gilatod_unicode.otf?asset'
import {
  MIN_HEIGHT,
  MIN_WIDTH,
  WINDOW_STATE_VERSION,
  defaultWindowSize,
  fitWindowState,
  type WindowState
} from './windowState'
import {
  installerCandidates,
  isPrerelease,
  macBundleMovable,
  macBundlePath,
  macReplaceScript,
  newerThan,
  newestVersion,
  notesForLocale,
  parseLatestYml,
  pickInstaller,
  versionFromReleaseUrl,
  versionsFromReleaseFeed,
  type Installer,
  type InstallerTarget,
  type ReleaseAsset
} from './update'

const execFileAsync = promisify(execFile)

const APP_ID = 'io.github.kinnuch.qonlang'
const GUIDE_URL = 'https://kinnuch.github.io/cerf/qonlang/'
/** 使用指南：中文界面打开中文版，其余打开英文版 */
const guideUrlFor = (locale: string): string => GUIDE_URL + (locale.startsWith('zh') ? '' : 'en/')
const RECENT_MAX = 10
const projectActivity = new ProjectActivity()
process.on('exit', () => projectActivity.clearSync())
const rendererEntry = rendererEntryUrl(
  pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
)

interface Prefs {
  analysisBudget?: AnalysisPreferences
  shortcuts?: ShortcutOverrides
  locale: string
  theme: 'system' | 'light' | 'dark'
  autosaveSeconds: number
  backupCount: number
  defaultProjectDirectory?: string
  reopenLast: boolean
  inspectorWidth: number
  recentSymbols: string[]
  savedSymbols: string[]
  csvPresets: unknown[]
  dismissedHints: string[]
  skin: unknown
  skinPresets: unknown[]
  lexiconColWidths: Record<string, number>
  documentSelectionLookup: boolean
  highlightDuplicates: boolean
  showHelpDots: boolean
  examplesPerEntry: number
  panelSizes: Record<string, number>
  showDerivedMark: boolean
  guideTourAlways: boolean
  seenTours: string[]
  checkUpdates: boolean
  skippedVersion: string
}
const DEFAULT_PREFS: Prefs = {
  locale: 'zh',
  theme: 'system',
  autosaveSeconds: 30,
  backupCount: 20,
  reopenLast: true,
  inspectorWidth: 360,
  recentSymbols: [],
  savedSymbols: [],
  csvPresets: [],
  dismissedHints: [],
  skin: {
    preset: 'default',
    light: {},
    dark: {},
    fonts: { ui: '', data: '', mono: '', corpusText: '', corpusTr: '', gloss: '', script: '' },
    mirror: ''
  },
  skinPresets: [],
  lexiconColWidths: {},
  documentSelectionLookup: true,
  highlightDuplicates: true,
  showHelpDots: true,
  examplesPerEntry: 3,
  panelSizes: {},
  showDerivedMark: true,
  checkUpdates: true,
  skippedVersion: '',
  guideTourAlways: false,
  seenTours: []
}

interface RecentEntry {
  name: string
  path: string | null
  handleKey: string | null
  openedAt: string
}

/**
 * 已经有一个千语集开着时，这个进程就是「后开的」：照样能用，开头提醒一句（两个窗口改同一个项目会互相覆盖），
 * 崩溃快照也另写一个文件，不跟先开的那个抢。锁跟着数据目录走，验收用的隔离实例互不相干
 */
const isPrimary = app.requestSingleInstanceLock()

const userData = (): string => app.getPath('userData')
const prefsFile = (): string => join(userData(), 'prefs.json')
const windowFile = (): string => join(userData(), 'window.json')
const recentFile = (): string => join(userData(), 'recent.json')
/** 先开的用 snapshot.laim.json；后开的各用各的 snapshot-<进程号>.laim.json */
const snapshotFile = (): string =>
  join(userData(), isPrimary ? 'snapshot.laim.json' : `snapshot-${process.pid}.laim.json`)
const ORPHAN_SNAPSHOT = /^snapshot-(\d+)\.laim\.json$/

/** 这个进程还在不在（后开的千语集崩了，它留下的快照才能接手） */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * 启动时找崩溃快照：只有先开的那个会接手。自己的没有时，看看后开的千语集有没有崩了留下的
 * （进程已经不在），挑最新的那份改名成自己的，之后照常恢复或丢弃
 */
async function loadSnapshot(): Promise<string | null> {
  if (!isPrimary) return null
  try {
    return await fs.readFile(snapshotFile(), 'utf8')
  } catch {
    // 自己没有，往下找别人留下的
  }
  const orphans: { file: string; mtime: number }[] = []
  for (const f of await fs.readdir(userData()).catch(() => [] as string[])) {
    const m = ORPHAN_SNAPSHOT.exec(f)
    if (!m || processAlive(Number(m[1]))) continue
    const st = await fs.stat(join(userData(), f)).catch(() => null)
    if (st) orphans.push({ file: join(userData(), f), mtime: st.mtimeMs })
  }
  orphans.sort((a, b) => b.mtime - a.mtime)
  if (!orphans.length) return null
  try {
    await fs.rename(orphans[0].file, snapshotFile())
    return await fs.readFile(snapshotFile(), 'utf8')
  } catch {
    return null
  }
}

/**
 * 每个打开、保存过的项目文件的内容摘要。保存时在跨实例路径锁里核对：
 * 对不上说明在别处被改过（另一个千语集窗口、网盘同步……），先不写，让界面问用户
 */
const fileStamps = new Map<string, string>()

async function rememberStamp(path: string, content: string): Promise<void> {
  fileStamps.set(path, projectContentHash(content))
}
const backupsDir = (): string => join(userData(), 'Backups')
const fontsDir = (): string => join(userData(), 'fonts')
/** 插件目录：一个插件一个子目录，里面 plugin.json + 入口 js */
const pluginsDir = (): string => join(userData(), 'plugins')
/** 学习包导出的设置（给 Qonsona 的）：不进项目文件，按项目 id 各存一份 */
const studyDir = (): string => join(userData(), 'study-export')
/** 项目 id 只留字母数字和连字符，免得拼出目录外的路径 */
const studyFile = (projectId: string): string =>
  join(studyDir(), (String(projectId).replace(/[^A-Za-z0-9-]/g, '') || 'untitled') + '.json')

// ───────────────────────── MCP ─────────────────────────
/** 跑着的 MCP 服务（设置里开了才有） */
let mcp: McpServerHandle | null = null
/** 渲染层还没答复的 tools/call */
const mcpPending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let mcpSeq = 0
let mcpGeneration = 0

/** 把一次工具调用转给渲染层（项目在那边），等它回话 */
function mcpAsk(
  kind: 'list' | 'call',
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  // 拆出的模块窗口只展示副本，所有调用固定送达持有工程的主窗口。
  const win = mainWindow
  if (!win || win.isDestroyed()) return Promise.reject(new Error('千语集窗口没开'))
  const id = ++mcpSeq
  return new Promise((resolve, reject) => {
    mcpPending.set(id, { resolve, reject })
    win.webContents.send('mcp:request', {
      id,
      kind,
      name,
      args,
      expiresAt: Date.now() + 120000,
      generation: mcpGeneration
    })
    // 渲染层卡住时别让客户端一直等（写操作要用户点确认，给得宽一点）
    setTimeout(() => {
      if (!mcpPending.has(id)) return
      mcpPending.delete(id)
      reject(new Error('千语集没有在两分钟内答复'))
    }, 120_000)
  })
}

async function startMcp(port: number, token: string): Promise<{ url: string; port: number }> {
  await stopMcp()
  mcp = await startMcpServer({
    port,
    token,
    version: app.getVersion(),
    listTools: async () => (await mcpAsk('list', '', {})) as McpTool[],
    callTool: (name, args) => mcpAsk('call', name, args),
    onError: (e) => console.error('[mcp]', e)
  })
  return { url: mcp.url, port: mcp.port }
}

async function stopMcp(): Promise<void> {
  const cur = mcp
  mcp = null
  mcpGeneration++
  for (const pending of mcpPending.values()) pending.reject(new Error('MCP 服务已停止或重新启动'))
  mcpPending.clear()
  await cur?.close().catch(() => {})
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

async function writeJson(file: string, v: unknown): Promise<void> {
  await fs.mkdir(dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(v, null, 2), 'utf8')
}
/** 最近列表的短事务共用锁，跨窗口更新不覆盖别的记录。 */
async function mutateRecent(change: (list: RecentEntry[]) => RecentEntry[]): Promise<void> {
  await fs.mkdir(userData(), { recursive: true })
  const release = await lockfile.lock(recentFile(), {
    realpath: false,
    stale: 30000,
    retries: { retries: 100, minTimeout: 20, maxTimeout: 100, factor: 1.2 }
  })
  try {
    const raw = await readJson<RecentEntry[]>(recentFile(), [])
    const next = change(Array.isArray(raw) ? raw : []).slice(0, RECENT_MAX)
    await atomicWrite(recentFile(), JSON.stringify(next, null, 2))
  } finally {
    await release()
  }
}

export interface UpdateInfo {
  version: string
  url: string
  notes: string
  /** 这台机器能直接装的安装包；没有对应资产时为空，只能去下载页 */
  installer: Installer | null
}

/** 检查更新的结果：失败时写明原因，设置页「立即检查」要显示 */
export interface UpdateCheck {
  status: 'newer' | 'latest' | 'failed'
  /** Release 上的最新版本号 */
  latest?: string
  info?: UpdateInfo
  error?: 'offline' | 'rateLimited' | 'notFound'
}

const REPO_URL = 'https://github.com/Kinnuch/Qonlang'

/** 上一次问到的 Release 与它的 ETag（按问的是哪一个分开记）：没变时 GitHub 回 304（注意：不登录时 304 也照扣匿名额度） */
const releaseCache = new Map<string, { etag: string; info: UpdateInfo }>()
/** 接口被限流了：到 GitHub 说的恢复时间之前不再问 */
let apiBlockedUntil = 0
/** 最近一次查到的新版本（下载时按里面的校验值核对） */
let lastInfo: UpdateInfo | null = null

/** 挑安装包要知道的本机情况 */
function installerTarget(): InstallerTarget {
  return {
    platform: process.platform,
    // Apple 芯片上用 Rosetta 跑 x64 版时也挑 arm64 版，更新时顺手换成原生的
    arch: process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64',
    macSelfReplace: canReplaceMacApp()
  }
}

/**
 * 问 GitHub 接口某个 Release（带安装包的校验值与更新说明）：which 是 'latest'（最新的正式版）
 * 或 'tags/v1.0.0-beta.2' 这样指名一个版本。
 * 离线、出错给 null；被限流（403 / 429）时记下恢复时间，沿用上一次问到的
 */
function fetchRelease(which = 'latest'): Promise<{ info: UpdateInfo | null; limited?: boolean }> {
  const cached = releaseCache.get(which)
  if (Date.now() < apiBlockedUntil)
    return Promise.resolve({ info: cached?.info ?? null, limited: true })
  return new Promise((resolve) => {
    const req = net.request({
      url: `https://api.github.com/repos/Kinnuch/Qonlang/releases/${which}`,
      redirect: 'follow'
    })
    req.setHeader('User-Agent', 'Qonlang')
    req.setHeader('Accept', 'application/vnd.github+json')
    if (cached) req.setHeader('If-None-Match', cached.etag)
    const timer = setTimeout(() => {
      req.abort()
      resolve({ info: null })
    }, 8000)
    req.on('response', (res) => {
      if (res.statusCode === 304 && cached) {
        clearTimeout(timer)
        return resolve({ info: cached.info })
      }
      if (res.statusCode !== 200) {
        clearTimeout(timer)
        if (res.statusCode === 403 || res.statusCode === 429) {
          const reset = Number([res.headers['x-ratelimit-reset']].flat()[0] ?? 0)
          apiBlockedUntil = reset > 0 ? reset * 1000 : Date.now() + 3600_000
          return resolve({ info: cached?.info ?? null, limited: true })
        }
        return resolve({ info: null })
      }
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        clearTimeout(timer)
        try {
          const j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            tag_name?: string
            html_url?: string
            body?: string
            assets?: ReleaseAsset[]
          }
          const version = (j.tag_name ?? '').replace(/^v/, '')
          if (!version) return resolve({ info: null })
          const info: UpdateInfo = {
            version,
            url: j.html_url ?? `${REPO_URL}/releases`,
            // 中英两段都留着，回给界面前按界面语言挑一段（notesForLocale）
            notes: (j.body ?? '').slice(0, 8000),
            installer: pickInstaller(j.assets ?? [], installerTarget())
          }
          const etag = res.headers['etag']
          const tag = Array.isArray(etag) ? etag[0] : etag
          if (tag) releaseCache.set(which, { etag: String(tag), info })
          resolve({ info })
        } catch {
          resolve({ info: null })
        }
      })
    })
    req.on('error', () => {
      clearTimeout(timer)
      resolve({ info: null })
    })
    req.end()
  })
}

/** 只看响应头：跳转去了哪、状态码是多少（不收正文，不占接口额度） */
function probe(url: string): Promise<{ status: number; location?: string }> {
  return new Promise((resolve) => {
    const req = net.request({ url, method: 'HEAD', redirect: 'manual' })
    req.setHeader('User-Agent', 'Qonlang')
    const timer = setTimeout(() => {
      req.abort()
      resolve({ status: 0 })
    }, 10000)
    req.on('redirect', (status, _method, redirectUrl) => {
      clearTimeout(timer)
      req.abort()
      resolve({ status, location: redirectUrl })
    })
    req.on('response', (res) => {
      clearTimeout(timer)
      resolve({ status: res.statusCode })
    })
    req.on('error', () => {
      clearTimeout(timer)
      resolve({ status: 0 })
    })
    req.end()
  })
}

/** 取一个小文本文件（latest.yml），跟着跳转走；拿不到给 null */
function fetchText(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const req = net.request({ url, redirect: 'follow' })
    req.setHeader('User-Agent', 'Qonlang')
    const timer = setTimeout(() => {
      req.abort()
      resolve(null)
    }, 10000)
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(timer)
        return resolve(null)
      }
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        clearTimeout(timer)
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
    })
    req.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    req.end()
  })
}

/**
 * 接口问不到时，按 Release 的命名规则找本机的安装包：一个个试（跳转到下载地址就是有），
 * Windows 安装包再从 latest.yml 里拿 sha512 与大小。没有更新说明
 */
async function releaseByConvention(version: string): Promise<UpdateInfo> {
  const base = `${REPO_URL}/releases/download/v${version}/`
  let installer: Installer | null = null
  for (const c of installerCandidates(version, installerTarget())) {
    const r = await probe(base + encodeURIComponent(c.name))
    if (r.location || r.status === 200) {
      installer = { url: base + c.name, name: c.name, size: 0, sha256: null, auto: c.auto }
      break
    }
  }
  if (installer && process.platform === 'win32') {
    const yml = await fetchText(base + 'latest.yml')
    const f = yml ? parseLatestYml(yml).files.find((x) => x.url === installer.name) : undefined
    if (f) {
      installer.sha512 = f.sha512
      installer.size = f.size
    }
  }
  return { version, url: `${REPO_URL}/releases/tag/v${version}`, notes: '', installer }
}

/**
 * 检查更新：先问 github.com/…/releases/latest 跳到哪个版本（不占接口额度）；
 * 比当前新才问一次接口拿校验值与说明，接口被限流或连不上就按命名规则找安装包。
 * 跳转也拿不到时退回问接口；都不行就给出失败原因。
 * 正在用测试版（1.0.0-beta.1 这类）时连测试版一起看：releases/latest 只指向正式版，改问 Release 的 Atom 订阅
 */
async function checkUpdate(): Promise<UpdateCheck> {
  const r = await (isPrerelease(app.getVersion()) ? checkWithPrereleases() : checkStable())
  if (!r.info) return r
  const prefs = await getPrefs()
  return {
    ...r,
    info: { ...r.info, notes: notesForLocale(r.info.notes, prefs.locale).slice(0, 1500) }
  }
}

async function checkStable(): Promise<UpdateCheck> {
  const head = await probe(`${REPO_URL}/releases/latest`)
  let latest = head.location ? versionFromReleaseUrl(head.location) : null
  if (!latest) {
    const api = await fetchRelease()
    if (!api.info)
      return {
        status: 'failed',
        error:
          head.status === 429 || api.limited
            ? 'rateLimited'
            : head.status === 404
              ? 'notFound'
              : 'offline'
      }
    latest = api.info.version
    if (!newerThan(latest, app.getVersion())) return { status: 'latest', latest }
    lastInfo = api.info
    return { status: 'newer', latest, info: api.info }
  }
  return releaseInfo(latest, 'latest')
}

/** 测试版：Atom 订阅里列着最近的 Release（含测试版），挑最新的；订阅拿不到时退回只看正式版 */
async function checkWithPrereleases(): Promise<UpdateCheck> {
  const xml = await fetchText(`${REPO_URL}/releases.atom`)
  const latest = xml ? newestVersion(versionsFromReleaseFeed(xml)) : null
  if (!latest) return checkStable()
  return releaseInfo(latest, `tags/v${latest}`)
}

/** 已经知道最新的版本号：不比当前新就说是最新的；新的话问接口拿校验值与说明，问不到按命名规则找安装包 */
async function releaseInfo(latest: string, which: string): Promise<UpdateCheck> {
  if (!newerThan(latest, app.getVersion())) return { status: 'latest', latest }
  if (lastInfo?.version === latest && lastInfo.installer)
    return { status: 'newer', latest, info: lastInfo }
  const api = await fetchRelease(which)
  let info = api.info?.version === latest ? api.info : null
  // 接口没问到，或者那时 Release 上还没有本机的包（几个平台的包先后传）：按命名规则再找一遍
  if (!info?.installer) {
    const byName = await releaseByConvention(latest)
    if (byName.installer || !info) info = { ...byName, notes: info?.notes ?? '' }
  }
  lastInfo = info
  return { status: 'newer', latest, info }
}

const updateDir = (): string => join(app.getPath('temp'), 'qonlang-update')

/**
 * 这份千语集是不是用安装包装的（旁边有卸载程序）；解压直接运行的不算。
 * 卸载程序的名字跟着可执行文件名走（Uninstall Qonlang.exe），不写死，认「Uninstall 开头的 exe」
 */
function isInstalled(): boolean {
  try {
    return readdirSync(dirname(process.execPath)).some((f) => /^Uninstall .+\.exe$/i.test(f))
  } catch {
    return false
  }
}

/**
 * 用到时才加载 electron-updater。打出来的主进程是 CommonJS，electron-updater 的 autoUpdater 是个 getter，
 * 动态 import 时拿不到这个具名导出，只挂在 default 上（直接解构会是 undefined）。
 */
async function loadAutoUpdater(): Promise<AppUpdater> {
  const mod = await import('electron-updater')
  return (
    mod.autoUpdater ??
    (mod as unknown as { default: { autoUpdater: AppUpdater } }).default.autoUpdater
  )
}

/**
 * 增量更新，只用在装过的 Windows 版上：electron-updater 拿上次安装时 NSIS 自己存下的安装包
 * （%LOCALAPPDATA%\<名字>-updater\installer.exe）跟新旧两版的 .blockmap 比对，只下载变了的块，
 * 拼出新的安装包。拼好的整个文件按 latest.yml 里的 sha512 校验，对不上或者中间出任何错，
 * electron-updater 会自己改成整包下载（整包同样校验）——所以最后拿到的安装包一定跟 Release 上的一模一样，
 * 增量只影响下载了多少。这里只借它下载，安装照旧走 installUpdate。
 * 返回 null：这台机器、这个版本走不了（开发版、免安装版、Release 上没有 latest.yml、版本对不上……），由调用方整包下载。
 */
async function downloadWithUpdater(version: string, signal: AbortSignal): Promise<string | null> {
  if (process.platform !== 'win32' || !app.isPackaged || !isInstalled()) return null
  if (!existsSync(join(process.resourcesPath, 'app-update.yml'))) return null
  const autoUpdater = await loadAutoUpdater()
  const log: string[] = [`${new Date().toISOString()} ${app.getVersion()} → ${version}`]
  const note = (m: unknown): void => void log.push(String(m))
  autoUpdater.logger = { info: note, warn: note, error: note, debug: () => {} }
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.disableWebInstaller = true
  autoUpdater.allowDowngrade = false
  const onProgress = (p: { transferred: number; total: number }): void =>
    mainWindow?.webContents.send('update:progress', { received: p.transferred, total: p.total })
  autoUpdater.on('download-progress', onProgress)
  try {
    signal.throwIfAborted()
    const found = await waitForUpdateCheck(autoUpdater.checkForUpdates(), signal)
    signal.throwIfAborted()
    if (!found?.isUpdateAvailable || found.updateInfo.version !== version) {
      note(`skip: latest.yml says ${found?.updateInfo.version ?? 'nothing'}`)
      return null
    }
    const token = found.cancellationToken
    if (!token) return null
    const abort = (): void => token.cancel()
    signal.addEventListener('abort', abort, { once: true })
    let files: string[]
    try {
      files = await autoUpdater.downloadUpdate(token)
      signal.throwIfAborted()
    } finally {
      signal.removeEventListener('abort', abort)
    }
    const exe = files.find((f) => f.toLowerCase().endsWith('.exe')) ?? null
    note(`done: ${exe}`)
    return exe
  } catch (e) {
    signal.throwIfAborted()
    note(`error: ${e}`)
    return null
  } finally {
    autoUpdater.removeListener('download-progress', onProgress)
    await fs
      .writeFile(join(userData(), 'update.log'), log.join('\n') + '\n', 'utf8')
      .catch(() => {})
  }
}

/** 下好的安装包 → 版本号（macOS 解开之后核对用） */
const downloadedVersions = new Map<string, string>()

/** 整个文件的摘要：sha256 用小写十六进制（跟接口的 digest 一样），sha512 用 base64（跟 latest.yml 一样） */
function hashFile(file: string, algo: 'sha256' | 'sha512', signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash(algo)
    createReadStream(file, { signal })
      .on('data', (c) => hash.update(c))
      .on('end', () => resolve(hash.digest(algo === 'sha256' ? 'hex' : 'base64')))
      .on('error', reject)
  })
}

/**
 * 把安装包下到临时目录；进度推给渲染层。装过的 Windows 版先试增量下载，走不了再整包下。
 * 整包下完按 GitHub 给这个资产算的 sha256 校验（接口没给就只能不校验），对不上算下载失败。
 */
async function downloadUpdate(
  signal: AbortSignal,
  url: string,
  name: string,
  version?: string
): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (version) {
    const viaUpdater = await downloadWithUpdater(version, signal)
    if (viaUpdater) return { ok: true, path: viaUpdater }
  }
  await fs.mkdir(updateDir(), { recursive: true })
  const dest = join(updateDir(), basename(name))
  const part = dest + '.' + randomUUID() + '.part'
  try {
    await downloadTo(
      url,
      part,
      (received, total) => mainWindow?.webContents.send('update:progress', { received, total }),
      signal
    )
    const known = lastInfo?.installer?.name === name ? lastInfo.installer : null
    if (known?.sha256) {
      const got = await hashFile(part, 'sha256', signal)
      if (got !== known.sha256) throw new Error(`sha256 mismatch: ${got}`)
    } else if (known?.sha512) {
      const got = await hashFile(part, 'sha512', signal)
      if (got !== known.sha512) throw new Error(`sha512 mismatch: ${got}`)
    }
    signal.throwIfAborted()
    await fs.rename(part, dest)
    if (version) downloadedVersions.set(dest, version)
    return { ok: true, path: dest }
  } catch (e) {
    await fs.rm(part, { force: true })
    return { ok: false, error: String(e) }
  }
}

/**
 * macOS：这份千语集能不能自己把新版本换进去——打包好的应用、不是从 dmg 或下载目录直接运行的
 * （App Translocation 的随机只读路径）、应用和它所在的目录都可写（普通用户往「应用程序」里装的一般可以）。
 */
function canReplaceMacApp(): boolean {
  if (process.platform !== 'darwin' || !app.isPackaged) return false
  const bundle = macBundlePath(process.execPath)
  if (!bundle || !macBundleMovable(bundle)) return false
  try {
    accessSync(dirname(bundle), fsConstants.W_OK)
    accessSync(bundle, fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * macOS 自动更新：解开下好的 zip（ditto，保留应用包里的链接与权限），核对是完整的应用、版本号对得上，
 * 写好替换脚本交给 bash 在后台跑，然后退出——脚本等这边退出后把新的 .app 换到原来的位置再打开。
 * 没有签名用不了 Squirrel.Mac，只能自己换；中间任何一步出错都抛出来，由调用方退回手动安装。
 */
async function replaceMacApp(zip: string): Promise<void> {
  const bundle = macBundlePath(process.execPath)
  if (!bundle) throw new Error('not running from an app bundle')
  const stage = join(updateDir(), 'stage')
  await fs.rm(stage, { recursive: true, force: true })
  await fs.mkdir(stage, { recursive: true })
  await execFileAsync('/usr/bin/ditto', ['-x', '-k', zip, stage])
  const name = (await fs.readdir(stage)).find((f) => f.endsWith('.app'))
  if (!name) throw new Error('no .app in the update')
  const next = join(stage, name)
  if (!existsSync(join(next, 'Contents', 'MacOS', basename(process.execPath))))
    throw new Error('the update app is incomplete')
  const want = downloadedVersions.get(zip)
  if (want) {
    const plist = await fs.readFile(join(next, 'Contents', 'Info.plist'), 'utf8').catch(() => '')
    const m = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)
    if (m && m[1].trim() !== want) throw new Error(`the update app is ${m[1]}, expected ${want}`)
  }
  const script = join(updateDir(), 'replace-app.sh')
  await fs.writeFile(script, macReplaceScript(), { mode: 0o755 })
  const started = await spawnDetached(
    '/bin/bash',
    [script, String(process.pid), next, bundle, join(userData(), 'update.log')],
    { ...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }
  )
  if (started !== true) throw new Error(started)
  moduleWindowManager.acceptPreparedExit()
  updateExitPending = true
  forceClose = true
  dirty = false
  app.quit()
}

/**
 * 装下好的包再重开。
 * Windows：NSIS 静默模式（/S）沿用上次的安装目录与快捷方式选项，--force-run 装完自动拉起；
 * macOS：下的是 zip 又能替换时自己换掉旧的应用再打开；换不了（下的是 dmg，或者替换出错）就打开安装包让用户拖进去；
 * Linux：打开所在目录。
 * manual：没有自动装，界面上要告诉用户接下来自己怎么做。
 */
/** 起一个脱离本进程的子进程，等它真的起来（或出错）再返回：起来了给 true，否则给错误信息 */
function spawnDetached(
  command: string,
  args: string[],
  env?: NodeJS.ProcessEnv
): Promise<true | string> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', ...(env ? { env } : {}) })
    child.once('error', (e) => resolve(String(e)))
    child.once('spawn', () => {
      child.unref()
      resolve(true)
    })
  })
}

async function installUpdate(
  file: string
): Promise<{ ok: boolean; manual?: boolean; error?: string }> {
  if (process.platform === 'win32') {
    // 装过的（旁边有卸载程序）才静默沿用上次的目录；解压直接运行的弹向导让用户自己选
    const args = isInstalled() ? ['--updated', '/S', '--force-run'] : ['--updated']
    // 安装包不见了或者起不来：报回界面，不退出（不接住 error 会弹主进程崩溃框）
    if (!existsSync(file)) return { ok: false, error: `installer not found: ${file}` }
    const started = await spawnDetached(file, args)
    if (started !== true) return { ok: false, error: started }
    moduleWindowManager.acceptPreparedExit()
    updateExitPending = true
    forceClose = true
    dirty = false
    app.quit()
    return { ok: true }
  }
  if (process.platform === 'darwin') {
    if (file.toLowerCase().endsWith('.zip') && canReplaceMacApp()) {
      try {
        await replaceMacApp(file)
        return { ok: true }
      } catch (e) {
        shell.showItemInFolder(file)
        return { ok: false, manual: true, error: String(e) }
      }
    }
    await shell.openPath(file)
    return { ok: true, manual: true }
  }
  shell.showItemInFolder(file)
  return { ok: true, manual: true }
}

/** 界面语言：原生菜单、对话框没收到界面发来的文字时，按它用中文或英文兜底 */
let uiLocale = 'zh'
/** 界面按当前语言发来的原生文字（菜单、右键菜单、关窗对话框） */
let nativeText: Record<string, string> = {}
const N = (key: string): string => nativeLabel(nativeText, uiLocale, key)
let shortcutSettings: ShortcutOverrides = {}
const shortcutRecording = new Set<number>()

/** 第一次启动（还没存过设置）时的界面语言：跟着系统语言走 */
const firstRunLocale = (): string =>
  pickLocale([...app.getPreferredSystemLanguages(), app.getLocale()])

async function getPrefs(): Promise<Prefs> {
  const saved = await readJson<Partial<Prefs>>(prefsFile(), {})
  const prefs = { ...DEFAULT_PREFS, locale: saved.locale ?? firstRunLocale(), ...saved }
  uiLocale = prefs.locale
  const next = normalizeShortcuts(prefs.shortcuts, process.platform === 'darwin')
  if (JSON.stringify(next) !== JSON.stringify(shortcutSettings)) {
    shortcutSettings = next
    if (app.isReady()) buildMenu()
  }
  return prefs
}
const analysisPreferences = new AnalysisPreferenceStore<Prefs>({
  read: getPrefs,
  write: (next) => writeJson(prefsFile(), next),
  changed: (value) => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.webContents.isDestroyed())
        window.webContents.send('analysisBudget:changed', value)
  }
})

let dirty = false
/** 开着的是不是纯欣赏项目（渲染层告诉的） */
let readOnlyOpen = false
let forceClose = false
/** 更新助手已经接手退出；macOS 的 activate 不应在此时重建窗口。 */
let updateExitPending = false
let mainWindow: BrowserWindow | null = null
let workspaceStore: WorkspaceStore | null = null
const moduleWindowManager = new ModuleWindowManager({
  entry: rendererEntry,
  preload: join(__dirname, '../preload/index.js'),
  windowOptions: () => ({
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    autoHideMenuBar: true,
    title: '千语集',
    backgroundColor: '#fafaf7',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      backgroundThrottling: false
    }
  }),
  install: installProjectWindow,
  beforeDestroy: saveWindowState,
  forcedOwnerClose: () => forceClose || updateExitPending
})
function getFocusedProjectWindow(): BrowserWindow | null {
  return moduleWindowManager.focused() ?? mainWindow
}
let pendingContextTimer: ReturnType<typeof setTimeout> | null = null
let claimedContext: { x: number; y: number; at: number; owner: number } | null = null
let customContext: {
  id: string
  menu: Menu
  window: BrowserWindow
  done: (id: string | null) => void
} | null = null
function contextClaimed(x: number, y: number, owner: number): boolean {
  return (
    !!claimedContext &&
    claimedContext.owner === owner &&
    Date.now() - claimedContext.at < 250 &&
    Math.abs(claimedContext.x - x) < 3 &&
    Math.abs(claimedContext.y - y) < 3
  )
}
let winStateTimer: ReturnType<typeof setTimeout> | null = null

/** 上次关窗时的大小与位置；头一次启动或者文件坏了给 null，按屏幕算默认值 */
function readWindowState(): WindowState | null {
  try {
    const raw = readFileSync(windowFile(), 'utf8')
    const w = JSON.parse(raw) as Partial<WindowState>
    if (typeof w.width === 'number' && typeof w.height === 'number')
      return {
        width: Math.max(MIN_WIDTH, Math.round(w.width)),
        height: Math.max(MIN_HEIGHT, Math.round(w.height)),
        x: typeof w.x === 'number' ? Math.round(w.x) : undefined,
        y: typeof w.y === 'number' ? Math.round(w.y) : undefined,
        maximized: !!w.maximized,
        v: typeof w.v === 'number' ? w.v : 1
      }
  } catch {
    // 头一次启动，或者文件坏了，用默认值
  }
  return null
}

function saveWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const maximized = mainWindow.isMaximized()
  const b = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds()
  try {
    // 同步写：关窗时进程随即退出，异步写来不及落盘
    writeFileSync(
      windowFile(),
      JSON.stringify({ ...b, maximized, v: WINDOW_STATE_VERSION }, null, 2),
      'utf8'
    )
  } catch {
    // 记不住窗口大小不该影响正常使用
  }
}

/** 上次的位置可能落在已经拔掉的显示器上，那就只留大小 */
function onSomeDisplay(x: number, y: number, width: number, height: number): boolean {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea
    return x < a.x + a.width && x + width > a.x && y < a.y + a.height && y + height > a.y
  })
}

function installProjectWindow(window: BrowserWindow): void {
  if (process.platform === 'darwin')
    installMacZoomOut(
      window.webContents,
      () => !shortcutRecording.has(window.webContents.id),
      () => shortcutSettings
    )
  installShortcutRouting(
    window.webContents,
    () => shortcutSettings,
    () => shortcutRecording.has(window.webContents.id),
    is.dev
  )
  // 右键菜单：编辑角色 + 常用命令
  // 纯欣赏项目开着时（正式包）：开发者工具一打开就关掉
  window.webContents.on('devtools-opened', () => {
    if (readOnlyOpen && app.isPackaged) window?.webContents.closeDevTools()
  })
  window.webContents.on('context-menu', (_e, params) => {
    if (contextClaimed(params.x, params.y, window.webContents.id)) return
    if (pendingContextTimer) clearTimeout(pendingContextTimer)
    pendingContextTimer = setTimeout(() => {
      pendingContextTimer = null
      if (contextClaimed(params.x, params.y, window.webContents.id)) return
      void (async () => {
        const prefs = await getPrefs()
        const send = (a: string) => () => window?.webContents.send('menu', a)
        const items: MenuItemConstructorOptions[] = []
        if (params.isEditable) {
          items.push(
            { role: 'undo', label: N('undoTyping'), enabled: params.editFlags.canUndo },
            { role: 'redo', label: N('redoTyping'), enabled: params.editFlags.canRedo },
            { type: 'separator' },
            { role: 'cut', label: N('cut'), enabled: params.editFlags.canCut },
            { role: 'copy', label: N('copy'), enabled: params.editFlags.canCopy },
            { role: 'paste', label: N('paste'), enabled: params.editFlags.canPaste },
            { role: 'selectAll', label: N('selectAll') },
            { type: 'separator' }
          )
        } else if (params.selectionText) {
          items.push({ role: 'copy', label: N('copy') }, { type: 'separator' })
        }
        if (params.linkURL) {
          items.push(
            { label: N('copyLink'), click: () => clipboard.writeText(params.linkURL) },
            { type: 'separator' }
          )
        }
        items.push(
          {
            label: N('undoChange'),
            accelerator: nativeAccelerator('undo', shortcutSettings),
            click: send('undo')
          },
          {
            label: N('redo'),
            accelerator: nativeAccelerator('redo', shortcutSettings),
            click: send('redo')
          },
          {
            label: N('back'),
            accelerator: nativeAccelerator('back', shortcutSettings),
            click: send('back')
          },
          { type: 'separator' },
          {
            label: N('palette'),
            accelerator: nativeAccelerator('palette', shortcutSettings),
            click: send('palette')
          },
          {
            label: N('chars'),
            accelerator: nativeAccelerator('chars', shortcutSettings),
            click: send('chars')
          },
          {
            label: N('save'),
            accelerator: nativeAccelerator('save', shortcutSettings),
            click: send('save')
          },
          {
            label: N('saveAs'),
            accelerator: nativeAccelerator('saveAs', shortcutSettings),
            click: send('saveAs')
          },
          { type: 'separator' },
          { label: N('guide'), click: () => void shell.openExternal(guideUrlFor(prefs.locale)) }
        )
        if (
          window &&
          !window.isDestroyed() &&
          !contextClaimed(params.x, params.y, window.webContents.id)
        )
          Menu.buildFromTemplate(items).popup({ window: window })
      })()
    }, 45)
  })

  secureRendererContents(window.webContents, rendererEntry, (url) => shell.openExternal(url))
}

function createWindow(): void {
  shortcutRecording.clear()
  // macOS 关闭窗口后进程还在；新窗口不能继承上一次「不保存/保存后关闭」的豁免。
  forceClose = false
  dirty = false
  readOnlyOpen = false
  const saved = readWindowState()
  if (
    saved &&
    saved.x !== undefined &&
    saved.y !== undefined &&
    !onSomeDisplay(saved.x, saved.y, saved.width, saved.height)
  ) {
    saved.x = undefined
    saved.y = undefined
  }
  // 按记录所在的屏幕（头一次启动就是主屏）算默认大小、放进工作区（旧版记下的窄窗口先放宽一次）
  const display =
    saved && saved.x !== undefined && saved.y !== undefined
      ? screen.getDisplayMatching({
          x: saved.x,
          y: saved.y,
          width: saved.width,
          height: saved.height
        })
      : screen.getPrimaryDisplay()
  const def = defaultWindowSize(display.size)
  const ws = fitWindowState(saved ?? { ...def, v: WINDOW_STATE_VERSION }, display.workArea, def)
  mainWindow = new BrowserWindow({
    width: ws.width,
    height: ws.height,
    ...(ws.x !== undefined && ws.y !== undefined ? { x: ws.x, y: ws.y } : {}),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    title: '千语集',
    backgroundColor: '#fafaf7',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      // 分批跑的活（整库演化、批量推导、一致性检查、进度条）都靠 setTimeout 让出线程；
      // 窗口被挡住时 Chromium 会把这类定时器压到每分钟一次，活就卡住了，所以关掉节流
      backgroundThrottling: false
    }
  })

  moduleWindowManager.setOwner(mainWindow)
  if (ws.maximized) mainWindow.maximize()
  mainWindow.on('ready-to-show', () => mainWindow?.show())
  const rememberBounds = (): void => {
    if (winStateTimer) clearTimeout(winStateTimer)
    winStateTimer = setTimeout(saveWindowState, 400)
  }
  mainWindow.on('resize', rememberBounds)
  mainWindow.on('move', rememberBounds)
  mainWindow.on('maximize', rememberBounds)
  mainWindow.on('unmaximize', rememberBounds)
  installProjectWindow(mainWindow)
  mainWindow.on('close', () => saveWindowState())

  mainWindow.on('close', (e) => {
    if (e.defaultPrevented || !dirty || forceClose) return
    e.preventDefault()
    void (async () => {
      const r = await dialog.showMessageBox(mainWindow!, {
        type: 'question',
        title: N('closeTitle'),
        message: N('closeBody'),
        buttons: [N('closeSave'), N('closeDiscard'), N('closeCancel')],
        defaultId: 0,
        cancelId: 2,
        noLink: true
      })
      if (r.response === 0) mainWindow?.webContents.send('app:save-and-close')
      else if (r.response === 1) {
        forceClose = true
        mainWindow?.close()
      } else moduleWindowManager.cancelOwnerClose()
    })()
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(rendererEntry)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('ui:contextMenu', (event, value: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (
      !validContextMenu(value) ||
      !window ||
      window.isDestroyed() ||
      (event.sender !== mainWindow?.webContents &&
        !moduleWindowManager.allowed(event.sender, 'ui:contextMenu')) ||
      !trustedIpcSender(event, event.sender, rendererEntry)
    )
      return null
    claimedContext = { x: value.x, y: value.y, at: Date.now(), owner: event.sender.id }
    if (pendingContextTimer) {
      clearTimeout(pendingContextTimer)
      pendingContextTimer = null
    }
    if (customContext) {
      const current = customContext
      customContext = null
      current.menu.closePopup(current.window)
      current.done(null)
    }
    return new Promise<string | null>((resolve) => {
      let settled = false
      const done = (id: string | null): void => {
        if (settled) return
        settled = true
        if (customContext?.menu === menu) customContext = null
        resolve(id)
      }
      const menu = Menu.buildFromTemplate(
        value.items.map((item) =>
          item.type === 'separator'
            ? { type: 'separator' }
            : {
                id: item.id,
                label: item.label,
                type: item.type ?? 'normal',
                checked: item.checked,
                enabled: item.enabled !== false,
                accelerator: item.shortcut,
                click: () => done(item.id)
              }
        )
      )
      customContext = { id: value.id, menu, window, done }
      menu.popup({ window, callback: () => done(null) })
    })
  })
  ipcMain.handle('ui:closeContextMenu', (event, id: unknown) => {
    if (
      typeof id === 'string' &&
      customContext?.id === id &&
      customContext.window.webContents === event.sender &&
      trustedIpcSender(event, event.sender, rendererEntry)
    ) {
      const current = customContext
      customContext = null
      current.menu.closePopup(current.window)
      current.done(null)
    }
  })
  guardIpcHandlers(
    ipcMain,
    () => mainWindow?.webContents ?? null,
    rendererEntry,
    (event, channel) => (moduleWindowManager.allowed(event.sender, channel) ? event.sender : null)
  )
  ipcMain.handle('module:request', (event, value: unknown) =>
    moduleWindowManager.request(event.sender, value)
  )
  const accounts = new AccountClient({
    supportMode: SUPPORT_PAYMENT_MODE,
    version: app.getVersion(),
    userData: userData(),
    packaged: app.isPackaged,
    secureStorage: safeStorage,
    apiBase: process.env.QON_ACCOUNT_API_BASE
  })
  ipcMain.handle('account:request', (event, operation: unknown, input?: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Account request denied')
    return accounts.handle(operation, input)
  })
  ipcMain.handle('support:request', (_event, operation: unknown, input?: unknown) =>
    accounts.support(operation, input)
  )
  ipcMain.handle('app:gpuAdapters', async () => gpuAdapters(await app.getGPUInfo('complete')))
  ipcMain.handle('app:info', ({ sender }) => ({
    analysisHardware: nativeAnalysisHardware(),
    windowId: sender.id,
    moduleWindow: moduleWindowManager.info(sender),
    version: app.getVersion(),
    platform: 'electron',
    userDataPath: userData(),
    initialSection: process.env['QIANYUJI_SECTION'] ?? null,
    secondInstance: !isPrimary,
    home: app.getPath('home'),
    os: `${process.platform} ${process.getSystemVersion()} ${process.arch}`,
    electron: process.versions.electron
  }))
  ipcMain.handle('app:setDirty', (_e, d: boolean) => {
    dirty = d
  })
  ipcMain.handle('app:setNativeText', (_e, locale: string, text: Record<string, string>) => {
    uiLocale = locale
    nativeText = text ?? {}
    buildMenu()
  })
  ipcMain.handle('app:setReadOnly', (_e, on: boolean) => {
    readOnlyOpen = on
    if (on && app.isPackaged) mainWindow?.webContents.closeDevTools()
  })
  ipcMain.handle('app:shortcutCapture', ({ sender }, active: unknown) => {
    if (active === true) shortcutRecording.add(sender.id)
    else shortcutRecording.delete(sender.id)
    resetMenuShortcutState(sender)
  })
  ipcMain.handle('app:setTextEditing', ({ sender }, state: unknown) => {
    if (
      (sender === mainWindow?.webContents ||
        moduleWindowManager.allowed(sender, 'app:setTextEditing')) &&
      setTextEditing(sender, state)
    )
      resetMenuShortcutState(sender)
  })
  ipcMain.handle('app:viewZoom', ({ sender }, action: unknown) => {
    if (action === 'zoomIn' || action === 'zoomOut' || action === 'zoomReset')
      sender.zoomLevel = nextZoomLevel(sender.zoomLevel, action)
  })
  ipcMain.handle('project:active', async (_e, path: unknown) => {
    if (path === null) {
      await projectActivity.setActive(null)
      return
    }
    if (typeof path === 'string' && isAbsolute(path) && fileStamps.has(path))
      await projectActivity.setActive(path)
  })
  ipcMain.handle('app:closeNow', () => {
    forceClose = true
    dirty = false
    mainWindow?.close()
  })

  ipcMain.handle('project:open', async () => {
    const r = await dialog.showOpenDialog(getFocusedProjectWindow()!, {
      properties: ['openFile'],
      filters: [
        { name: 'Qonlang project', extensions: ['json', 'csv'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (r.canceled || !r.filePaths[0]) return null
    const path = r.filePaths[0]
    const content = await fs.readFile(path, 'utf8')
    await rememberStamp(path, content)
    return { path, content }
  })

  ipcMain.handle('project:read', async (_e, path: string) => {
    try {
      const content = await fs.readFile(path, 'utf8')
      await rememberStamp(path, content)
      return { content }
    } catch {
      return null
    }
  })

  ipcMain.handle('prefs:chooseProjectDirectory', async () => {
    const prefs = await getPrefs()
    const result = await dialog.showOpenDialog(getFocusedProjectWindow()!, {
      defaultPath:
        typeof prefs.defaultProjectDirectory === 'string' &&
        isAbsolute(prefs.defaultProjectDirectory)
          ? prefs.defaultProjectDirectory
          : app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('project:saveAs', async (_e, suggestedName: string, sourcePath?: string) => {
    const prefs = await getPrefs()
    const source = typeof sourcePath === 'string' && fileStamps.has(sourcePath) ? sourcePath : null
    const r = await dialog.showSaveDialog(getFocusedProjectWindow()!, {
      defaultPath: await projectSaveDialogPath(
        suggestedName,
        source,
        prefs.defaultProjectDirectory,
        app.getPath('documents')
      ),
      filters: [{ name: 'Qonlang project', extensions: ['json'] }]
    })
    return r.canceled || !r.filePath ? null : r.filePath
  })

  /** 写项目文件。force 不给时先看文件在别处改过没有，改过就不写、回 conflict，让界面问用户 */
  ipcMain.handle('project:write', async (_e, path: string, content: string, force?: boolean) => {
    const prefs = await getPrefs()
    const result = await writeProjectFile(path, content, {
      expectedHash: fileStamps.get(path),
      force,
      backupDirectory: backupsDir(),
      backupCount: prefs.backupCount
    })
    if ('conflict' in result) return result
    await rememberStamp(path, content)
    return { ok: true }
  })

  ipcMain.handle('project:exportFolder', async (_e, files: Record<string, string>) => {
    const r = await dialog.showOpenDialog(getFocusedProjectWindow()!, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: app.getPath('documents')
    })
    if (r.canceled || !r.filePaths[0]) return false
    const root = r.filePaths[0]
    for (const [rel, content] of Object.entries(files)) {
      const target = join(root, ...rel.split('/'))
      await fs.mkdir(dirname(target), { recursive: true })
      await fs.writeFile(target, content, 'utf8')
    }
    return true
  })

  ipcMain.handle('file:readText', async (_e, opts: { multiple: boolean; extensions: string[] }) => {
    const r = await dialog.showOpenDialog(getFocusedProjectWindow()!, {
      properties: opts.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [
        { name: 'Text', extensions: opts.extensions.length ? opts.extensions : ['*'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (r.canceled) return []
    const out: { name: string; content: string }[] = []
    for (const p of r.filePaths)
      out.push({ name: basename(p), content: decodeTextFile(await fs.readFile(p)) })
    return out
  })

  ipcMain.handle(
    'file:readBinary',
    async (_e, opts: { multiple: boolean; extensions: string[] }) => {
      const r = await dialog.showOpenDialog(getFocusedProjectWindow()!, {
        properties: opts.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
        filters: [
          { name: 'Files', extensions: opts.extensions.length ? opts.extensions : ['*'] },
          { name: 'All files', extensions: ['*'] }
        ]
      })
      if (r.canceled) return []
      const out: { name: string; base64: string }[] = []
      for (const p of r.filePaths)
        out.push({ name: basename(p), base64: (await fs.readFile(p)).toString('base64') })
      return out
    }
  )

  ipcMain.handle('export:pdf', async (_e, html: string, suggestedName: string) => {
    const r = await dialog.showSaveDialog(getFocusedProjectWindow()!, {
      defaultPath: join(app.getPath('documents'), suggestedName),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (r.canceled || !r.filePath) return false
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    try {
      await win.loadURL(
        'data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64')
      )
      await new Promise((res) => setTimeout(res, 400))
      const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
      await fs.writeFile(r.filePath, pdf)
      return true
    } finally {
      win.destroy()
    }
  })

  ipcMain.handle('file:saveText', async (_e, suggestedName: string, content: string) => {
    const r = await dialog.showSaveDialog(getFocusedProjectWindow()!, {
      defaultPath: join(app.getPath('documents'), suggestedName)
    })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, content, 'utf8')
    return true
  })
  ipcMain.handle('file:saveBinary', async (_e, suggestedName: string, data: Uint8Array) => {
    const r = await dialog.showSaveDialog(getFocusedProjectWindow()!, {
      defaultPath: join(app.getPath('documents'), suggestedName)
    })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, Buffer.from(data))
    return true
  })

  ipcMain.handle('recent:get', async () => {
    const list = await readJson<RecentEntry[]>(recentFile(), [])
    const alive: RecentEntry[] = []
    for (const r of list) {
      if (!r.path) continue
      try {
        await fs.access(r.path)
        alive.push(r)
      } catch {
        /* 文件已不存在，丢弃 */
      }
    }
    return alive
  })
  ipcMain.handle('recent:add', async (_e, entry: RecentEntry) => {
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      !isAbsolute(entry.path) ||
      typeof entry.name !== 'string' ||
      typeof entry.openedAt !== 'string'
    )
      return
    await mutateRecent((list) => [entry, ...list.filter((r) => r.path !== entry.path)])
  })
  ipcMain.handle('recent:clear', async () => mutateRecent(() => []))
  const recentProjects = new RecentProjectManager({
    getRecent: () => readJson<RecentEntry[]>(recentFile(), []),
    mutateRecent,
    activity: projectActivity,
    chooseDirectory: async () => {
      const result = await dialog.showOpenDialog(getFocusedProjectWindow()!, {
        properties: ['openDirectory', 'createDirectory']
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    reveal: (path) => shell.showItemInFolder(path),
    trash: (path) => shell.trashItem(path)
  })
  ipcMain.handle('recent:manage', (_e, request: unknown) => recentProjects.handle(request))

  ipcMain.handle('fonts:list', async () => {
    await fs.mkdir(fontsDir(), { recursive: true })
    const names = await fs.readdir(fontsDir())
    const out: { file: string; size: number }[] = []
    for (const n of names) {
      if (!/\.(ttf|otf|woff2?|ttc)$/i.test(n)) continue
      const st = await fs.stat(join(fontsDir(), n))
      out.push({ file: n, size: st.size })
    }
    return out
  })
  ipcMain.handle('fonts:read', async (_e, file: string) => {
    try {
      return (await fs.readFile(join(fontsDir(), basename(file)))).toString('base64')
    } catch {
      return null
    }
  })
  ipcMain.handle('fonts:save', async (_e, file: string, base64: string) => {
    await fs.mkdir(fontsDir(), { recursive: true })
    await fs.writeFile(join(fontsDir(), basename(file)), Buffer.from(base64, 'base64'))
    return true
  })
  ipcMain.handle('fonts:delete', async (_e, file: string) => {
    await fs.rm(join(fontsDir(), basename(file)), { force: true })
  })
  // 随软件带的字体：不用联网，拷进用户字体目录即可
  const BUILTIN_FONTS: Record<string, string> = { 'Gilatod_unicode.otf': gilatodFont }
  ipcMain.handle('fonts:installBuiltin', async (_e, file: string) => {
    const src = BUILTIN_FONTS[basename(file)]
    if (!src) return false
    await fs.mkdir(fontsDir(), { recursive: true })
    await fs.copyFile(src, join(fontsDir(), basename(file)))
    return true
  })
  const fontDownloadKey = (file: string): string =>
    'font:' + (process.platform === 'win32' ? basename(file).toLowerCase() : basename(file))
  ipcMain.handle('fonts:cancelDownload', (event, file: string) =>
    cancelDownload(fontDownloadKey(file), event.sender.id)
  )
  ipcMain.handle('fonts:download', (event, url: string, file: string) =>
    runDownload(fontDownloadKey(file), event.sender, async (signal) => {
      await fs.mkdir(fontsDir(), { recursive: true })
      const dest = join(fontsDir(), basename(file)),
        part = dest + '.' + randomUUID() + '.part'
      try {
        await downloadTo(
          url,
          part,
          (received, total) => {
            if (!event.sender.isDestroyed())
              event.sender.send('fonts:progress', { file, received, total })
          },
          signal
        )
        signal.throwIfAborted()
        await fs.rename(part, dest)
        return { ok: true }
      } finally {
        await fs.rm(part, { force: true })
      }
    })
  )

  // ── MCP ──
  ipcMain.handle('mcp:start', async (_e, port: number, token: string) => {
    try {
      return { ok: true, ...(await startMcp(port, token)) }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
  ipcMain.handle('mcp:stop', async () => {
    await stopMcp()
    return true
  })
  ipcMain.handle('mcp:status', () =>
    mcp
      ? { running: true, url: mcp.url, port: mcp.port, generation: mcpGeneration }
      : { running: false }
  )
  /** 渲染层做完一次工具调用后回话 */
  ipcMain.handle('mcp:reply', (_e, id: number, result: unknown, error?: string) => {
    if (_e.sender !== mainWindow?.webContents) return false
    const p = mcpPending.get(id)
    if (!p) return false
    mcpPending.delete(id)
    if (error) p.reject(new Error(error))
    else p.resolve(result)
    return true
  })

  // ── 插件 ──
  ipcMain.handle('plugins:list', async () => {
    const dir = pluginsDir()
    await fs.mkdir(dir, { recursive: true }).catch(() => {})
    const out: { dir: string; manifest: unknown; error?: string }[] = []
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      const full = join(dir, name)
      try {
        if (!(await fs.stat(full)).isDirectory()) continue
        const raw = await fs.readFile(join(full, 'plugin.json'), 'utf8')
        out.push({ dir: name, manifest: JSON.parse(raw) })
      } catch (e) {
        out.push({ dir: name, manifest: null, error: (e as Error).message })
      }
    }
    return out
  })
  ipcMain.handle('plugins:openFolder', async () => {
    const dir = pluginsDir()
    await fs.mkdir(dir, { recursive: true }).catch(() => {})
    await shell.openPath(dir)
    return dir
  })
  ipcMain.handle('plugins:dir', () => pluginsDir())

  const external = new ExternalAnalysisClient(userData(), safeStorage)
  ipcMain.handle('external:settings', () => external.read())
  ipcMain.handle('external:save', (_event, settings: ExternalUpdate) => external.save(settings))
  ipcMain.handle('external:analyze', (event, id: string, input: ExternalInput) =>
    external.run(event.sender.id + ':' + id, input)
  )
  ipcMain.handle('external:cancel', (event, id: string) =>
    external.cancel(event.sender.id + ':' + id)
  )
  ipcMain.handle('prefs:get', () => getPrefs())
  ipcMain.handle('prefs:analysisBudget', (_event, update: unknown) =>
    analysisPreferences.update(update)
  )
  ipcMain.handle('workspace:request', (_event, value: unknown) => {
    if (!value || typeof value !== 'object') return null
    const request = value as WorkspaceRequest
    if (!['load', 'save'].includes(request.operation) || !validWorkspaceIdentity(request.identity))
      return null
    workspaceStore ??= new WorkspaceStore(join(userData(), 'workspaces'))
    return workspaceStore.request(request)
  })
  ipcMain.handle('prefs:set', async (_e, p: Prefs) => {
    if (!p || typeof p !== 'object') throw new Error('INVALID_PREFERENCES')
    const settings = normalizeShortcuts(p.shortcuts, process.platform === 'darwin')
    await analysisPreferences.writePrefs({ ...p, shortcuts: settings })
    shortcutSettings = settings
    buildMenu()
  })

  ipcMain.handle('snapshot:load', async () => {
    try {
      return await loadSnapshot()
    } catch {
      return null
    }
  })
  ipcMain.handle('snapshot:save', async (_e, content: string | null) => {
    if (content == null) await fs.unlink(snapshotFile()).catch(() => {})
    else await atomicWrite(snapshotFile(), content)
  })

  ipcMain.handle('study:load', async (_e, projectId: string) => {
    try {
      return await fs.readFile(studyFile(projectId), 'utf8')
    } catch {
      return null
    }
  })
  ipcMain.handle('study:save', async (_e, projectId: string, content: string) => {
    await fs.mkdir(studyDir(), { recursive: true })
    await atomicWrite(studyFile(projectId), content)
  })

  ipcMain.handle('shell:showInFolder', (_e, path: string) => shell.showItemInFolder(path))
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    const safe = safeExternalUrl(url)
    if (!safe) throw new Error('INVALID_EXTERNAL_URL')
    return shell.openExternal(safe)
  })
  ipcMain.handle('app:checkUpdate', () => checkUpdate())
  ipcMain.handle('app:cancelDownloadUpdate', (event) => cancelDownload('update', event.sender.id))
  ipcMain.handle('app:downloadUpdate', (event, url: string, name: string, version?: string) =>
    runDownload('update', event.sender, (signal) => downloadUpdate(signal, url, name, version))
  )
  ipcMain.handle('app:installUpdate', async (_e, file: string) => {
    const exits =
      process.platform === 'win32' ||
      (process.platform === 'darwin' && file.toLowerCase().endsWith('.zip') && canReplaceMacApp())
    if (exits && !(await moduleWindowManager.prepareExit()))
      return { ok: false, error: 'cancelled' }
    try {
      return await installUpdate(file)
    } finally {
      if (exits && !updateExitPending) await moduleWindowManager.resumeAfterExit()
    }
  })
}

/** 应用菜单：macOS 靠它提供 Cmd+C/V/Z、隐藏、退出；Windows / Linux 上被 autoHideMenuBar 隐藏，按 Alt 可见 */
function buildMenu(): void {
  const isMac = process.platform === 'darwin'
  const tpl: MenuItemConstructorOptions[] = []
  const command = (id: ShortcutAction, fallback: string): MenuItemConstructorOptions => ({
    id: 'shortcut:' + id,
    label: nativeText['shortcut:' + id] ?? fallback,
    accelerator: applicationMenuAccelerator(id, shortcutSettings),
    registerAccelerator: false,
    click: () => getFocusedProjectWindow()?.webContents.send('menu', id)
  })
  if (isMac) {
    tpl.push({
      label: app.name,
      submenu: [
        { role: 'about', label: N('menuAbout') },
        { type: 'separator' },
        { role: 'services', label: N('services') },
        { type: 'separator' },
        { role: 'hide', label: N('hide') },
        { role: 'hideOthers', label: N('hideOthers') },
        { role: 'unhide', label: N('unhide') },
        { type: 'separator' },
        { role: 'quit', label: N('quit') }
      ]
    })
  }
  tpl.push(
    {
      label: N('menuFile'),
      submenu: [
        {
          id: 'shortcut:save',
          label: N('save'),
          accelerator: applicationMenuAccelerator('save', shortcutSettings),
          registerAccelerator: false,
          click: () => getFocusedProjectWindow()?.webContents.send('menu', 'save')
        },
        {
          id: 'shortcut:saveAs',
          label: N('saveAs'),
          accelerator: applicationMenuAccelerator('saveAs', shortcutSettings),
          registerAccelerator: false,
          click: () => getFocusedProjectWindow()?.webContents.send('menu', 'saveAs')
        },
        {
          id: 'shortcut:open',
          label: N('open'),
          accelerator: applicationMenuAccelerator('open', shortcutSettings),
          registerAccelerator: false,
          click: () => getFocusedProjectWindow()?.webContents.send('menu', 'open')
        },
        command('renameProject', 'Rename project'),
        command('copyProjectPath', 'Copy project path'),
        command('closeProject', 'Close project'),
        { type: 'separator' },
        isMac
          ? { label: N('closeWindow'), click: () => getFocusedProjectWindow()?.close() }
          : { role: 'quit', label: N('quit') }
      ]
    },
    {
      label: N('menuEdit'),
      submenu: [
        { role: 'undo', label: N('menuUndo') },
        { role: 'redo', label: N('menuRedo') },
        ...(isMac
          ? [
              {
                id: 'native-redo-alternate',
                role: 'redo' as const,
                label: N('menuRedo'),
                accelerator: 'Command+Y',
                visible: false,
                acceleratorWorksWhenHidden: true
              }
            ]
          : []),
        { type: 'separator' },
        { role: 'cut', label: N('cut') },
        { role: 'copy', label: N('copy') },
        { role: 'paste', label: N('paste') },
        { role: 'delete', label: N('menuDelete') },
        { role: 'selectAll', label: N('selectAll') },
        { type: 'separator' },
        command('undo', N('undoChange')),
        command('redo', N('redo'))
      ]
    },
    {
      label: N('menuView'),
      submenu: [
        command('zoomReset', N('resetZoom')),
        command('zoomIn', N('zoomIn')),
        command('zoomOut', N('zoomOut')),
        { type: 'separator' },
        { role: 'togglefullscreen', label: N('fullscreen') },
        { type: 'separator' },
        { role: 'toggleDevTools', label: N('devTools') },
        { type: 'separator' },
        command('settings', 'Settings'),
        command('inspector', 'Inspector'),
        command('refresh', 'Refresh page'),
        command('focusSearch', 'Search'),
        command('palette', N('palette')),
        command('chars', N('chars')),
        command('saveLayout', 'Save layout'),
        command('graphLocal', 'Word relation graph'),
        command('graphFull', 'Fullscreen relation graph')
      ]
    },
    {
      label: N('menuWindow'),
      submenu: isMac
        ? [
            { role: 'minimize', label: N('minimize') },
            { role: 'zoom', label: N('zoomWindow') },
            { type: 'separator' },
            { role: 'front', label: N('front') }
          ]
        : [{ role: 'minimize', label: N('minimize') }]
    },
    {
      label: N('menuHelp'),
      submenu: [
        {
          label: N('guide'),
          accelerator: applicationMenuAccelerator('guide', shortcutSettings),
          registerAccelerator: false,
          click: () => void getPrefs().then((p) => shell.openExternal(guideUrlFor(p.locale)))
        },
        // 交给界面去开：正文里带上诊断信息（跟设置「关于」里的按钮一样）
        {
          label: N('reportIssue'),
          click: () => getFocusedProjectWindow()?.webContents.send('menu', 'reportIssue')
        },
        {
          label: 'GitHub',
          click: () => void shell.openExternal('https://github.com/Kinnuch/Qonlang')
        }
      ]
    }
  )
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl))
  moduleWindowManager.removePeerMenus()
}

// 插件用自己的协议加载（CSP 里放行了 qnlplugin:）；要在 ready 之前登记
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'qnlplugin',
    // corsEnabled：渲染层是 file:// origin，取插件模块算跨源，不开这个 fetch / import 会被挡
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  }
])

app.whenReady().then(() => {
  electronApp.setAppUserModelId(APP_ID)
  // qnlplugin://<插件目录>/<文件>：只在插件目录里取文件，路径里不许有 ..
  protocol.handle('qnlplugin', async (request) => {
    try {
      const url = new URL(request.url)
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      if (!url.hostname || rel.includes('..')) return new Response('bad path', { status: 400 })
      const file = join(pluginsDir(), url.hostname, rel || 'index.js')
      const body = await fs.readFile(file)
      const type = file.endsWith('.css')
        ? 'text/css'
        : file.endsWith('.json')
          ? 'application/json'
          : 'text/javascript'
      return new Response(new Uint8Array(body), {
        headers: { 'content-type': type, 'access-control-allow-origin': '*' }
      })
    } catch (e) {
      return new Response(String((e as Error).message), { status: 404 })
    }
  })
  buildMenu()
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (!updateExitPending && BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
app.on('before-quit', (event) => {
  if (!updateExitPending && moduleWindowManager.interceptQuit) {
    event.preventDefault()
    void moduleWindowManager.beforeQuit()
  }
})
