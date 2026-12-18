import type { AccountOperation, AccountInput, AccountResult } from '../../../../shared/account'
import type { SupportOperation, SupportInput, SupportResult } from '../../../../shared/support'
import type {
  AnalysisHardware,
  AnalysisPreferences,
  AnalysisBudgetUpdate
} from '../../../../shared/analysis-budget'
import type { WorkspaceRequest, WorkspaceState } from '../../../../shared/workspace'
import type {
  ModuleInvoke,
  ModuleMessage,
  ModuleWindowInfo
} from '../../../../shared/module-windows'
export type {
  SupportOperation,
  SupportInput,
  SupportResult,
  SupportOrder,
  SupportCapability
} from '../../../../shared/support'
/** 原生编辑键的焦点上下文；不包含选区或输入内容。 */
export interface TextEditingState {
  editable: boolean
  selectedText: boolean
}
export type {
  AccountOperation,
  AccountInput,
  AccountResult,
  AccountState
} from '../../../../shared/account'
import type { Skin, UserSkinPreset } from '$lib/skin/presets'
import type { CustomLocale } from '$lib/i18n/index.svelte'
import type { GraphSettings } from '$lib/ui/graphSettings'
import type { RecordViewMode, RecordViewPage } from '$lib/ui/recordViews'
import type { ContextMenuRequest } from '../../../../shared/context-menu'
import type { RecentProjectRequest, RecentProjectResult } from '../../../../shared/recent-projects'
import type { ShortcutAction, ShortcutOverrides } from '../../../../shared/shortcuts'
export type {
  RecentProjectInfo,
  RecentProjectRequest,
  RecentProjectResult,
  RecentProjectAction,
  RecentProjectError
} from '../../../../shared/recent-projects'
export type { ContextMenuItem, ContextMenuRequest } from '../../../../shared/context-menu'

export type MenuAction = ShortcutAction | 'reportIssue'
/**
 * 平台适配层：渲染层只认这个接口，不直接碰 Node 或浏览器专有 API。
 * Electron 实现走 IPC；网页实现走 File System Access API + IndexedDB。
 */

export interface SaveTarget {
  /** 桌面版：绝对路径；网页版：null */
  path: string | null
  /** 网页版：文件句柄在 IndexedDB 里的键 */
  handleKey: string | null
  /** 显示用文件名 */
  name: string
}

export interface RecentEntry {
  name: string
  path: string | null
  handleKey: string | null
  openedAt: string
}

export interface OpenResult {
  target: SaveTarget
  content: string
}

