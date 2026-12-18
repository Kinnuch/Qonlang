import type { McpToolDef } from './tools'
import {
  object,
  safeInput,
  schema,
  strictKeys,
  stringField as str,
  integer,
  type Obj
} from './recordSchema'
import { DOCUMENT_TOOLS } from '$lib/core/documentToolbar'
import { SKIN_PRESETS } from '$lib/skin/presets'

const choice = (description: string, values: readonly string[]): Obj => ({
  type: 'string',
  enum: values,
  description
})
const flag = (description: string): Obj => ({ type: 'boolean', description })
const range = (description: string, minimum: number, maximum: number): Obj => ({
  type: 'integer',
  minimum,
  maximum,
  description
})
const strings = (description: string, items: Obj = { type: 'string' }): Obj => ({
  type: 'array',
  items,
  description,
  maxItems: 500
})
export const prefsFields: Record<string, Obj> = {
  theme: choice('浅色、深色或跟随系统', ['light', 'dark', 'system']),
  locale: choice('界面语言', ['zh', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar']),
  skinPreset: choice(
    '内置配色方案 ID',
    SKIN_PRESETS.map((x) => x.id)
  ),
  defaultDocFormat: choice('新文档默认格式', ['markdown', 'html', 'latex']),
  defaultFolderView: choice('默认文件夹视图', ['icons', 'details']),
  defaultFolderMetadata: strings(
    '目录详情显示列',
    choice('列', ['tags', 'createdAt', 'size', 'type'])
  ),
  inspectorWidth: range('检视器宽度（像素）', 360, 900),
  inspectorAuto: flag('自动调整检视器宽度'),
  documentSelectionLookup: flag('文档划词查词'),
  highlightDuplicates: flag('高亮重复词条'),
  showHelpDots: flag('显示提示按钮'),
  examplesPerEntry: range('词条附例条数', 0, 100),
  examplesShowScript: flag('附例显示文字写法'),
  corpusTextScale: range('语料字号百分比', 50, 200),
  showDerivedMark: flag('标记推导词形'),
  showHistory: flag('显示历史词形'),
  registerDisplay: choice('语域标签样式', ['short', 'full']),
  savedSymbols: strings('收藏的字符'),
  guideTourAlways: flag('总是显示图文引导'),
  cardHidden: strings('词条卡隐藏的区块键'),
  cardOrder: strings('词条卡区块顺序'),
  documentToolbar: {
    ...schema({
      order: strings('工具顺序', choice('工具', DOCUMENT_TOOLS)),
      hidden: strings('隐藏工具', choice('工具', DOCUMENT_TOOLS))
    }),
    description: '文档工具顺序及可见性，省略的子项保持不变。'
  }
}
export function checkValues(data: Obj, fields: Obj): void {
  strictKeys(data, Object.keys(fields))
  for (const [key, value] of Object.entries(data)) {
    const f = object(fields[key], key)
    if (f.type === 'integer') {
      integer(value, 0, Number(f.maximum ?? Number.MAX_SAFE_INTEGER), Number(f.minimum ?? 0))
      continue
    }
    if (Array.isArray(f.type)) {
      if (!f.type.includes(value === null ? 'null' : typeof value))
        throw Error('参数不符合约束：' + key)
      continue
    }
    if (f.type === 'array') {
      if (!Array.isArray(value) || value.length > 500) throw Error(key + ' 必须是最多 500 项的数组')
      for (const item of value) checkValues({ item }, { item: f.items })
      if (new Set(value).size !== value.length) throw Error(key + ' 的值不能重复')
    } else if (f.type === 'object') {
      const item = object(value, key)
      if (f.additionalProperties && typeof f.additionalProperties === 'object') {
        for (const [k, v] of Object.entries(item))
          checkValues({ [k]: v }, { [k]: f.additionalProperties })
      } else checkValues(item, object(f.properties, key))
    } else if (
      typeof value !== f.type ||
      (typeof value === 'string' && value.length > 4096) ||
      (Array.isArray(f.enum) && !f.enum.includes(value))
    )
      throw Error('参数不符合约束：' + key)
  }
}
const sections = [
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
  'studyExport'
]
const locations = [
  'language',
  'phoneme',
  'orthography',
  'script',
  'ruleSet',
  'morpheme',
  'lexeme',
  'paradigm',
  'sentence',
  'phrase',
  'doc'
]
export function workspaceTools(): McpToolDef[] {
  const tools: McpToolDef[] = []
  function add(
    name: string,
    description: string,
    props: Obj = {},
    options: {
      write?: boolean
      destructive?: boolean
      allowWithoutProject?: boolean
      allowReadOnly?: boolean
      required?: string[]
    } = {}
  ): void {
    const { required = [], ...permissions } = options
    tools.push({
      name,
      description,
      ...permissions,
      inputSchema: schema(props, required),
      run: (args, ctx) => {
        if (!permissions.allowWithoutProject) ctx.project()
        safeInput(args)
        checkValues(args, props)
        for (const k of required) if (!Object.hasOwn(args, k)) throw Error('缺少参数 ' + k)
        if (!ctx.workspace) throw Error('此工具需在千语集桌面版中调用。')
        return ctx.workspace(name, args)
      }
    })
  }
  const global = { allowWithoutProject: true, allowReadOnly: true }
  const sensitive = { write: true, destructive: true }
  add(
    'workspace_status',
    '查看当前工程、只读状态、未保存状态、可撤销性、选中语言、当前模块和软件版本。无需已打开工程。',
    {},
    global
  )
  add(
    'list_recent_projects',
    '经用户确认后列出最近工程名称与会话编号，不返回本机路径。',
    {},
    { ...global, ...sensitive }
  )
  add(
    'open_project',
    '在开始页用系统文件选择器打开工程，或传入 list_recent_projects 返回的 recentId。不能指定任意文件路径。',
    { recentId: str('当前会话返回的最近工程编号；留空弹出选择器。') },
    { ...global, ...sensitive }
  )
  add(
    'create_project',
    '在开始页创建未保存的空白工程或语系工程，已打开其他项目时须先保存、关闭。',
    {
      name: str('工程名'),
      proto: str('可选祖语名，语系工程需同时给 daughters'),
      daughters: strings('子语言名称，配合 proto 使用')
    },
    { ...global, ...sensitive, required: ['name'] }
  )
  add(
    'save_project',
    '按应用现有保存流程保存当前工程。没有原位置时弹出系统选择器，也可另存为。',
    { saveAs: flag('另存为新文件。示例请设为 true。') },
    sensitive
  )
  add(
    'close_project',
    '关闭已保存的工程，拒绝丢弃未保存修改。',
    {},
    { ...sensitive, allowReadOnly: true }
  )
  add('snapshot_project', '为有未保存修改的当前工程写入应用自带的崩溃恢复快照。', {}, sensitive)
  add(
    'undo',
    '撤销上一次工程编辑，包含用户自己的最近操作。先用 workspace_status 查看。',
    {},
    sensitive
  )
  add('redo', '重做最近撤销的一次工程编辑。', {}, sensitive)
  add(
    'navigate',
    '切换顶栏语言、模块、搜索和检视器，按记录 ID 跳转，或返回上一页。无需修改工程数据。',
    {
      section: choice('打开指定模块', sections),
      kind: choice('定位对象类别，须同时传 id', locations),
      id: str('稳定记录 ID'),
      languageId: str('切换语言，用空字符串显示全部语言'),
      sub: str('文档小标题或标记、规则阶段或构形槽位键'),
      search: str('顶栏搜索内容'),
      inspector: flag('显示右侧检视器'),
      back: flag('返回上一页')
    },
    { write: true, allowReadOnly: true }
  )
  add(
    'get_preferences',
    '读取界面、主题、字符收藏、工具栏和显示偏好，不含令牌、账号、路径或外部模型配置。',
    {},
    global
  )
  add(
    'update_preferences',
    '设置界面、皮肤预设、字符收藏、显示与工具栏偏好。仅允许列明的非敏感字段，不修改 MCP 及安全设置。',
    prefsFields,
    { ...global, ...sensitive }
  )
  add(
    'get_study_settings',
    '查看学习包的课程、级别、显示与隐藏项，录音仅返回名称。省略 languageId 时列出总览。',
    {
      languageId: str('查看某门语言的详细学习设置'),
      offset: range('较大设置的 UTF-16 分片偏移', 0, 1000000000),
      limit: range('每片最多字符数', 1, 96000)
    }
  )
  add(
    'update_study_settings',
    '按语言调整学习包的课程、标题、隐藏项、级别、默认文字和显示设置。保留录音，写入本机学习包设置。',
    {
      languageId: str('目标语言 ID'),
      author: str('学习包作者'),
      include: flag('是否导出'),
      title: str('学习包标题'),
      intro: str('封面说明'),
      lessons: {
        type: 'array',
        description:
          '完整课程数组，每项 title、docId、lexemeIds、sentenceIds、phraseIds，id 可留空。',
        items: {
          type: 'object',
          properties: {
            id: str('课程 ID'),
            title: str('课名'),
            docId: { type: ['string', 'null'], description: '文档 ID 或 null' },
            lexemeIds: strings('词条 ID'),
            sentenceIds: strings('例句 ID'),
            phraseIds: strings('短语 ID')
          }
        }
      },
      levels: {
        type: 'object',
        properties: {},
        description: '词条 ID 到 1–5 的映射，整体替换。',
        additionalProperties: { type: 'integer', minimum: 1, maximum: 5 }
      },
      hidden: {
        type: 'object',
        description: '隐藏内容',
        properties: {
          lexemeIds: strings('词条'),
          sentenceIds: strings('例句'),
          phraseIds: strings('短语'),
          docIds: strings('文档')
        }
      },
      display: {
        type: 'object',
        description: '默认显示设置',
        properties: {
          orthographyId: { type: ['string', 'null'], description: '正字法 ID' },
          scriptId: { type: ['string', 'null'], description: '文字 ID' },
          showIpa: flag('显示 IPA')
        }
      }
    },
    { ...sensitive, required: ['languageId'] }
  )
  add(
    'export_project',
    '通过桌面系统对话框导出整个工程、纯欣赏副本、学习包或单篇文档。由用户选择保存位置。',
    {
      format: choice('导出格式', [
        'folder',
        'csv',
        'readOnly',
        'study',
        'html',
        'markdown',
        'latex',
        'pdf'
      ]),
      id: str('导出单篇文档时的文档 ID')
    },
    { ...sensitive, required: ['format'] }
  )
  return tools
}
