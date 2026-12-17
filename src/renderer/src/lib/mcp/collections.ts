import type { Project } from '$lib/core/model'
import {
  createCustomField,
  createDoc,
  createLanguage,
  createLexeme,
  createMorpheme,
  createOrthography,
  createPhrase,
  createRuleSet,
  createScript,
  createSense,
  createSentence,
  newId,
  now
} from '$lib/core/factory'
import { projectFolders, ensureProjectFolders } from '$lib/core/projectFolders'
import { normalizeEditorSettings } from '$lib/script/glyphEditor'
import { type Obj, object, text, isObj } from './recordSchema'

export interface Collection {
  name: string
  label: string
  model: string
  key: string
  owner?: string
  identity: string
  required: string[]
  create: (languageId: string) => Obj
}
type RecordFactory = (id: string) => object
function group(
  name: string,
  label: string,
  model: string,
  required: string,
  create: RecordFactory,
  owner?: string,
  key = name,
  identity = 'id'
): Collection {
  return {
    name,
    label,
    model,
    key,
    owner,
    identity,
    required: required.split(' ').filter(Boolean),
    create: (id) => ({ ...create(id) })
  }
}
const named = (): Obj => ({ id: newId(), name: '' })
// 只暴露数据模型中列明的集合，禁止用客户端给出的属性路径访问状态或执行代码。
export const collections: Collection[] = [
  group('languages', '语言', 'Language', 'name', () => createLanguage({ name: '' })),
  group('languageGroups', '语系、语族与语支', 'LanguageGroup', 'name', () => ({
    ...named(),
    abbr: '',
    level: 'family',
    parentId: null,
    notes: ''
  })),
  group(
    'stages',
    '语言历时阶段',
    'LanguageStage',
    'name',
    () => ({ ...named(), abbr: '', notes: '' }),
    'languages'
  ),
  group('dialects', '方言和语域', 'Dialect', 'name', () => ({ ...named(), abbr: '' }), 'languages'),
  group(
    'phonemes',
    '音位',
    'Phoneme',
    'symbol',
    () => ({ id: newId(), symbol: '', features: {}, graphemes: {}, notes: '' }),
    'languages'
  ),
  group(
    'classes',
    '音类',
    'PhonemeClass',
    'name',
    () => ({ ...named(), members: [], featureQuery: null }),
    'languages'
  ),
  group(
    'features',
    '通用语音特征',
    'SoundFeature',
    'name',
    () => ({ ...named(), sign: '+', members: [] }),
    'languages'
  ),
  group(
    'digraphs',
    '多合字母',
    'Digraph',
    'from to',
    () => ({ from: '', to: '' }),
    'languages',
    'digraphs',
    'from'
  ),
  group('orthographies', '正字法', 'Orthography', 'name', () => createOrthography(''), 'languages'),
  group(
    'tones',
    '声调',
    'Tone',
    'name',
    () => ({ ...named(), letter: '', digits: '' }),
    'languages',
    'prosody.tones'
  ),
  group(
    'pitchPatterns',
    '音高重音模式',
    'PitchPattern',
    'name',
    () => ({ ...named(), kind: 'flat', unit: 'syllable' }),
    'languages',
    'prosody.pitchPatterns'
  ),
  group(
    'clusterSplits',
    '辅音串分界',
    'SyllableClusterSplit',
    'cluster after',
    () => ({ id: newId() }),
    'languages',
    'syllable.clusterSplits'
  ),
  group('scripts', '文字系统', 'Script', 'name', () => createScript(''), 'languages'),
  group(
    'glyphs',
    '字形和手绘笔画',
    'Glyph',
    'char',
    () => ({ ...named(), char: '', value: '', category: '', notes: '' }),
    'scripts'
  ),
  group(
    'components',
    '手绘字形部件',
    'GlyphComponent',
    'name',
    () => ({ ...named(), drawing: { advance: 1000, strokes: [] } }),
    'scripts'
  ),
  group(
    'glyphPresets',
    '手绘画板预设',
    'GlyphEditorPreset',
    'name',
    () => ({ ...named(), settings: normalizeEditorSettings() }),
    undefined,
    'glyphEditor.presets'
  ),
  group('ruleSets', '音变规则集', 'RuleSet', 'name', () => createRuleSet('')),
  group('posList', '词类', 'PartOfSpeech', 'name', () => ({
    id: newId(),
    name: {},
    abbr: '',
    paradigmId: null
  })),
  group('categories', '语法维度', 'GrammaticalCategory', 'name', () => ({
    id: newId(),
    name: {},
    values: []
  })),
  group(
    'categoryValues',
    '维度取值',
    'CategoryValue',
    'name',
    () => ({ id: newId(), name: {}, abbr: '' }),
    'categories',
    'values'
  ),
  group('customFields', '检视器模块', 'CustomField', 'name', () => createCustomField()),
  group('morphemeSlots', '语素槽', 'MorphemeSlot', 'name', () => ({ ...named(), description: '' })),
  group('morphemes', '语素与异体形', 'Morpheme', 'form', (id) => createMorpheme(id)),
  group('lexemes', '词条', 'Lexeme', 'lemma', (id) => createLexeme(id)),
  group('senses', '义项', 'Sense', 'definition', () => createSense(), 'lexemes'),
  group(
    'images',
    '词条配图',
    'LexemeImage',
    'dataUrl',
    () => ({ id: newId(), caption: '' }),
    'lexemes'
  ),
  group('paradigms', '构形、槽位和生成器', 'Paradigm', 'name', () => ({
    id: newId(),
    name: {},
    variants: [],
    dimensionIds: [],
    disabledSlots: [],
    generators: {},
    inheritsFrom: null
  })),
  group('variants', '构形变体', 'ParadigmVariant', 'name', named, 'paradigms'),
  group('sentences', '语料', 'Sentence', 'text', (id) => createSentence(id)),
  group('phrasebook', '短语', 'Phrase', 'text', (id) => createPhrase(id)),
  group('docs', '文档', 'DocPage', 'title', () => createDoc(null)),
  group('folders', '共享文件夹', 'ProjectFolder', 'name', () => ({ ...named(), createdAt: now() })),
  group(
    'abbreviations',
    '标注缩写',
    'Abbreviation',
    'abbr',
    () => ({ abbr: '', name: {} }),
    undefined,
    'abbreviations',
    'abbr'
  ),
  group(
    'exportTemplates',
    '导出模板',
    'ExportTemplate',
    'name',
    () => ({ ...named(), kind: 'entry', template: '' }),
    undefined,
    'settings.exportTemplates'
  )
]
export function collection(key: unknown): Collection {
  const c = collections.find((x) => x.name === key)
  if (!c) throw Error('未知集合，请先调用 list_collections 查询名称。')
  return c
}
export interface Group {
  rows: Obj[]
  owner?: Obj
  languageId?: string
}
export function groups(p: Project, c: Collection, ownerId?: string, write = false): Group[] {
  if (c.name === 'folders')
    return [{ rows: (write ? ensureProjectFolders(p) : projectFolders(p)) as unknown as Obj[] }]
  const containers: { record: Obj; languageId?: string }[] = c.owner
    ? groups(p, collection(c.owner)).flatMap((group) =>
        group.rows
          .filter((row) => !ownerId || row.id === ownerId)
          .map((record) => ({
            record,
            languageId:
              c.owner === 'languages'
                ? String(record.id)
                : typeof record.languageId === 'string'
                  ? record.languageId
                  : group.languageId
          }))
      )
    : [{ record: p as unknown as Obj }]
  if (c.owner && ownerId && containers.length !== 1)
    throw Error(c.owner + ' 中找不到唯一的上级记录 ' + ownerId)
  if (!c.owner && ownerId) throw Error(c.name + ' 不是子集合，不接受 ownerId')
  return containers.map(({ record, languageId }) => {
    const path = c.key.split('.')
    let node = record
    for (const k of path.slice(0, -1)) {
      if (node[k] === undefined && write) node[k] = {}
      node = node[k] === undefined ? {} : object(node[k], k)
    }
    const field = path.at(-1)!
    if (node[field] === undefined && write) node[field] = []
    const rows = node[field] ?? []
    if (!Array.isArray(rows)) throw Error(c.label + ' 的集合格式不正确')
    return { rows: rows as Obj[], owner: c.owner ? record : undefined, languageId }
  })
}
export function locate(
  p: Project,
  c: Collection,
  id: string,
  ownerId?: string,
  write = false
): Group & { row: Obj; index: number } {
  const hits = groups(p, c, ownerId, write && (!c.owner || !!ownerId)).flatMap((g) => {
    const result: (Group & { row: Obj; index: number })[] = []
    g.rows.forEach((row, index) => {
      if (row[c.identity] === id) result.push({ ...g, row, index })
    })
    return result
  })
  if (hits.length !== 1)
    throw Error('无法唯一定位' + c.label + ' ' + id + '，请核对 id 和 ownerId。')
  return hits[0]
}
export function labelOf(row: Obj): string {
  for (const key of [
    'name',
    'title',
    'lemma',
    'text',
    'form',
    'definition',
    'symbol',
    'char',
    'abbr',
    'from',
    'cluster'
  ]) {
    const v = row[key]
    if (typeof v === 'string' && v.trim()) return v.slice(0, 160)
    if (isObj(v)) {
      const first = Object.values(v).find((x) => typeof x === 'string' && x)
      if (typeof first === 'string') return first.slice(0, 160)
    }
  }
  return ''
}
export function ownerFor(c: Collection, v: unknown): string | undefined {
  if (v !== undefined && !c.owner) throw Error(c.name + ' 不接受 ownerId')
  return v !== undefined ? text(v, 'ownerId') : undefined
}