export interface Prefs {
  analysisBudget?: AnalysisPreferences
  locale: string
  theme: 'system' | 'light' | 'dark'
  /** 仅文档页新建页面的默认格式，不转换已有文档或导入内容。 */
  defaultDocFormat?: 'markdown' | 'html' | 'latex'
  autosaveSeconds: number
  backupCount: number
  defaultProjectDirectory?: string
  defaultFolderView?: 'icons' | 'details'
  defaultFolderMetadata?: ('tags' | 'createdAt' | 'size' | 'type')[]
  /** 上次打开的项目，启动时自动恢复 */
  reopenLast: boolean
  /** 右侧检视器宽度（px）：拖过分隔条之后才用它 */
  inspectorWidth: number
  /**
   * 检视器宽度跟着窗口走（默认）：主区留够 960px（语言、设置这类页面的内容宽），其余给检视器，在 360～900 之间。
   * 拖了分隔条就改成用 inspectorWidth；双击分隔条回到跟着窗口走
   */
  inspectorAuto?: boolean
  /** 检视器宽度设置的版本：旧版本记下的固定宽度（默认 360）升级时改回跟着窗口走一次 */
  inspectorWidthV?: number
  /** 检查更新间隔设置的版本：旧版本默认的 5 分钟升级时改成 20 分钟一次 */
  updateCheckV?: number
  /** 字符面板：最近插入的符号 */
  recentSymbols: string[]
  /** 字符面板：用户收藏的符号或组合 */
  savedSymbols: string[]
  /** CSV 导入向导保存的列映射预设 */
  csvPresets: CsvPreset[]
  /** 已关闭的联动提示 */
  dismissedHints: string[]
  /** 皮肤（颜色与字体） */
  skin: Skin
  /** 用户保存的皮肤预设 */
  skinPresets: UserSkinPreset[]
  /** 词库列宽：列 key → 像素 */
  lexiconColWidths: Record<string, number>
  /** 高亮重复词条（关掉后只留黄色叹号） */
  documentSelectionLookup: boolean
  highlightDuplicates: boolean
  /** 板块与检视器标题旁的「?」小标记 */
  showHelpDots: boolean
  /** 词条下方默认显示的例句条数 */
  examplesPerEntry: number
  /** 词条下方的例句也显示文字行与出处（像语料页那样） */
  examplesShowScript: boolean
  /** 语料例句与词条附例的文字大小（百分比，100 为原来的字号） */
  corpusTextScale: number
  /** 语料与短语分别记住本机浏览方式；旧配置沿用列表。 */
  recordViews?: Partial<Record<RecordViewPage, RecordViewMode>>
  /** 本机应用快捷键；缺少动作沿用默认，空数组表示明确清除。 */
  shortcuts?: ShortcutOverrides
  /** 各类可拖动面板的尺寸记忆：键 → 像素 */
  panelSizes: Record<string, number>
  /** 自动检查新版本（启动后一次，之后按 updateCheckMinutes 的间隔一直查，默认 20 分钟） */
  checkUpdates: boolean
  /** 检查新版本的间隔（分钟） */
  updateCheckMinutes: number
  /** 用户选择跳过的版本号 */
  skippedVersion: string
  /** 词条卡里给构形推导出来的形式标一个齿轮 */
  showDerivedMark: boolean
  /** 词条卡里显示历史形式那一块 */
  showHistory: boolean
  /** MCP：开着没有、端口、令牌、写操作要不要确认 */
  mcpEnabled?: boolean
  mcpPort?: number
  mcpToken?: string
  mcpConfirmWrites?: boolean
  /** 关掉的插件 id（其余的启动时自动载入） */
  disabledPlugins?: string[]
  /** 打开了哪几个自带插件（默认一个都不开，见 lib/plugins/builtin.ts） */
  builtinPlugins?: string[]
  /** 自己翻出来的界面语言（「界面翻译」自带插件做的，只存在这台机器上） */
  uiLocales?: CustomLocale[]
  /** 点「使用指南」时每次都先看图文引导（关着时每个模块只自动讲一次） */
  guideTourAlways: boolean
  /** 已经讲过图文引导的模块 */
  seenTours: string[]
  /** 词条卡里语域标签：short 方框里一个字（英文缩写），full 整个名字 */
  registerDisplay: 'short' | 'full'
  /** 词条卡各块的顺序（键见 LexemeCard 的 CARD_BLOCKS）；空表示用默认顺序 */
  cardOrder: string[]
  /** 文档工具栏的本机顺序与可见性。 */
  documentToolbar?: import('../core/documentToolbar').DocumentToolbarPrefs
  /** 词条卡里每一块的字号（块键 → px）；没设过的块用默认字号 */
  cardBlockSize: Record<string, number>
  /** 词条卡里主动隐藏的块；没有此项时默认全显，不影响录入或导出数据。 */
  cardHidden?: string[]
  /** 图谱设置与面板收放按项目保存在本机，避免项目内ID相互混用。 */
  lexemeGraphSettingsByProject?: Record<string, GraphSettings>
  lexemeGraphPanelCollapsedByProject?: Record<string, boolean>
  /** 发音两边的符号：音位标注斜线 /…/、音值标注方括号 […]、什么都不加 */
  pronBrackets: 'slash' | 'bracket' | 'none'
  /** 收起来的板块（SectionHead 的 id） */
  collapsedSections: string[]
  /** 词库里屈折形怎么排：列表、表格（维度排成行列）、树形图；显示模式与录入模式共用 */
  formsLayout?: FormsLayout
  /**
   * 开始页每日一句遇到一行放不下的句子：skip 只从放得下的里挑（默认）；
   * cut 照样挑，放不下的在词与词之间截断（按项目的分词方式）；wrap 放不下就换行，卡片跟着长高
   */
  galleryLong?: 'skip' | 'cut' | 'wrap'
}

/** 屈折形的三种看法 */
export type FormsLayout = 'list' | 'table' | 'tree'

export interface CsvPreset {
  automaticIpa?: boolean
  overwriteExisting?: boolean
  name: string
  target: 'lexemes' | 'morphemes'
  /** 表头名（或无表头时的列序号字符串）→ 字段 JSON */
  columns: Record<string, unknown>
  tagSeparator: string
  splitProtoArrow: boolean
  splitSenses?: boolean
  /** 义项前缀映射（每行 编码=标签） */
  sensePrefixMap?: string
  /** 方括号标记 → 处理方式（{ action, value }），读入时清洗 */
  senseMarkers?: Record<string, unknown>
  /** 词类标记 → 处理方式（{ action, value }），读入时清洗 */
  posMarkers?: Record<string, unknown>
  /** 释义开头的数字编码 → 处理方式（{ action, value }），读入时清洗 */
  senseCodes?: Record<string, unknown>
  /** 小括号算不算标记（没有这一项的老预设按算） */
  parenMarkers?: boolean
}

export const DEFAULT_PREFS: Prefs = {
  locale: 'zh',
  theme: 'system',
  defaultDocFormat: 'markdown',
  autosaveSeconds: 30,
  backupCount: 20,
  reopenLast: true,
  inspectorWidth: 360,
  inspectorAuto: true,
  inspectorWidthV: 2,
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
  examplesShowScript: false,
  corpusTextScale: 100,
  panelSizes: {},
  showDerivedMark: true,
  showHistory: true,
  checkUpdates: true,
  updateCheckMinutes: 20,
  updateCheckV: 2,
  skippedVersion: '',
  guideTourAlways: false,
  seenTours: [],
  registerDisplay: 'short',
  cardOrder: [],
  cardBlockSize: {},
  cardHidden: [],
  pronBrackets: 'slash',
  collapsedSections: [],
  formsLayout: 'list'
}

export interface UpdateInfo {
  version: string
  url: string
  notes: string
  /** 本机能直接装的安装包；为空只能去下载页。auto：下好能自动装好并重开（false 是打开安装包让用户自己装） */
  installer: { url: string; name: string; size: number; auto?: boolean } | null
}

/** 检查更新的结果：failed 时 error 写明原因（连不上 / GitHub 查询次数用完 / 没找到发布） */
export interface UpdateCheck {
  status: 'newer' | 'latest' | 'failed'
  latest?: string
  info?: UpdateInfo
  error?: 'offline' | 'rateLimited' | 'notFound'
}

export interface AppInfo {
  analysisHardware?: AnalysisHardware
  windowId?: number
  moduleWindow?: ModuleWindowInfo | null
  version: string
  platform: 'electron' | 'web'
  userDataPath: string | null
  /** 开发用：启动后直接进入的页面（环境变量 QIANYUJI_SECTION） */
  initialSection?: string | null
  /** 桌面版：已经有一个千语集开着，这个是后开的（开头提醒一句） */
  secondInstance?: boolean
  /** 诊断信息用：系统与版本（桌面版：win32 10.0.26200 x64） */
  os?: string
  /** 诊断信息用：Electron 版本 */
  electron?: string
  /** 诊断信息用：用户主目录（数据目录里这一段换成 ~） */
  home?: string
}

export interface PlatformAPI {
  externalAnalysis?: import('../../../../shared/external-analysis').ExternalAPI
  showContextMenu(request: ContextMenuRequest): Promise<string | null>
  closeContextMenu(id: string): Promise<void>
  support(operation: SupportOperation, input?: SupportInput): Promise<SupportResult>
  account(operation: AccountOperation, input?: AccountInput): Promise<AccountResult>
  readonly kind: 'electron' | 'web'
  info(): Promise<AppInfo>

  /** 弹出打开对话框；用户取消返回 null */
  openProject(): Promise<OpenResult | null>
  /** 打开最近项目；文件不存在或权限被拒返回 null */
  openRecent(entry: RecentEntry): Promise<OpenResult | null>
  /**
   * target 为 null 时弹出另存为对话框；用户取消返回 null。
   * 文件在打开、上次保存之后被别处改过时不写，返回 'conflict'（force 为 true 时照写不误）
   */
  saveProject(
    target: SaveTarget | null,
    content: string,
    suggestedName: string,
    force?: boolean,
    sourceTarget?: SaveTarget | null
  ): Promise<SaveTarget | 'conflict' | null>
  chooseProjectDirectory?(): Promise<string | null>
  /** 导出为文件夹格式；用户取消返回 false */
  exportFolder(files: Record<string, string>, suggestedName: string): Promise<boolean>
  /** 让用户选若干文本文件并读出内容（导入用） */
  readTextFiles(opts: {
    multiple: boolean
    extensions: string[]
  }): Promise<{ name: string; content: string }[]>
  /** 让用户选二进制文件（字体等），内容以 base64 返回 */
  readBinaryFiles(opts: {
    multiple: boolean
    extensions: string[]
  }): Promise<{ name: string; base64: string }[]>
  /** 用户字体库（应用数据目录 fonts/） */
  listFonts(): Promise<{ file: string; size: number }[]>
  /** 开着的 MCP 服务：开 / 关 / 查状态 / 回话 / 收请求 */
  mcpStart(
    port: number,
    token: string
  ): Promise<{ ok: boolean; url?: string; port?: number; error?: string }>
  mcpStop(): Promise<void>
  mcpStatus(): Promise<{ running: boolean; url?: string; port?: number; generation?: number }>
  mcpReply(id: number, result: unknown, error?: string): Promise<void>
  onMcpRequest(cb: (req: unknown) => void): void
  /** 装了哪些插件（读 userData/plugins 下每个目录的 plugin.json） */
  listPlugins(): Promise<{ dir: string; manifest: unknown; error?: string }[]>
  /** 插件目录的路径 */
  pluginsDir(): Promise<string>
  /** 在文件管理器里打开插件目录 */
  openPluginsFolder(): Promise<string>
  readFont(file: string): Promise<string | null>
  saveFont(file: string, base64: string): Promise<boolean>
  deleteFont(file: string): Promise<void>
  downloadFont(
    url: string,
    file: string
  ): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>
  cancelFontDownload(file: string): Promise<void>
  /** 安装随软件带的字体（桌面版）；网页版返回 false */
  installBuiltinFont(file: string): Promise<boolean>
  onFontProgress(cb: (p: { file: string; received: number; total: number }) => void): void
  /** 应用菜单触发的动作（桌面版）：save / saveAs / open */
  onMenu(cb: (action: MenuAction) => void): void
  /** 把 HTML 渲染成 PDF 存盘（桌面版）或打开打印窗口（网页版）；用户取消返回 false */
  exportPdf(html: string, suggestedName: string): Promise<boolean>
  /** 把文本存成文件；用户取消返回 false */
  saveTextFile(suggestedName: string, content: string): Promise<boolean>
  /** 把二进制数据（导出的字体等）存成文件；用户取消返回 false */
  saveBinaryFile(suggestedName: string, data: Uint8Array): Promise<boolean>

  getRecent(): Promise<RecentEntry[]>
  addRecent(entry: RecentEntry): Promise<void>
  clearRecent(): Promise<void>
  manageRecent(request: RecentProjectRequest): Promise<RecentProjectResult>
  /** 仅用于保护首页文件管理，不影响打开或编辑的权限。 */
  setActiveProject(target: SaveTarget | null): Promise<void>
  setShortcutCapture(active: boolean): Promise<void>
  setTextEditing(state: TextEditingState): Promise<void>
  workspace(request: WorkspaceRequest): Promise<WorkspaceState | null | boolean>
  moduleRequest(request: ModuleInvoke): Promise<unknown>
  onModuleMessage(cb: (message: ModuleMessage) => void): void
  viewZoom(action: import('../../../../shared/view-zoom').ZoomAction): Promise<void>

  getPrefs(): Promise<Prefs>
  setPrefs(p: Prefs): Promise<void>
  updateAnalysisBudget(update: AnalysisBudgetUpdate): Promise<AnalysisPreferences>
  onAnalysisBudgetChange(callback: (value: AnalysisPreferences) => void): void

  /** 崩溃恢复用的快照（不等于保存） */
  loadSnapshot(): Promise<string | null>
  saveSnapshot(content: string | null): Promise<void>
  /** 学习包导出的设置（不进项目文件，按项目 id 存在本机）；没有时返回 null */
  loadStudySettings(projectId: string): Promise<string | null>
  saveStudySettings(projectId: string, content: string): Promise<void>

  /** 通知宿主当前是否有未保存改动（桌面版用来拦截关窗） */
  setDirty(dirty: boolean): void
  /** 通知宿主开着的是不是纯欣赏项目（桌面版正式包里这时不让开开发者工具） */
  setReadOnly(readOnly: boolean): void
  /** 把原生菜单、右键菜单、关窗对话框要用的文字按当前界面语言发给宿主（桌面版） */
  setNativeText(locale: string, text: Record<string, string>): void
  /** 宿主要求「保存后关闭」时回调 */
  onSaveAndClose(cb: () => Promise<void>): void
  /** 保存完毕，允许关闭 */
  closeNow(): void

  showInFolder(path: string): Promise<void>
  openExternal(url: string): Promise<void>
  /** 查有没有新版本；网页版或离线时返回 null */
  checkUpdate(): Promise<UpdateCheck>
  /** 下载安装包到临时目录（桌面版） */
  /** version 给了就先试增量下载（装过的 Windows 版），不行再整包下 */
  downloadUpdate(
    url: string,
    name: string,
    version?: string
  ): Promise<{ ok: boolean; path?: string; cancelled?: boolean; error?: string }>
  cancelUpdateDownload(): Promise<void>
  onUpdateProgress(cb: (p: { received: number; total: number }) => void): void
  /**
   * 装好并重开（Windows 静默安装；macOS 能替换时换掉旧的应用）；做不到时打开安装包，返回 manual。
   * ok 为 false 是替换出了错（error 里写原因），这时也会在访达里标出安装包。
   */
  installUpdate(path: string): Promise<{ ok: boolean; manual?: boolean; error?: string }>
}
