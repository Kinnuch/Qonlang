/**
 * 生成示例项目文件（首页「示例工程」按钮打开的就是它们）：
 *   examples/Aelith.laim.json  黏着先验语：语系、元音和谐、多槽位后缀、流水线的每一种步骤、
 *                              变体与继承、词源链与关系图、已 gloss 的语料、短语、文档…
 *   examples/Tsahun.laim.json  孤立声调语：声调、双正字法、音节文字拼合与竖排、重叠构形、手填表…
 *
 * 两个项目合起来把每个模块的功能都走一遍；数据全是虚构的，只求把功能摆出来。
 * 运行：npm run examples。瑟乌丝林语见 scripts/make-theusrin.ts。
 */
import { mkdirSync, writeFileSync } from 'fs'
import { applyDocumentTemplate } from '../src/renderer/src/lib/core/documentTemplates'
import { rectContour } from '../src/renderer/src/lib/script/glyphGeometry'
import { addEditorExamples } from './exampleDrawingTools'
import { addSharedWorkspaceExample } from './exampleSharedWorkspace'
import { addSyllablePitchExamples } from './exampleSyllablePitch'
import { addWorkspaceExamples } from './exampleWorkspaces'
import { addEditingHints } from './exampleEditingHints'
import { addLexiconExamples } from './exampleLexicon'
import { addTypographyExample } from './exampleTypography'
import { addHoverHints } from './exampleHoverHints'
import { addClassSyllableHints } from './exampleClassSyllables'
import { join } from 'path'
import {
  createProject,
  createLanguage,
  createLexeme,
  createMorpheme,
  createRuleSet,
  createSentence,
  createScript,
  createSense,
  createPhrase,
  createDoc,
  createCustomField,
  newId
} from '$lib/core/factory'
import { serializeProject } from '$lib/core/serialize'
import { syncPhonemeRules } from '$lib/core/phonemeSpelling'
import { canonicalizeSlotKeys } from '$lib/core/slotKeys'
import { inferFeatures } from '$lib/ipa/features'
import { analyzeSentence } from '$lib/engine/gloss'
import { homographIds, piecesOf, rankHomographs } from '$lib/engine/gloss/candidates'
import { makeContext, deriveLexemeForms } from '$lib/engine/morph'
import { deriveAll as derivePronunciationsOf } from '$lib/core/pronounce'
import { createDerivedLexeme } from '$lib/core/derivedEntry'
import type {
  GrammaticalCategory,
  Id,
  Language,
  Lexeme,
  Morpheme,
  MorphStep,
  Paradigm,
  PartOfSpeech,
  Project,
  Sentence,
  SlotGenerator
} from '$lib/core/model'

const root = process.cwd()
const outDir = join(root, 'examples')
mkdirSync(join(outDir, 'private'), { recursive: true })

// ───────────────────────── 小工具 ─────────────────────────

function pos(p: Project, zh: string, en: string, abbr: string): PartOfSpeech {
  const x: PartOfSpeech = { id: newId(), name: { zh, en }, abbr, paradigmId: null }
  p.posList.push(x)
  return x
}
function category(
  p: Project,
  zh: string,
  en: string,
  values: [string, string, string][]
): GrammaticalCategory {
  const c: GrammaticalCategory = {
    id: newId(),
    name: { zh, en },
    values: values.map(([vzh, ven, abbr]) => ({ id: newId(), name: { zh: vzh, en: ven }, abbr }))
  }
  p.categories.push(c)
  return c
}
function value(c: GrammaticalCategory, abbr: string): Id {
  return c.values.find((v) => v.abbr === abbr)!.id
}
function step<K extends MorphStep['kind']>(
  kind: K,
  props: Omit<Extract<MorphStep, { kind: K }>, 'id' | 'kind'>
): MorphStep {
  return { id: newId(), kind, ...props } as MorphStep
}
function pipeline(stem: string, ...steps: MorphStep[]): SlotGenerator {
  return { kind: 'pipeline', stem, steps }
}
function paradigm(
  p: Project,
  zh: string,
  en: string,
  dims: GrammaticalCategory[],
  extra: Partial<Paradigm> = {}
): Paradigm {
  const x: Paradigm = {
    id: newId(),
    name: { zh, en },
    variants: [],
    dimensionIds: dims.map((d) => d.id),
    disabledSlots: [],
    generators: {},
    inheritsFrom: null,
    ...extra
  }
  p.paradigms.push(x)
  return x
}
function abbrs(p: Project, list: [string, string, string][]): void {
  for (const [abbr, zh, en] of list) p.abbreviations.push({ abbr, name: { zh, en } })
}
/** 一张小 SVG 当配图，不依赖外部文件 */
function svgImage(label: string, color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${color}"/><text x="160" y="134" font-size="40" text-anchor="middle" fill="#fff" font-family="sans-serif">${label}</text></svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}
/**
 * 跑一遍自动分析；认得出来的标成已确认，示例打开就是「做完」的样子。
 * 几个同形词条时先按这句自己的译文挑（跟语料页挑候选同一个判断），挑不出来就留着不确认。
 */
function analyzeAll(p: Project, sentences: Sentence[]): number {
  let bad = 0
  const defPieces = (id: Id): string[] => {
    const l = p.lexemes.find((x) => x.id === id)
    return l ? piecesOf(l.senses.flatMap((se) => Object.values(se.definition)).join('；')) : []
  }
  for (const s of sentences) {
    analyzeSentence(p, s, { force: true })
    for (const t of s.tokens) {
      const ids = homographIds(t)
      if (ids.length > 1) {
        const ranked = rankHomographs(ids, s, undefined, defPieces)
        if (ranked.length !== 1) {
          bad++
          continue
        }
        const at = t.analyses.findIndex((x) => x.lexemeId === ranked[0] && x.morphs.length === 1)
        if (at >= 0) t.chosen = at
      }
      const a = t.analyses[t.chosen]
      if (a && !a.morphs.some((m) => m.gloss === '?')) t.confirmed = true
      else bad++
    }
  }
  return bad
}
/** 给绑定了构形的词条推导屈折形 */
function deriveAll(p: Project, lang: Language): number {
  // 上面按维度先后拼的槽位键换成跟维度先后无关的排法（软件打开文件时也这样换）
  canonicalizeSlotKeys(p)
  const ctx = makeContext(p, lang)
  let n = 0
  for (const l of p.lexemes) {
    if (l.languageId !== lang.id) continue
    n += deriveLexemeForms(ctx, l)
  }
  return n
}
// 只取公开示例中已有的词条，排版示例不引入新的词形和语料。
function addLatexExample(p: Project, language: string): void {
  const lang = p.languages.find((l) => l.name === language)!
  const lexemes = p.lexemes.filter((l) => l.languageId === lang.id).slice(0, 2)
  const page = createDoc(null, 'LaTeX 排版示例')
  page.id = 'example-latex-' + language.toLowerCase()
  page.format = 'latex'
  page.markdown = [
    '% !TeX program = xelatex',
    '\\documentclass{ctexart}',
    '\\usepackage{amsmath,amssymb,graphicx,xcolor,hyperref,fontspec}',
    '\\title{' + language + ' · 田野笔记}',
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    '\\section{词表}\\label{words}',
    '下表选自示例词库。\\footnote{可在分栏模式下编辑左侧源码并查看右侧预览。}',
    '',
    '\\begin{tabular}{|l|l|}',
    '\\hline',
    '\\textbf{拼写} & \\textbf{释义} \\\\',
    '\\hline',
    ...lexemes.map((l) => l.lemma + ' & ' + l.senses[0].definition.zh + ' \\\\'),
    '\\hline',
    '\\end{tabular}',
    '',
    '\\section{记录说明}',
    '请核对第 \\ref{words} 节的拼写。公式示例为 $x_1 + x_2 = y$。',
    '\\end{document}',
    ''
  ].join('\n')
  p.docs.push(page)
}
function save(name: string, p: Project): void {
  addEditorExamples(p)
  addSharedWorkspaceExample(p)
  addSyllablePitchExamples(p)
  addHoverHints(p)
  addClassSyllableHints(p)
  addEditingHints(p)
  addWorkspaceExamples(p)
  addLexiconExamples(p)
  addTypographyExample(p)
  addLatexExample(p, name.split('.')[0])
  canonicalizeSlotKeys(p)
  const file = join(outDir, name)
  writeFileSync(file, serializeProject(p), 'utf8')
  const tokens = p.sentences.reduce((a, s) => a + s.tokens.length, 0)
  const confirmed = p.sentences.reduce((a, s) => a + s.tokens.filter((t) => t.confirmed).length, 0)
  console.log(
    `wrote ${file}\n  语言 ${p.languages.length} · 语素 ${p.morphemes.length} · 词条 ${p.lexemes.length}` +
      ` · 构形 ${p.paradigms.length} · 规则集 ${p.ruleSets.length} · 例句 ${p.sentences.length}` +
      `（词次 ${tokens}，已确认 ${confirmed}）· 短语 ${p.phrasebook.length} · 文档 ${p.docs.length}`
  )
}

// ───────────────────────── Aelith：黏着先验语 ─────────────────────────
function makeAelith(): void {
  const p = createProject({
    name: 'Aelith',
    template: 'family',
    appVersion: '0.9.0',
    uiLocale: 'zh'
  })
  p.meta.author = '千语集示例'
  p.meta.description =
    '黏着先验语示例（虚构）：祖语→现代语的语系、元音和谐、多槽位后缀、流水线构形的每一种步骤、变体与继承、词源链与关系图、已 gloss 的语料。'
  // 语系：Proto-Aelith → Aelith
  p.languages = []
  const P = createLanguage({ name: 'Proto-Aelith', abbr: 'PAe', color: '#8b5cf6' })
  P.notes = '重构的祖语：词根表在「语素」页，「音变 → Proto → Aelith」把它推到现代语。'
  P.alphabet = 'a e i o u k t p s h m n l r w j θ'.split(' ')
  P.phonemes = 'p t k s h m n l r w j a e i o u'
    .split(' ')
    .map((s) => ({ id: newId(), symbol: s, features: inferFeatures(s), graphemes: {}, notes: '' }))
  const L = createLanguage({ name: 'Aelith', abbr: 'ae', color: '#0e9f8a', parentId: P.id })
  // 语言内部的两个历时阶段：「Proto → Aelith」的「古典期」「现代语」两个阶段标记分别绑到它们，词条显示历史形式链
  L.stages = [
    { id: newId(), name: '古典 Aelith', abbr: 'CAe', notes: '词尾 u 已经降为 o，o 还没前化' },
    { id: newId(), name: '现代 Aelith', abbr: 'Ae', notes: '' }
  ]
  // 语系节点：Proto-Aelith 和它的两门子语言都在「Ael 语系」下面，选中节点看统计与对比
  const family = {
    id: newId(),
    name: 'Ael 语系',
    abbr: 'Ael',
    level: 'family' as const,
    parentId: null,
    protoLanguageId: P.id,
    notes: '虚构的小语系：一个祖语、两门子语言'
  }
  p.languageGroups = [family]
  P.groupId = family.id
  // 姊妹语：跟 Aelith 同出一个祖语，词库关系图里的「对比」拿两边的同源词比音变、语音对应和意思
  const S = createLanguage({ name: 'Merun', abbr: 'mr', color: '#d97706', parentId: P.id })
  S.notes =
    '跟 Aelith 同出 Proto-Aelith 的姊妹语：词首的 k 弱化成 h，辅音后面的词尾 i 脱落；有几个词的意思走偏了（kasu 在这里是帐篷）。'
  S.alphabet = 'a e h i k l m n o p r s t u w'.split(' ')
  S.phonemes = S.alphabet.map((s) => ({
    id: newId(),
    symbol: s,
    features: inferFeatures(s),
    graphemes: {},
    notes: ''
  }))
  S.classes = [
    { id: newId(), name: 'C', members: 'h k l m n p r s t w'.split(' '), featureQuery: null },
    { id: newId(), name: 'V', members: 'a e i o u'.split(' '), featureQuery: null }
  ]
  // 自定义重音规则：词条标了特殊重音的按它；倒数第二个音节后面跟着两个辅音就重读它，否则重读最后一个音节
  S.syllable = { enabled: true, template: '', strategy: 'maximal-onset' }
  S.prosody = {
    type: 'stress',
    stressPosition: 'custom',
    stressRule: '@ , -2 / _CC , -1',
    rules:
      '重音落在词尾：倒数第二个音节后面接着两个辅音时往前挪一个音节（音系页「音节与韵律」里是自定义重音规则）。hara 例外，重读第一个音节（词条里勾了「对重音影响」）。',
    tones: []
  }
  p.languages.push(P, L, S)
  p.settings.defaultLanguageId = L.id
  L.notes =
    '黏着语：前后元音和谐；名词 词根-数-格，动词 词根-否定-时-人称。\n方言：标准语与北方话（北方话 ö → o）。'
  L.alphabet = 'a b d e g i j k l m n ng o ö p r s t u ü v w z'.split(' ')
  L.dialects = [
    { id: newId(), name: '标准语', abbr: 'std' },
    { id: newId(), name: '北方话', abbr: 'N' }
  ]
  const [stdDialect, northDialect] = L.dialects

  // ── 音系 ──
  L.phonemes = 'p t k b d g m n ŋ s z v r l j w a e i o u ø y'.split(' ').map((s) => ({
    id: newId(),
    symbol: s,
    features: inferFeatures(s),
    graphemes: {},
    notes: s === 'ŋ' ? '只出现在音节尾，拼写 ng' : ''
  }))
  L.digraphs = [{ from: 'ng', to: 'ŋ' }]
  L.classes = [
    {
      id: newId(),
      name: 'C',
      members: 'p t k b d g m n ng s z v r l j w'.split(' '),
      featureQuery: null
    },
    { id: newId(), name: 'V', members: 'a e i o u ö ü'.split(' '), featureQuery: null },
    { id: newId(), name: 'Back', members: ['a', 'o', 'u'], featureQuery: null },
    { id: newId(), name: 'Front', members: ['e', 'ö', 'ü'], featureQuery: null },
    // 由特征生成的音类：音位表一改它就跟着变
    { id: newId(), name: 'Nasal', members: ['m', 'n', 'ŋ'], featureQuery: { manner: 'nasal' } }
  ]
  const rom = L.orthographies[0]
  rom.name = '罗马化'
  rom.rulesToIpa = [
    'ng > ŋ',
    'ö > ø',
    'ü > y',
    '; 首音节重读：转出来的音标带上重音记号（音系页「音节与韵律」的测试照记号划）',
    '; 词条勾了「对重音影响」的：标了特殊重音的按它（telikaso），代词、小品词不重读',
    'ˈ = @ , <代词|小品词> 0 , 1'
  ].join('\n')
  rom.rulesFromIpa = ['ŋ > ng', 'ø > ö', 'y > ü'].join('\n')
  L.orthographies.push({
    id: newId(),
    name: '学术转写',
    font: '',
    direction: 'ltr',
    rulesToIpa: ['ng > ŋ', 'oe > ø', 'ue > y'].join('\n'),
    rulesFromIpa: ['ŋ > ng', 'ø > oe', 'y > ue'].join('\n'),
    isPrimary: false
  })
  const academic = L.orthographies[1]
  L.syllable = { enabled: true, template: '(C)V(C)', strategy: 'template' }
  L.prosody = {
    type: 'stress',
    stressPosition: 'initial',
    rules: '复合词的第二成分保留次重音。',
    tones: []
  }
  L.phonotactics = {
    onsets: 'p t k b d g m n s z v r l j w'.split(' '),
    nuclei: 'a e i o u ö ü'.split(' '),
    codas: 'n l r s z t k m ng'.split(' '),
    illegal: ['jj', 'ww', 'ngng'],
    weights: { k: 3, t: 3, s: 2, a: 3, e: 2, ü: 0.5 },
    minSyllables: 1,
    maxSyllables: 3
  }

  // ── 词类与维度 ──
  const N = pos(p, '名词', 'noun', 'n.')
  const V = pos(p, '动词', 'verb', 'v.')
  const A = pos(p, '形容词', 'adjective', 'adj.')
  const PRO = pos(p, '代词', 'pronoun', 'pron.')
  const PART = pos(p, '小品词', 'particle', 'part.')
  // 词干槽：动词有「词干 / 过去词干」两个，词条录入时逐个填，构形流水线的「词干」从这里挑
  N.stemSlots = [{ name: '词干', notes: '词头本身' }]
  A.stemSlots = [{ name: '词干', notes: '词头本身' }]
  V.stemSlots = [
    { name: '词干', notes: '词头去掉末尾的连字符；现在时与大多数形式从这里起' },
    { name: '过去词干', notes: '只有不规则动词有（如 ol- 的 oldu），过去时从这里起' }
  ]
  // 复合词类：一个词既当形容词又当名词，每个义项各记一个（构形沿用组成词类的）
  const AN: PartOfSpeech = {
    id: newId(),
    name: { zh: '形容词/名词', en: 'adjective/noun' },
    abbr: 'adj./n.',
    paradigmId: null,
    components: [A.id, N.id]
  }
  p.posList.push(AN)
  const num = category(p, '数', 'number', [
    ['单数', 'singular', 'SG'],
    ['复数', 'plural', 'PL']
  ])
  const kase = category(p, '格', 'case', [
    ['主格', 'nominative', 'NOM'],
    ['宾格', 'accusative', 'ACC'],
    ['位格', 'locative', 'LOC'],
    ['与格', 'dative', 'DAT']
  ])
  const person = category(p, '人称', 'person', [
    ['第一人称', 'first person', '1'],
    ['第二人称', 'second person', '2'],
    ['第三人称', 'third person', '3']
  ])
  const tense = category(p, '时', 'tense', [
    ['现在', 'present', 'PRS'],
    ['过去', 'past', 'PST']
  ])
  const polarity = category(p, '极性', 'polarity', [
    ['肯定', 'affirmative', 'AFF'],
    ['否定', 'negative', 'NEG']
  ])
  // 形容词的「级与派生」：一个维度演示流水线的各种步骤
  const degree = category(p, '级与派生', 'degree & derivation', [
    ['原级', 'positive', 'POS'],
    ['比较级', 'comparative', 'CMP'],
    ['最高级', 'superlative', 'SUP'],
    ['强调', 'intensive', 'INT'],
    ['小称', 'diminutive', 'DIM'],
    ['抽象名词', 'abstract noun', 'ABS'],
    ['无…的', 'privative', 'PRIV']
  ])
  const harmony = category(p, '和谐类', 'harmony class', [
    ['后元音', 'back', 'B'],
    ['前元音', 'front', 'F']
  ])
  // 性：名词自己带着的语法特征，不进构形维度；与格写成 ¢{阴:g|k}A，按阴阳只换一个字母
  const gender = category(p, '性', 'gender', [
    ['阳', 'masculine', 'M'],
    ['阴', 'feminine', 'F']
  ])
  // 维度按词类限定：录入词条时只列出对得上的那几个（和谐类不限，所有词都有）
  num.posIds = [N.id, PRO.id]
  kase.posIds = [N.id, PRO.id]
  person.posIds = [V.id, PRO.id]
  tense.posIds = [V.id]
  polarity.posIds = [V.id]
  degree.posIds = [A.id]
  gender.posIds = [N.id]

  // ── 语素：祖语词根 + 现代语的各类词缀 ──
  const protoRoots = new Map<string, Morpheme>()
  const protoRoot = (form: string, gloss: string, zh: string, en: string): Morpheme => {
    const m = createMorpheme(P.id, 'root')
    m.form = form
    m.gloss = gloss
    m.meaning = { zh, en }
    m.tags = ['词根']
    m.etymology = {
      type: 'root',
      sources: [{ kind: 'external', language: 'Pre-Aelith', form: '*' + form + 'e', meaning: en }],
      stages: [],
      notes: '内部拟构'
    }
    p.morphemes.push(m)
    protoRoots.set(form, m)
    return m
  }
  protoRoot('kasu', 'house', '房子', 'house')
  protoRoot('teli', 'water', '水', 'water')
  protoRoot('nol', 'sun', '太阳', 'sun')
  protoRoot('ura', 'mountain', '山', 'mountain')
  protoRoot('sepe', 'bird', '鸟', 'bird')
  protoRoot('muk', 'stone', '石头', 'stone')
  protoRoot('ilen', 'child', '孩子', 'child')
  protoRoot('kel', 'come', '来', 'come')
  protoRoot('sor', 'see', '看见', 'see')
  protoRoot('kara', 'black', '黑', 'black')

  const morph = (
    type: Morpheme['type'],
    form: string,
    gloss: string,
    zh: string,
    en: string,
    opts: {
      allo?: [string, string, ('both' | 'ipa' | 'spelling')?][]
      /** 按维度取值挑的异体形：这一格的取值里有这些值时用 */
      alloValues?: [string, Id[]][]
      feats?: Record<Id, Id>
      form2?: string
      tags?: string[]
      notes?: string
    } = {}
  ): Morpheme => {
    const m = createMorpheme(L.id, type)
    m.form = form
    m.form2 = opts.form2 ?? ''
    m.gloss = gloss
    m.meaning = { zh, en }
    m.allomorphs = [
      ...(opts.allo ?? []).map(([f, env, matchBy]) => ({
        form: f,
        environment: env,
        ...(matchBy ? { matchBy } : {})
      })),
      ...(opts.alloValues ?? []).map(([f, values]) => ({ form: f, environment: '', values }))
    ]
    m.features = opts.feats ?? {}
    m.tags = opts.tags ?? []
    m.notes = opts.notes ?? ''
    p.morphemes.push(m)
    return m
  }
  const backEnv = '{Back}[^aeouöü]*_'
  const frontEnv = '{Front}[^aeouöü]*_'
  morph('suffix', '-lAr', 'PL', '复数', 'plural', {
    allo: [
      ['-lar', backEnv, 'both'],
      ['-ler', frontEnv, 'both']
    ],
    alloValues: [['-lAn', [value(kase, 'DAT')]]],
    feats: { [num.id]: value(num, 'PL') },
    tags: ['名词后缀'],
    notes:
      '大写 A 是原音位，按和谐实现（见规则集「元音和谐」）；与格前另有一形 -lAn（异体形里按维度取值挑）。'
  })
  const accusative = morph('suffix', '-(U)m', 'ACC', '宾格', 'accusative', {
    allo: [
      ['-m', 'V_'],
      ['-um', '{Back}C_'],
      ['-üm', '{Front}C_']
    ],
    feats: { [kase.id]: value(kase, 'ACC') },
    tags: ['名词后缀']
  })
  morph('suffix', '-dA', 'LOC', '位格；在…里；在…中', 'locative', {
    allo: [
      ['-da', backEnv],
      ['-de', frontEnv]
    ],
    feats: { [kase.id]: value(kase, 'LOC') },
    tags: ['名词后缀']
  })
  morph('suffix', '-kA', 'DAT', '与格', 'dative', {
    allo: [
      ['-ka', backEnv],
      ['-ke', frontEnv]
    ],
    feats: { [kase.id]: value(kase, 'DAT') },
    tags: ['名词后缀']
  })
  morph('suffix', '-(U)m', '1SG.POSS', '我的', 'my', {
    allo: [
      ['-m', 'V_'],
      ['-um', '{Back}C_'],
      ['-üm', '{Front}C_']
    ],
    feats: { [person.id]: value(person, '1') },
    tags: ['领属']
  })
  morph('suffix', '-(U)n', '2SG.POSS', '你的', 'your', {
    allo: [
      ['-n', 'V_'],
      ['-un', '{Back}C_'],
      ['-ün', '{Front}C_']
    ],
    feats: { [person.id]: value(person, '2') },
    tags: ['领属']
  })
  morph('suffix', '-sI', '3SG.POSS', '他的', 'his/her', {
    allo: [['-si', '_']],
    feats: { [person.id]: value(person, '3') },
    tags: ['领属']
  })
  morph('suffix', '-mA', 'NEG', '否定', 'negative', {
    allo: [
      ['-ma', backEnv],
      ['-me', frontEnv]
    ],
    feats: { [polarity.id]: value(polarity, 'NEG') },
    tags: ['动词后缀']
  })
  morph('suffix', '-dU', 'PST', '过去', 'past', {
    allo: [
      ['-du', backEnv],
      ['-dü', frontEnv]
    ],
    feats: { [tense.id]: value(tense, 'PST') },
    tags: ['动词后缀']
  })
  morph('suffix', '-(U)m', '1SG', '第一人称单数', 'first singular', {
    allo: [
      ['-m', 'V_'],
      ['-um', '{Back}C_'],
      ['-üm', '{Front}C_']
    ],
    feats: { [person.id]: value(person, '1') },
    tags: ['动词后缀']
  })
  morph('suffix', '-sAn', '2SG', '第二人称单数', 'second singular', {
    allo: [
      ['-san', backEnv],
      ['-sen', frontEnv]
    ],
    feats: { [person.id]: value(person, '2') },
    tags: ['动词后缀']
  })
  const AGT = morph('suffix', '-lU', 'AGT', '施事名词化（…的人）', 'agent nominalizer', {
    allo: [
      ['-lu', backEnv],
      ['-lü', frontEnv]
    ],
    tags: ['派生']
  })
  const priv = morph('prefix', 'be-', 'PRIV', '无…的', 'privative (without)', {
    tags: ['派生'],
    notes:
      '构形流水线里写 @PRIV 就能引用它。加上它的词算作形容词（「对重音影响 → 传递词性 → 算作」）。'
  })
  priv.stress = { affects: true, passPos: true, passSpecial: false, special: 1, posId: A.id }
  morph('infix', '-in-', 'DIM', '小称', 'diminutive', {
    tags: ['派生'],
    notes: '插在第一个元音之后：kara → kainra'
  })
  morph('circumfix', 'en-', 'SUP', '最高级', 'superlative', { form2: '-ik', tags: ['形容词'] })
  const question = morph('clitic', '=mU', 'Q', '疑问', 'question', {
    allo: [
      ['=mu', backEnv],
      ['=mü', frontEnv]
    ],
    notes: '附着词不重读：勾了「对重音影响 → 传递特殊重音」，选的是不重读。'
  })
  question.stress = { affects: true, passPos: false, passSpecial: true, special: 0 }
  morph('particle', 've', 'and', '和', 'and')

  // ── 词条 ──
  const words: [string, PartOfSpeech, string, string, string[], string?][] = [
    ['kaso', N, '房子', 'house', ['基础'], 'kasu'],
    ['teli', N, '水', 'water', ['基础', '自然'], 'teli'],
    ['nöl', N, '太阳', 'sun', ['自然'], 'nol'],
    ['ura', N, '山', 'mountain', ['自然'], 'ura'],
    ['sepe', N, '鸟', 'bird', ['动物'], 'sepe'],
    ['muk', N, '石头', 'stone', ['自然'], 'muk'],
    ['ilen', N, '孩子', 'child', ['人'], 'ilen'],
    ['tovar', N, '朋友', 'friend', ['人']],
    ['göl', N, '湖', 'lake', ['自然']],
    ['dünar', N, '世界', 'world', []],
    ['bura', N, '面包', 'bread', ['食物']],
    ['sila', N, '月亮', 'moon', ['自然']],
    ['vene', N, '河', 'river', ['自然']],
    ['kel-', V, '来', 'come', ['运动'], 'kel'],
    ['git-', V, '去', 'go', ['运动']],
    ['sör-', V, '看见', 'see', ['感知'], 'sor'],
    ['al-', V, '拿；取', 'take', []],
    ['ver-', V, '给', 'give', []],
    ['ol-', V, '是；成为', 'be; become', []],
    ['je-', V, '吃', 'eat', ['食物']],
    ['bil-', V, '知道', 'know', ['认知']],
    ['jat-', V, '睡', 'sleep', []],
    ['tur-', V, '站', 'stand', []],
    ['sal-', V, '放', 'put', []],
    ['kara', A, '黑的', 'black', ['颜色'], 'kara'],
    ['pelin', A, '小的', 'small', ['尺寸']],
    ['oru', A, '大的', 'big', ['尺寸']],
    ['sürü', A, '快的', 'fast', []],
    ['men', PRO, '我', 'I', []],
    ['sen', PRO, '你', 'you (sg.)', []],
    ['o', PRO, '他 / 她 / 它', 'he / she / it', []],
    ['biz', PRO, '我们', 'we', []],
    ['ve', PART, '和', 'and', []],
    ['mü', PART, '吗（疑问）', 'question particle', []]
  ]
  const lex = new Map<string, Lexeme>()
  for (const [lemma, ps, zh, en, tags, proto] of words) {
    const lx = createLexeme(L.id, lemma)
    lx.posId = ps.id
    lx.senses[0].definition = { zh, en }
    lx.tags = tags
    lx.dialectIds = [stdDialect.id]
    const vowels = lemma.match(/[aeiouöü]/g) ?? []
    const last = vowels[vowels.length - 1]
    if (last) lx.features[harmony.id] = value(harmony, 'aou'.includes(last) ? 'B' : 'F')
    lx.stems = { 词干: lemma.replace(/-$/, '') }
    if (proto) {
      const m = protoRoots.get(proto)!
      lx.etymology = {
        type: 'soundChange',
        sources: [{ kind: 'morpheme', id: m.id }],
        stages: [{ id: newId(), form: '*' + proto, type: '', notes: '祖语形' }],
        notes: '经规则集「Proto → Aelith」推出'
      }
    }
    p.lexemes.push(lx)
    lex.set(lemma, lx)
  }
  // 名词都标上性：sila、vene 是阴性，其余阳性（与格只在阴性上换成 -gA）
  for (const [lemma, ps] of words)
    if (ps === N)
      lex.get(lemma)!.features[gender.id] = value(
        gender,
        ['sila', 'vene'].includes(lemma) ? 'F' : 'M'
      )
  // 收藏（列表左边的星星）与记号（单词前面加 *）：各挑几个词
  for (const lemma of ['kaso', 'nöl', 'sila']) lex.get(lemma)!.favorite = true
  for (const lemma of ['kaso', 'kel-']) lex.get(lemma)!.marked = true
  // 多义项、语域、方言、备注、配图、手改发音
  const kaso = lex.get('kaso')!
  kaso.senses[0].tags = ['建筑']
  const kasoHome = createSense()
  kasoHome.definition = { zh: '家；家庭', en: 'home; household' }
  kasoHome.registers = ['口语']
  kasoHome.tags = ['引申']
  kaso.senses.push(kasoHome)
  kaso.notes = '最常用的名词之一。'
  kaso.images.push({ id: newId(), dataUrl: svgImage('kaso', '#0e9f8a'), caption: '房子' })
  kaso.pronunciations[rom.id] = { ipa: 'ˈka.so', irregular: true }
  const nol = lex.get('nöl')!
  nol.dialectIds = [stdDialect.id, northDialect.id]
  const nolNorth = createSense()
  nolNorth.definition = { zh: '白天（北方话）', en: 'daytime (Northern)' }
  nolNorth.dialectIds = [northDialect.id]
  nol.senses.push(nolNorth)
  nol.images.push({ id: newId(), dataUrl: svgImage('nöl', '#d97706'), caption: '太阳' })
  // 同形兼类：kara 设成复合词类「形容词/名词」，两个义项各记自己的词类（跟词条不同的在词条卡里淡色标出）
  const kara = lex.get('kara')!
  kara.posId = AN.id
  kara.senses[0].posId = A.id
  const karaNoun = createSense()
  karaNoun.definition = { zh: '黑色', en: 'the colour black' }
  karaNoun.posId = N.id
  kara.senses.push(karaNoun)
  // 一个义项几个语域：词条卡里并排几个方框
  const dunarMortal = createSense()
  dunarMortal.definition = { zh: '人世；尘世', en: 'the mortal world' }
  dunarMortal.registers = ['文学', '宗教']
  lex.get('dünar')!.senses.push(dunarMortal)
  const rel = (a: string, kind: string, b: string): void => {
    lex.get(a)!.relations.push({ kind, lexemeId: lex.get(b)!.id })
  }
  rel('pelin', 'antonym', 'oru')
  rel('oru', 'antonym', 'pelin')
  rel('göl', 'related', 'teli')
  rel('kel-', 'antonym', 'git-')
  rel('kaso', 'related', 'dünar')
  // 关系种类可以自己写
  rel('göl', '押韵', 'nöl')
  rel('nöl', '押韵', 'göl')
  // 派生词、复合词、借词：三种词源
  const kasolu = createLexeme(L.id, 'kasolu')
  kasolu.posId = N.id
  kasolu.senses[0].definition = { zh: '房主', en: 'householder' }
  kasolu.tags = ['人', '派生']
  kasolu.features[harmony.id] = value(harmony, 'B')
  kasolu.stems = { 词干: 'kasolu' }
  kasolu.etymology = {
    type: 'derivation',
    sources: [
      { kind: 'lexeme', id: kaso.id },
      { kind: 'morpheme', id: AGT.id }
    ],
    stages: [],
    notes: ''
  }
  kaso.relations.push({ kind: 'derivation', lexemeId: kasolu.id })
  p.lexemes.push(kasolu)
  lex.set('kasolu', kasolu)
  // 对重音影响：代词、小品词把词类交给重音规则（罗马化与「书面语 → 口语」里写着 <代词|小品词> 0，不重读）
  for (const w of ['men', 'sen', 'o', 'biz', 've', 'mü'])
    lex.get(w)!.stress = { affects: true, passPos: true, passSpecial: false, special: 1 }
  const telikaso = createLexeme(L.id, 'telikaso')
  telikaso.posId = N.id
  telikaso.senses[0].definition = { zh: '磨坊（字面：水屋）', en: 'mill (lit. water-house)' }
  telikaso.tags = ['复合', '建筑']
  telikaso.features[harmony.id] = value(harmony, 'B')
  telikaso.stems = { 词干: 'telikaso' }
  telikaso.etymology = {
    type: 'compound',
    sources: [
      { kind: 'lexeme', id: lex.get('teli')!.id },
      { kind: 'lexeme', id: kaso.id }
    ],
    stages: [{ id: newId(), form: 'teli-kaso', type: '', notes: '早期仍分写' }],
    notes: ''
  }
  // 复合词的重音落在后一个成分上：倒数第二个音节 ka
  telikaso.stress = { affects: true, passPos: false, passSpecial: true, special: -2 }
  telikaso.notes = '重音特殊，落在 ka 上（勾了「对重音影响 → 传递特殊重音」，倒数第 2 个音节）。'
  p.lexemes.push(telikaso)
  const sawa = createLexeme(L.id, 'sawa')
  sawa.posId = N.id
  sawa.senses[0].definition = { zh: '井（借词）', en: 'well (loan)' }
  sawa.tags = ['借词']
  sawa.features[harmony.id] = value(harmony, 'B')
  sawa.stems = { 词干: 'sawa' }
  sawa.etymology = {
    type: 'borrowing',
    sources: [{ kind: 'external', language: 'Tsahun', form: 'tsa55-wa55', meaning: '水-房子' }],
    stages: [{ id: newId(), form: 'tsawa', type: '', notes: '借入时丢了声调' }],
    notes: '自定义来源里带连字符的形式，关系图会拆成两个节点。'
  }
  p.lexemes.push(sawa)
  // 自定义词源类别：不在内置列表里就直接写字；中间态也可以有自己的类别
  const bilkaso = createLexeme(L.id, 'bilkaso')
  bilkaso.posId = N.id
  bilkaso.senses[0].definition = {
    zh: '学堂（仿 Tsahun 的「学-房子」）',
    en: 'school (calqued on Tsahun “learn-house”)'
  }
  bilkaso.tags = ['复合', '建筑']
  bilkaso.features[harmony.id] = value(harmony, 'B')
  bilkaso.stems = { 词干: 'bilkaso' }
  bilkaso.etymology = {
    type: '仿译',
    sources: [{ kind: 'external', language: 'Tsahun', form: 'hok33-wa55', meaning: '学-房子' }],
    stages: [{ id: newId(), form: 'bil-kaso', type: 'compound', notes: '先照字面拼成复合词' }],
    notes: '类别写的是「仿译」，内置列表里没有，词条卡原样显示。'
  }
  p.lexemes.push(bilkaso)
  // 故意没写释义：词库里标红，底栏右边的问题统计里点得到它
  const vesa = createLexeme(L.id, 'vesa')
  vesa.posId = N.id
  vesa.tags = ['待补']
  vesa.features[harmony.id] = value(harmony, 'B')
  vesa.stems = { 词干: 'vesa' }
  p.lexemes.push(vesa)
  // 祖语也有词条：现代词的来源指向它，关系图里可以跨语言跳
  const pKasu = createLexeme(P.id, 'kasu')
  pKasu.posId = N.id
  pKasu.senses[0].definition = { zh: '房子（祖语）', en: 'house (proto)' }
  pKasu.etymology = {
    type: 'root',
    sources: [{ kind: 'morpheme', id: protoRoots.get('kasu')!.id }],
    stages: [],
    notes: ''
  }
  p.lexemes.push(pKasu)
  kaso.etymology.sources.unshift({ kind: 'lexeme', id: pKasu.id })

  // ── 音变规则集 ──
  const harmonyRs = createRuleSet(
    '元音和谐',
    [
      '; 后缀里的大写 A / U / I 是原音位，按词内最后一个元音的前后性实现；',
      '; Ŭ 是连接元音，词干以元音结尾时脱落；语素界写 ¢，最后删掉',
      'C=ptkbdgmnszvrljw',
      'V=aeiouöü',
      '{Back}=a o u',
      '{Front}=e ö ü',
      '-* 底层',
      'A > e / {Front}[^aeouöü]*_',
      'A > a / _',
      'U > ü / {Front}[^aeouöü]*_',
      'U > u / _',
      'I > i / _',
      'Ŭ > / V¢_',
      'Ŭ > ü / {Front}[^aeouöü]*_',
      'Ŭ > u / _',
      '¢ > / _',
      '; 此处的大写符号已转换成拼写，下一行记录结果',
      '-* 表层'
    ].join('\n')
  )
  harmonyRs.notes = '构形流水线里「音变」那一步引用它：先拼上原音位后缀，再由这里实现。'
  harmonyRs.testWords = 'kaso¢lAr¢Ŭm\nnöl¢dA\nilen¢lAr¢kA\nsör¢mA¢dU¢Ŭm\nkel¢dU¢sAn\nteli¢Ŭm'
  harmonyRs.stageLanguages = { 底层: L.id, 表层: L.id }
  p.ruleSets.push(harmonyRs)
  const protoRs = createRuleSet(
    'Proto → Aelith',
    [
      '; 祖语到现代语：词尾 u 降为 o（k、g 后面不降，两个排除）；词尾闭音节里的 o 前化为 ö；',
      '; θ 在词首变 t、在别处变 s（满足 / 不满足环境两路写成一条）',
      'th|θ',
      'C=ptkbdgmnsvrljwθ',
      'V=aeiouöü',
      '-* 祖语',
      'u > o / _# - k_ , g_',
      '-* 古典期',
      'o > ö / _C#',
      'θ > t?s / #_',
      '-* 现代语'
    ].join('\n')
  )
  protoRs.notes = '「整库演化」用它把祖语的语素表整体推到 Aelith 词库。'
  protoRs.testWords = 'kasu\nteli\nnol\nkel\nsor\nkara\nθura\nmetha\ntaku\nilen'
  protoRs.stageLanguages = { 祖语: P.id, 古典期: L.id, 现代语: L.id }
  protoRs.stageLanguageStages = { 古典期: L.stages[0].id, 现代语: L.stages[1].id }
  p.ruleSets.push(protoRs)
  // 姊妹语 Merun：同一个祖语词根走了另一套音变，词库里 kaso 与 hasu、teli 与 tel 点「对比」就能并排看
  const merunRs = createRuleSet(
    'Proto → Merun',
    [
      '; 祖语到姊妹语 Merun：词首的 k 弱化成 h；辅音后面的词尾 i 脱落',
      'C=ptkbdgmnsvrljwh',
      'V=aeiou',
      '-* 祖语',
      'k > h / #_',
      'i > / C_#',
      '-* 现代语'
    ].join('\n')
  )
  merunRs.notes = '跟「Proto → Aelith」从同一个祖语出发，推到姊妹语 Merun。'
  merunRs.testWords = 'kasu\nteli\nkara\nnol\nilen\nkel'
  merunRs.stageLanguages = { 祖语: P.id, 现代语: S.id }
  p.ruleSets.push(merunRs)
  // 书面语到口语：特征定义、重音规则、音节边界 σ 各用一次，测试台里看得到重音记号
  const spokenRs = createRuleSet(
    '书面语 → 口语',
    [
      '; 演示：特征 [+浊]、重音规则 ˈ =、音节边界 σ（几条音变都是编的）',
      '[+浊] = b d g z v',
      '[-浊] = p t k s f',
      '; 重音：词条标了特殊重音的按它，代词、小品词不重读，其余首音节',
      'ˈ = @ , <代词|小品词> 0 , 1',
      '-* 书面语',
      '; 音节末的浊辅音清化（词尾也算音节末）：biz → bis',
      '[+浊] > [-浊] / _σ',
      '; 不重读的 e 弱化成 ə：重读音节（ˈ 开头那个）里的不动',
      'e > ə / σ(C)(C)_ - ˈ(C)(C)_',
      '; 特征从定义这一行起有效：鼻音在同一个音节里时 a 鼻化',
      '[+鼻音] = m n ng',
      'a > ã / _[+鼻音]σ',
      '; 两个音并成一个：元音之间的 t、d 都闪成 r。右边的 r 照写两遍，按位置一一对应',
      '{齿塞}=t d',
      '{闪音}=r r',
      '[t d] > [r.r] / V_V',
      '-* 口语'
    ].join('\n')
  )
  spokenRs.notes =
    '测试台的每一列都带着 ˈ：到重音规则那一行时标上，之后的规则照常跨过它匹配。敲的词对上词库里勾了「对重音影响」的词条时带上它的词类与特殊重音：biz、sen 是代词，不重读，e 也跟着弱化；telikaso 重读 ka。kasoda 里元音之间的 d 闪成 r。'
  spokenRs.testWords = 'biz\nsen\nsepe\nvene\nilen\nsörmek\ntelikaso\nkamsa\nkasoda'
  spokenRs.stageLanguages = { 书面语: L.id, 口语: L.id }
  p.ruleSets.push(spokenRs)
  const merunWords: [string, PartOfSpeech, string, string, string][] = [
    ['hasu', N, '帐篷', 'tent', 'kasu'],
    ['tel', N, '雨', 'rain', 'teli'],
    ['hara', A, '夜里的，黑暗的', 'nightly, dark', 'kara'],
    ['nol', N, '白天', 'daytime', 'nol'],
    ['ilen', N, '孩子', 'child', 'ilen'],
    ['hel-', V, '去', 'go', 'kel']
  ]
  for (const [lemma, ps, zh, en, proto] of merunWords) {
    const lx = createLexeme(S.id, lemma)
    lx.posId = ps.id
    lx.senses[0].definition = { zh, en }
    lx.stems = { 词干: lemma.replace(/-$/, '') }
    lx.etymology = {
      type: 'soundChange',
      sources: [{ kind: 'morpheme', id: protoRoots.get(proto)!.id }],
      stages: [{ id: newId(), form: '*' + proto, type: '', notes: '祖语形' }],
      notes: '经规则集「Proto → Merun」推出'
    }
    if (lemma === 'hara') {
      lx.stress = { affects: true, passPos: false, passSpecial: true, special: 1 }
      lx.notes = '重音例外，落在第一个音节（勾了「对重音影响 → 传递特殊重音」）。'
    }
    p.lexemes.push(lx)
  }

  // ── 构形：流水线的八种步骤各露一次脸 ──
  const sca = (): MorphStep =>
    step('sca', { ruleSetId: harmonyRs.id, fromStage: '底层', toStage: '表层' })
  const nounP = paradigm(p, '名词', 'noun', [num, kase])
  // 与格按词条的「性」只换一个字母：阴性 -gA（silaga），其余 -kA（kasoka）
  const caseSuffix: Record<string, string> = {
    NOM: '',
    ACC: '¢Ŭm',
    LOC: '¢dA',
    DAT: '¢{阴:g|k}A'
  }
  const plNomKey = `${value(num, 'PL')}|${value(kase, 'NOM')}`
  for (const n of num.values)
    for (const k of kase.values) {
      const steps: MorphStep[] = []
      // 复数的宾格、位格继承「复数.主格」推出来的形式（kasolar），只接格后缀；
      // 与格自己拼复数：复数标记在与格前是 -lAn（语素的异体形按维度取值挑）
      const inherit = n.abbr === 'PL' && (k.abbr === 'ACC' || k.abbr === 'LOC')
      if (n.abbr === 'PL' && !inherit) steps.push(step('suffix', { text: '@-lAr' }))
      if (caseSuffix[k.abbr]) steps.push(step('suffix', { text: caseSuffix[k.abbr] }))
      steps.push(sca())
      const g = pipeline('词干', ...steps)
      if (inherit && g.kind === 'pipeline') g.base = { paradigmId: null, slotKey: plNomKey }
      // 位格勾了「影响发音」：口语里词尾 -da / -de 的 d 在元音之间读成 ð
      if (k.abbr === 'LOC' && g.kind === 'pipeline')
        g.pron = {
          on: true,
          from: 'form',
          steps: [step('adjust', { text: 'd > ð / V_V' })]
        }
      nounP.generators[`${n.id}|${k.id}`] = g
    }
  N.paradigmId = nounP.id

  // 动词：变体「口语」把第一人称的 -Ŭm 换成 -Ŭ；否定现在第三人称用迂说法，屏蔽掉
  const spoken = { id: newId(), name: '口语' }
  const verbP = paradigm(p, '动词（变位法一）', 'verb (conjugation I)', [polarity, tense, person], {
    variants: [spoken]
  })
  // 没选变体时那一套也可以改名（默认叫「通用」）
  verbP.baseVariantName = '书面'
  const personSuffix: Record<string, string> = { '1': '¢Ŭm', '2': '¢sAn', '3': '' }
  for (const po of polarity.values)
    for (const te of tense.values)
      for (const pe of person.values) {
        const key = `${po.id}|${te.id}|${pe.id}`
        const base: MorphStep[] = []
        if (po.abbr === 'NEG') base.push(step('suffix', { text: '¢mA' }))
        if (te.abbr === 'PST') base.push(step('suffix', { text: '¢dU' }))
        const tail = personSuffix[pe.abbr]
        // 第三人称没有人称后缀：这一格干脆不写，让它接着「极性-时」两个维度的槽位往下变（简洁模式）
        if (!tail) {
          verbP.generators[`${po.id}|${te.id}`] = pipeline('词干', ...base, sca())
          continue
        }
        verbP.generators[key] = pipeline('词干', ...base, step('suffix', { text: tail }), sca())
        if (pe.abbr === '1')
          verbP.generators[`${key}#${spoken.id}`] = pipeline(
            '词干',
            ...base,
            step('suffix', { text: '¢Ŭ' }),
            sca()
          )
      }
  verbP.disabledSlots = [`${value(polarity, 'NEG')}|${value(tense, 'PRS')}|${value(person, '3')}`]
  V.paradigmId = verbP.id
  lex.get('kel-')!.paradigmVariantId = spoken.id

  // 不规则动词：继承上面的动词构形，只覆盖过去时（改用「过去词干」）
  const irregVerbP = paradigm(p, '动词（不规则）', 'verb (irregular)', [polarity, tense, person], {
    inheritsFrom: verbP.id
  })
  for (const po of polarity.values)
    for (const pe of person.values) {
      const key = `${po.id}|${value(tense, 'PST')}|${pe.id}`
      const steps: MorphStep[] = []
      if (po.abbr === 'NEG') steps.push(step('suffix', { text: '¢mA' }))
      const tail = personSuffix[pe.abbr]
      if (tail) steps.push(step('suffix', { text: tail }))
      steps.push(sca())
      irregVerbP.generators[key] = pipeline('过去词干', ...steps)
    }
  const ol = lex.get('ol-')!
  ol.paradigmId = irregVerbP.id
  ol.stems = { 词干: 'ol', 过去词干: 'oldu' }
  ol.notes = '过去时不规则：另有「过去词干」oldu，由继承的构形「动词（不规则）」接手。'

  // 变位法二：继承变位法一，只把过去时换成 -tI。「动词」这个词类同时绑着三个构形——
  // 默认变位法一，另外可选变位法二与不规则；tur-、sal- 在词条的构形下拉里挑了变位法二
  const conj2P = paradigm(
    p,
    '动词（变位法二）',
    'verb (conjugation II)',
    [polarity, tense, person],
    { inheritsFrom: verbP.id }
  )
  conj2P.disabledSlots = [...verbP.disabledSlots]
  for (const po of polarity.values)
    for (const pe of person.values) {
      const key = `${po.id}|${value(tense, 'PST')}|${pe.id}`
      const steps: MorphStep[] = []
      if (po.abbr === 'NEG') steps.push(step('suffix', { text: '¢mA' }))
      steps.push(step('suffix', { text: '¢tI' }))
      const tail = personSuffix[pe.abbr]
      if (tail) steps.push(step('suffix', { text: tail }))
      steps.push(sca())
      conj2P.generators[key] = pipeline('词干', ...steps)
    }
  V.extraParadigmIds = [conj2P.id, irregVerbP.id]
  for (const w of ['tur-', 'sal-']) lex.get(w)!.paradigmId = conj2P.id

  // 形容词：一个维度演示前缀 / 环缀 / 中缀 / 模板 / 重叠 / 微调
  const adjP = paradigm(p, '形容词', 'adjective', [degree])
  adjP.generators[value(degree, 'POS')] = pipeline('词干')
  adjP.generators[value(degree, 'CMP')] = pipeline('词干', step('suffix', { text: '¢rA' }), sca())
  adjP.generators[value(degree, 'SUP')] = pipeline(
    '词干',
    step('circumfix', { text: 'en-', text2: '-ik' }),
    step('adjust', { text: '; 元音相撞时前一个脱落\nai > i\noi > i\nui > i\nei > i' })
  )
  adjP.generators[value(degree, 'INT')] = pipeline(
    '词干',
    step('reduplication', { scope: 'initial', length: 2 })
  )
  adjP.generators[value(degree, 'DIM')] = pipeline(
    '词干',
    step('infix', { text: '-in-', at: 'V1' })
  )
  adjP.generators[value(degree, 'ABS')] = pipeline('词干', step('pattern', { pattern: 'C1eC2iC3' }))
  adjP.generators[value(degree, 'PRIV')] = pipeline('词干', step('prefix', { text: '@PRIV' }))
  A.paradigmId = adjP.id

  // 代词：不规则，手填表
  const proP = paradigm(p, '代词', 'pronoun', [kase])
  for (const k of kase.values) proP.generators[k.id] = { kind: 'table' }
  PRO.paradigmId = proP.id
  lex.get('men')!.forms = {
    主格: { surface: 'men', derived: false, override: true, trace: [] },
    宾格: { surface: 'meni', derived: false, override: true, trace: [] },
    位格: { surface: 'mende', derived: false, override: true, trace: [] },
    与格: { surface: 'menke', derived: false, override: true, trace: [] }
  }
  lex.get('sen')!.forms = {
    主格: { surface: 'sen', derived: false, override: true, trace: [] },
    宾格: { surface: 'seni', derived: false, override: true, trace: [] },
    位格: { surface: 'sende', derived: false, override: true, trace: [] },
    与格: { surface: 'senke', derived: false, override: true, trace: [] }
  }
  lex.get('o')!.forms = {
    主格: { surface: 'o', derived: false, override: true, trace: [] },
    宾格: { surface: 'onu', derived: false, override: true, trace: [] },
    位格: { surface: 'onda', derived: false, override: true, trace: [] },
    与格: { surface: 'ona', derived: false, override: true, trace: [] }
  }
  lex.get('biz')!.forms = {
    主格: { surface: 'biz', derived: false, override: true, trace: [] },
    宾格: { surface: 'bizi', derived: false, override: true, trace: [] },
    位格: { surface: 'bizde', derived: false, override: true, trace: [] },
    与格: { surface: 'bizke', derived: false, override: true, trace: [] }
  }
  // 作用于所有词的构形：小品词 ve「和」后面，下一个词词首的清塞音浊化（tovar → dovar）。
  // 不往词条里写形式；语料分词时拿它反推，dovar 认成 tovar「朋友」。
  // 「微调」里现写一对音类：写在这一步的定义对这一步的每条规则都有效
  const sandhi = category(p, '连读', 'sandhi', [['浊化', 'voicing', 'VOI']])
  const sandhiP = paradigm(p, '连读浊化', 'sandhi voicing', [sandhi], {
    appliesToAll: true,
    appliesToLanguageId: L.id
  })
  sandhiP.generators[value(sandhi, 'VOI')] = pipeline(
    '',
    step('adjust', {
      text: [
        '; 两个音类在这一步里现写，按位置一一对应：p → b、t → d、k → g',
        '{清塞}=p t k',
        '{浊塞}=b d g',
        '{清塞} > {浊塞} / #_'
      ].join('\n')
    })
  )
  // 构形套构形：「动名词」先加 -mAk，再把整个形式套进「名词」构形单数的同一个格（sörmek、sörmekde……）；
  // sör- 除了动词的变位，另外加了这个构形——一个词条用几个构形
  const gerundP = paradigm(p, '动名词', 'gerund', [kase])
  for (const k of kase.values)
    gerundP.generators[k.id] = pipeline(
      '词干',
      step('suffix', { text: '¢mAk' }),
      step('paradigm', {
        paradigmId: nounP.id,
        slotKey: `${value(num, 'SG')}|${k.id}`,
        variantId: null
      })
    )
  const sor = lex.get('sör-')!
  sor.extraParadigms = [{ paradigmId: gerundP.id, variantId: null }]
  console.log(`  Aelith 推导屈折形 ${deriveAll(p, L)} 个`)
  // 从构形生成的词条：sör- 的动名词主格生成成名词「看；眼光」，词源（派生 ← sör-）和关系按构形填好
  const sormek = createDerivedLexeme({
    languageId: L.id,
    lemma: sor.forms['主格'].surface,
    base: sor,
    paradigmName: '动名词',
    slotLabel: '主格',
    posId: N.id,
    definitions: { zh: '看；眼光', en: 'seeing; sight' },
    tags: ['感知']
  })
  p.lexemes.push(sormek)
  canonicalizeSlotKeys(p)
  deriveLexemeForms(makeContext(p, L), sormek)

  // ── 文字：卢恩区做一套刻文 ──
  const runes = createScript('Aelith 刻文')
  runes.type = 'alphabet'
  runes.font.family = 'Segoe UI Historic'
  const pairs: [string, string, string][] = [
    ['a', 'ᚨ', 'ansuz'],
    ['e', 'ᛖ', 'ehwaz'],
    ['i', 'ᛁ', 'isaz'],
    ['o', 'ᛟ', 'othala'],
    ['u', 'ᚢ', 'uruz'],
    ['ö', 'ᛜ', 'ingwaz'],
    ['ü', 'ᛇ', 'eihwaz'],
    ['p', 'ᛈ', 'pertho'],
    ['t', 'ᛏ', 'tiwaz'],
    ['k', 'ᚲ', 'kaunan'],
    ['b', 'ᛒ', 'berkanan'],
    ['d', 'ᛞ', 'dagaz'],
    ['g', 'ᚷ', 'gebo'],
    ['m', 'ᛗ', 'mannaz'],
    ['n', 'ᚾ', 'naudiz'],
    ['ng', 'ᛝ', 'ingwaz variant'],
    ['s', 'ᛊ', 'sowilo'],
    ['v', 'ᚠ', 'fehu'],
    ['r', 'ᚱ', 'raido'],
    ['l', 'ᛚ', 'laguz'],
    ['j', 'ᛃ', 'jera'],
    ['w', 'ᚹ', 'wunjo'],
    ['z', 'ᛉ', 'algiz']
  ]
  runes.glyphs = pairs.map(([v, char, name]) => ({
    id: newId(),
    char,
    name,
    value: v,
    category: 'aeiouöü'.includes(v) ? 'vowel' : 'consonant',
    notes: ''
  }))
  // 手写的字形：刻文里没有句读，在手写板上画了一个菱形刻痕，转写值是句号（字符是自动分到的私用区码位）
  runes.glyphs.push({
    id: newId(),
    char: '\uF8FE',
    name: '刻痕句读',
    value: '.',
    category: 'punct',
    notes: '手写板上画的菱形刻痕，句末用',
    drawing: {
      advance: 700,
      strokes: [
        {
          width: 60,
          points: [
            [350, 440],
            [490, 300],
            [350, 160],
            [210, 300],
            [350, 440]
          ]
        }
      ]
    }
  })
  runes.glyphs.push({
    id: 'example-cross-ink',
    char: '\uF8FC',
    name: '交叠十字 · Cross',
    value: '',
    category: 'glyph',
    notes: '两条独立的同向轮廓 · Two overlapping contours',
    drawing: {
      advance: 1000,
      strokes: [],
      contours: [rectContour(150, 250, 850, 450), rectContour(400, 0, 600, 700)]
    }
  })
  runes.rules = ['; 双写辅音只刻一次（C1C1：同一个辅音写两遍）', 'C1C1 > C1', '@glyphs'].join('\n')
  runes.notes = '拉丁转写 → 卢恩区字符：规则先合并双辅音，再套字形表。'
  L.scripts.push(runes)
  kaso.scriptForms[runes.id] = 'ᚲᚨᛊᛟ'

  // ── 检视器模块：词库本身没有的内容自己加一块（「词库 → 词类与维度」最下面定义）──
  const culture = createCustomField({ zh: '文化注释', en: 'Cultural note' })
  culture.languageIds = [L.id]
  culture.aliases = ['culture', '文化']
  const runeVariants = createCustomField({ zh: '刻文异体', en: 'Rune variants' })
  runeVariants.kind = 'list'
  runeVariants.position = 'afterEtymology'
  runeVariants.scriptId = runes.id
  runeVariants.languageIds = [L.id]
  p.customFields.push(culture, runeVariants)
  kaso.custom = {
    [culture.id]: '盖新房时在门槛下埋一块湖边的石头（muk），盼房子像石头一样稳。',
    [runeVariants.id]: 'ᚲᚨᛊᛟ、ᚲᛊ'
  }
  nol.custom = {
    [culture.id]: '北方话把「太阳」引申成「白天」；问候语 nöl sen 字面是「太阳你」。'
  }
  lex.get('sepe')!.custom = { [runeVariants.id]: 'ᛊᛖᛈᛖ、ᛊᛈ' }

  // ── 语料 ──（原文里的标点照原样显示，不算词）
  const sentences: [string, string, string, string, string[]][] = [
    [
      'ilenler kasoda jatdu.',
      '孩子们在房子里睡了。',
      'The children slept in the house.',
      '语法书 · 名词的数与格',
      ['名词', '位格']
    ],
    ['men telim aldum', '我拿了水。', 'I took the water.', '语法书 · 宾格', ['宾格']],
    [
      'sen nölüm sördüsen mü?',
      '你看见我的太阳了吗？',
      'Did you see my sun?',
      '语法书 · 疑问',
      ['疑问']
    ],
    [
      'tovarum buraka verdü',
      '我的朋友给了面包。',
      'My friend gave bread.',
      '语法书 · 与格',
      ['与格']
    ],
    [
      'sepeler nölke kelmedü',
      '鸟儿们没有飞向太阳。',
      'The birds did not come to the sun.',
      '民歌',
      ['否定']
    ],
    [
      'kasolu ve ilen gölde',
      '房主和孩子在湖边。',
      'The householder and the child are at the lake.',
      '民歌',
      ['派生']
    ],
    [
      'ilen ve dovar gölde',
      '孩子和朋友在湖边。',
      'The child and the friend are at the lake.',
      '民歌',
      ['连读']
    ],
    ['Mira kasoda jatdu', 'Mira 在房子里睡了。', 'Mira slept in the house.', '民歌', ['人名']],
    [
      'ilenkasoda jatdu',
      '（他们）在孩子的房子里睡了。',
      'They slept in the children’s house.',
      '语法书 · 复合词连写',
      ['复合词', '位格']
    ]
  ]
  const sents: Sentence[] = []
  for (const [text, zh, en, source, tags] of sentences) {
    const s = createSentence(L.id)
    // 中英文示例文档都嵌入第一条例句，重新生成时保留它的引用。
    if (!sents.length) s.id = 'dc2ced82-8937-4d1c-9b2d-9b578cffac30'
    s.text = text
    s.translation = { zh, en }
    s.source = source
    s.tags = tags
    s.orthoTexts[academic.id] = text.replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    p.sentences.push(s)
    sents.push(s)
  }
  sents[0].extraLines.push({ label: '直译', text: '孩子-复数 房子-位格 睡-过去' })
  sents[0].notes = '教科书例句：数与格叠加在同一个词上。'
  // 例句可以手填文字写法（盖过按规则转写的）：这里在词之间加了卢恩分隔点
  sents[1].scriptForms[runes.id] = 'ᛗᛖᚾ᛫ᛏᛖᛚᛁᛗ᛫ᚨᛚᛞᚢᛗ'
  sents[6].notes = 'dovar 是 tovar 在 ve 后面浊化的样子，靠构形「连读浊化」反推认出来。'
  sents[7].notes =
    'Mira 是人名，词库里没有：悬浮时写明「没有找到」，可以在搜索框里指定一个词条，也可以留着不管。'
  sents[8].notes =
    'ilenkasoda 是 ilen（孩子）与 kaso 的位格 kasoda 连写，中间没写分隔符，自动切成 ilen-kasoda；拼了两个词干，确认之前标成猜测。'
  const badAe = analyzeAll(p, sents)
  kaso.senses[0].examples.push(sents[0].id)
  lex.get('ilen')!.senses[0].examples.push(sents[0].id, sents[5].id)
  lex.get('tovar')!.senses[0].examples.push(sents[3].id, sents[6].id)
  if (badAe) console.log(`  Aelith 语料里还有 ${badAe} 个词没认出来`)

  // ── 短语簿 ──
  const phrase = (
    cat: string,
    text: string,
    zh: string,
    en: string,
    variants: [string, string][] = [],
    tags: string[] = []
  ): void => {
    const x = createPhrase(L.id, cat)
    x.text = text
    x.translation = { zh, en }
    x.variants = variants.map(([t, note]) => ({ text: t, note }))
    x.tags = tags
    p.phrasebook.push(x)
  }
  phrase(
    '问候',
    'nöl sen',
    '你好（字面：太阳你）',
    'hello (lit. sun you)',
    [['nöl', '熟人之间']],
    ['日常']
  )
  phrase('问候', 'jat oru', '晚安（字面：睡大）', 'good night', [], ['日常'])
  phrase('句式', 'kaso [名词]da', '在[名词]的房子里', 'at [noun]’s house', [], ['占位符'])
  phrase('旅行', 'sen kel mü', '你来吗？', 'Are you coming?', [['sen kelsen mü', '正式']], ['疑问'])
  const thanks = createPhrase(L.id, '礼貌')
  thanks.text = 'bil men'
  thanks.translation = { zh: '谢谢（字面：我知道）', en: 'thanks (lit. I know)' }
  thanks.pronunciations[rom.id] = { ipa: 'bil ˈmen', irregular: true }
  p.phrasebook.push(thanks)

  // ── 文档 ──
  const about = createDoc(null, '关于这个示例')
  about.css = applyDocumentTemplate(undefined, 'book')
  about.markdown = [
    '# 关于这个示例',
    '',
    '## 搜索项目字符',
    '',
    '按 Ctrl+I 打开字符面板，在搜索框里输入 ansuz 或 U+16A8，找到项目字符 ᚨ。核对它所属的语言和文字，点击即可插入。',
    '',
    '还可以在副本中先录入一条含有生词的例句，再到词库补充词条。把原句中的旧写法填进中间态，回到语料，查看自动补上的释义。',
    '',
    '## 试试查词与中间态',
    '',
    '选中此处的 velanuqa，在缺词卡上点「新增」并填写一个释义。试着在词源中添加一个中间态，再在语料中输入这个旧写法。合并同形词时，如果两条路径不同，可以先对照再保留。',
    '',
    '在 Aelith 的语料里输入 kasu，可找到词源中记有 *kasu 的现代词 kaso。',
    '',
    '在字符面板搜索 U+0348，试着给辅音加上紧音附标 ◌͈。',
    '',
    '## 试试文档、导出与录音',
    '',
    '打开「LaTeX 排版示例」，点击「分栏」查看源码和预览。用工具栏嵌入词条，找不到时可直接「新增并嵌入」。',
    '',
    '在语料列表中多选例句，尝试合并导出或按例句打包为 ZIP。在「设置 → 项目设置 → 导出 → 田野调查速查表」中核对例句，导出 Excel 工作簿。',
    '',
    '如需朗读自己的录音，在「设置 → MCP与插件」启用「发声支持」，再到词库录入界面附加本地音频。示例工程没有预置录音。',
    '',
    '## 用键盘练习和为音位命名',
    '',
    '在首页打开「Sage 拼词」或「猜词」并选择此示例。输入字母，按 Backspace 撤回，按 Enter 检查。填字时可点击线索，按空格切换交叉格的方向。',
    '',
    '在「音系 → 音位」选中一个符号，查看它的自动名称。点击铅笔可自定义音位名称，也可恢复自动识别。没有识别出的符号可以直接命名。',
    '',
    '## 从文件夹打开记录',
    '',
    '打开「文档」，把右侧文件夹视图中的一页拖到左侧正文区，即可打开这页。语料和短语也可以这样打开。拖到目录树仍然是移动记录。',
    '',
    '在「设置 → 通用设置」中选择「文件夹视图」。在右侧检视器切换图标视图和详细信息，对比调整前后的排列。',
    '',
    '## 试试音位和字符收藏',
    '',
    '在「音系 → 音位」手动输入 d，再从字符面板插入 ʱ。选中 dʱ，点击「按 IPA 表重新推断特征」，查看清浊、送气和气声。悬停「发音部位」和「齿龈」可查看原文 place 和 alveolar。自定义音位若列在「其他」，可拖到「元音」或「辅音」。',
    '',
    '将鼠标移到 ʱ 或大写上标 ꟱ 上，点右上角的星标。关闭面板后按 Ctrl+I，便能在「收藏」中找到它们。',
    '',
    '## 用 MCP 读写这个示例',
    '',
    '在桌面版「设置 → MCP」连接客户端后，可以请 AI 列出文档，查找例句引用，再预演把两篇文档移到同一个文件夹。确认窗口会列出具体操作，点击「取消」不会写入。练习前可先另存为自己的副本。',
    '',
    '可先调用 project_info 和 list_collections 查看工程及数据类型，使用 preview_changes 检查批量修改，核对后再调用 apply_changes。',
    '',
    '在检视器打开「排版模板」，可预览六种版式。切到「文件夹」，按住 Ctrl 或 ⌘ 点击几项，或从空白处拖动框选，再点击「批量导出」。',
    '',
    '在「可视化」模式选中表格中的一个单元格，再点击工具栏的「表格」图标。试着居中或合并单元格，切换到「源代码」查看对应写法。',
    '',
    '[]{#demo-table}下面的表格包含公式[^1]和文字样式。[^side-1]',
    '',
    '[^1]: 选中工具栏中的「数学公式」，即可预览并插入公式。',
    '[^side-1]: 将鼠标停在脚注或旁注标记上可以预览全文，点击标记即可编辑。',
    '',
    '| 格式 | 示例 |',
    '| --- | :---: |',
    '| 数学公式 | $x^2 + y^2$ |',
    '| 背景色 | [ABC]{style="background-color:#fce6a8;color:#332708"} |',
    '',
    '文档工具栏里的「嵌入」可以插入下面这样的例句。也可用上标和下标试写 x^2^、a~1~。',
    '',
    `[[qon:sentence:${p.sentences[0].id}]]`,
    '',
    '在「文字」打开 Aelith 刻文，查看「交叠十字」的实心中心，再与「刻痕句读」中空的菱形对照。选择 kaso 进入词库编辑模式，可直接在文字写法框内核对字偶距。',
    '',
    '在「音变」打开「Proto → Aelith」的链图。用测试台里的 θura 和 metha 查 th（规则里写作 θ），可看到它在词首变 t、在其他位置变 s；反查 t，还能看到 teli 原有的 t。折叠古典期，比较祖语和现代语，再展开检查中间词形。',
    '',
    'HTML 文档「位格例句」引用了语料中的原句。打开例句后，可以从引用它的文档列表返回。',
    '',
    'Aelith 是虚构的黏着语，用来把千语集每个模块的功能摆一遍（数据都是编的，不对应任何真实语言）：',
    '',
    '在「元音和谐」里，大写 A 是等待替换的符号。选中一条规则，点击「新增行间注释」可在规则后记录说明。',
    '',
    '- **语言**：语系树（「Ael 语系」节点下 Proto-Aelith → Aelith 与姊妹语 Merun；点语系节点看数量、音位对照、同源比例、对应词表）、Aelith 内部的两个历时阶段（古典 CAe → 现代 Ae，「Proto → Aelith」的阶段标记绑到它们）、方言、字母表',
    '- **音系**：音位与特征、由特征生成的音类、多合字母、两套正字法（罗马化转音标的最后一行 `ˈ = @ , <代词|小品词> 0 , 1` 是重音规则，转出来的音标带重音：telikaso 按词条标的特殊重音读 teliˈkaso，men、biz 这些代词不重读）、音节与重音、配列与造词；姊妹语 Merun 的「音节与韵律」用的是自定义重音规则 `@ , -2 / _CC , -1`，测试里输入 hasta、hasu 看重音落在哪，hara 在词条里标了特殊重音，重读第一个音节',
    '- **音类编辑**：在「音系 → 通用音类」点击卡片，修改后选择「完成」；「取消」不会把名称、成员或特征条件写入工程。删除后可点击通知里的「撤销」恢复。',
    '- **文字入门**：在「文字」中打开「附标与 RIME 迁移入门」，按内置步骤区分基字、附标和完整音节码表，并在试写框检查组合；也可查看已有 RIME `.dict.yaml` 码表应如何整理为映射。',
    '- **文字**：卢恩刻文、映射规则、手填的文字写法；「刻痕句读」是在手写板上画的字（打开它点「改手写」，用橡皮在菱形的一条边上擦出缺口，再点撤销复原）',
    '- **音变**：四套规则集（元音和谐、Proto → Aelith、Proto → Merun、书面语 → 口语），阶段绑定语言，测试台词表；「Proto → Aelith」里有满足 / 不满足环境两路的规则（`θ > t?s / #_`：词首变 t、别处变 s）和带两个排除的规则（`u > o / _# - k_ , g_`），整库演化推出来的正是词库里的 kaso、nöl、sör-；「书面语 → 口语」演示特征（`[+浊] = b d g z v`，规则里写 `[+浊] > [-浊] / _σ`）、重音规则（`ˈ = @ , <代词|小品词> 0 , 1`，测试台每一列都带着 ˈ；biz、sen 是代词不重读，telikaso 重读 ka）、音节边界 σ（不重读的 e 弱化：`e > ə / σ(C)(C)_ - ˈ(C)(C)_`，sen → sən）和应急音类中的位置对应（`[t d] > [r.r] / V_V`：元音之间的 t、d 都闪成 r，kasoda → ˈkasora；左侧空格分开候选，右侧圆点分开完整的对应写法，两个 r 各写一次）',
    '- **规则示例**：在「音变」选中一条规则，卡片优先从该语言的词库寻找会实际变化的词头或已存读音；没有匹配词时再尝试构造并核对示例，不会向词库写入候选。',
    '- **语素**：词根 / 前缀 / 后缀 / 中缀 / 环缀 / 附着词 / 小品词，异体形环境，词源；「对重音影响」：附着词 =mU 不重读，前缀 be- 算作形容词',
    '- **词库**：显示模式里 kaso、nöl 这些从祖语来的词，例句上方有一行历史形式（PAe kasu → CAe kaso → Ae kaso）；多义项、一个义项几个语域（dünar）、方言、标签、维度、复合词类与义项自己的词类（kara）、词干槽、词源链（词根 / 复合 / 派生 / 音变 / 借词 / 自己写的类别「仿译」）、自定义关系种类（押韵）、配图、手改发音、「对重音影响」（代词与小品词传递词性、telikaso 传递特殊重音）；sörmek 是从 sör- 的动名词「生成到词库」的，词源与关系都是自动填的；vesa 故意没写释义，词库里标红，底栏右边的问题统计点开能跳过去；kaso、nöl、sila 收了藏（列表左边的星星，顶上的星星按钮只看这几个），kaso 与 kel- 打了记号，单词前面带一个 *（符号在设置 → 基本信息里改）；词条卡里的屈折形写维度的 gloss 缩写（SG.NOM），鼠标停上去看全称',
    '- **关系图**：kaso 的关系图里按住空白处拖动画布，右键节点展开或收起；右上角「对比」把同一个词根 *kasu 的 kaso（Aelith）、hasu（Merun，意思变成帐篷）、kasolu、telikaso 并排：各自经过的音变、k : h 的语音对应、意思与构成的差别',
    '- **检视器模块**：「词类与维度」最下面定义的「文化注释」与「刻文异体」（用刻文的字体显示），打开 kaso、nöl、sepe 看',
    '- **构形**：流水线的八种步骤（前缀、后缀、中缀、环缀、音变、模板、重叠、微调）、变体（基础那套改名叫「书面」）、继承、屏蔽槽位、手填表、作用于所有词的「连读浊化」（ve 后面 tovar → dovar；「微调」这一步里现写了一对音类 `{清塞}=p t k`、`{浊塞}=b d g`，按位置对应）、一个词类绑几个构形（「动词」默认变位法一，tur-、sal- 在词条里挑了变位法二，ol- 用不规则）、按条件换字母（名词与格只写一条 ¢{阴:g|k}A：阴性的 sila、vene 是 silaga、venege，其余是 kasoka 这样）、构形套构形（「动名词」加 -mAk 之后套进「名词」的格：sörmek、sörmekde）、一个词条几个构形（sör- 既变位又有动名词）、槽位继承（名词复数的宾格、位格从「复数.主格」kasolar 接着加格后缀）、按维度取值挑异体形（复数标记在与格前是 -lAn：kasolanka）、简洁模式的槽位继承（动词第三人称那几格不写，接着「极性-时」两个维度的槽位往下变）、影响发音（位格另写了发音流水线，元音之间的 d 读 ð：kasoda 读 ˈkasoða）、复制粘贴槽位和整套变体、双击槽位名把写错的写法挪到别的槽位；页签按词类分组；测试台切到「自由」随便写一个形式看它变成什么',
    '- **语料**：已 gloss 并确认的例句、其他正字法、手填的文字写法、自由行、出处与标签；dovar 靠「连读浊化」反推认出；ilenkasoda 是两个词连写再带格缀，没写分隔符也切得开；人名 Mira 故意没进词库，悬浮时是「没有找到」；原文里的句号、问号照原样显示，不算词；新增一句例句，点译文旁的「工作台」写「我知道你的朋友在房子里」，下面会浮出 men、bil-、sen、tovar、kaso 这些词，拖上去排好就能加进语料；点上面的某个词，附着台里挑数和格（kaso 挑位格就是 kasoda），泡泡里的「-(U)n 你的」拖到 tovar 上就贴成 tovarun；译文中的「在房子里」会同时给出位格语素 -dA（释义「在…里」）和 kaso（房子）。可在 kaso 的附着台选择位格得到 kasoda；在「词库中没有？直接输入」里写一个新词，挑它算作名词，就能按名词的构形变格。在工作台输入「和」并选择一个 ve。另一个 ve 来自另一条记录，会飞入候选区右上的垃圾桶；点击图标后可将它拖回待选区。',
    '- **短语**：分类、变体、发音、方括号占位符',
    '- **文档**：项目级与语言级页面，写 `[[kaso]]` 点到词库里的词；「Aelith 语法概要」那一页还写了 `[[语素:-lAr]]`、`[[音变:Proto → Aelith#现代语]]`、`[[构形:名词#单数.位格]]`——带前缀能链到语素、语言、文字、音变的某个阶段、构形的某一格（前缀中英文都认，工具条上的「插入链接」可以挑）',
    '- **设置**：导出模板、缩写表',
    '',
    '想看孤立语、声调、音节文字与竖排，请打开另一个示例 **Tsahun**。',
    '',
    '## 关系图：沿现有数据展开四层网络',
    '',
    '1. 在词库选择 [[kaso]]，打开「关系图」。在「图谱设置」把「展开深度」从 1 调到 4；继续查看 [[telikaso]]、[[teli]]、Proto-Aelith 的 teli 语素与 Pre-Aelith 的自定义来源 *telie。它们来自示例里原有的词源与复合关系，没有为图谱添加新词。',
    '2. 这段可验证的邻域路径是 `kaso → telikaso ← teli（Aelith 词条）← teli（Proto-Aelith 语素）← *telie（Pre-Aelith 来源）`。箭头跟随各条来源记录，查看连线标签可以分清组成、来源与中间态。',
    '3. 开关「显示节点间的交叉连线」：关闭时查看展开树，打开时再看当前节点之间的其他关系。也可以把深度调回 1，比较同一中心的范围变化。',
    '4. 拖动 teli 节点后它会固定；按住 Shift 点选可成组拖动。右键选择「取消固定」，或使用「清除固定位置」让节点重新参与布局。调整中心引力、节点斥力、连线拉力或连线长度，观察其余节点如何变化。',
    '5. 试试「圆点」「信息卡」与节点／标签大小。新增颜色组，字段选「标签」、值选「建筑」，可观察 telikaso 的配色；颜色组从上到下第一个启用且匹配的生效，只着色，不隐藏词条。图谱设置按项目保存在本机。',
    '',
    '## 词库：字母跳转与词尾排序',
    '',
    '1. 在词库切到 Aelith，清除搜索与其他列的筛选。打开「单词」表头的漏斗：勾选框决定哪些字母分组显示，字母文字是独立的跳转按钮。点击 k 会滚到当前列表中第一个 k 分组的词，不会改勾选。',
    '2. 勾选全选／全不选旁的「按尾字母排序」，再点击 o 分组。已有的 kaso 与 telikaso 都以 o 结尾，可以在同一个词尾分组中查看；比较顺序从词尾开始，词形本身不改写。',
    '3. 取消 o 的勾选后，o 的跳转按钮会禁用；仍可用旁边的勾选框恢复它。取消「按尾字母排序」回到首字母导航；不同模式的勾选分别保留。'
  ].join('\n')
  const grammar = createDoc(L.id, 'Aelith 语法概要')
  about.markdown = about.markdown.replace(
    '# 关于这个示例',
    `# 关于这个示例\n\n编辑时可单击链接跳转，按住 Alt 点击可放置光标。\n\n[跳到表格](#demo-table) · [阅读语法概要中的名词](qon-doc:${grammar.id}#nouns)`
  )
  grammar.markdown = [
    '# Aelith 语法概要',
    '',
    '## 音系',
    '- 七个元音分前后两组：a o u / e ö ü，i 中性。',
    '- 后缀里的 A / U 按词内最后一个元音实现（见 [[音变:元音和谐]]）。',
    '- 从祖语来的那条链：[[音变:Proto → Aelith#现代语]]；刻文写法见 [[文字:Aelith 刻文]]，姊妹语见 [[语言:Merun]]。',
    '',
    '## 名词 {#nouns}',
    `词根-数-格：复数 [[语素:-lAr]]，宾格 [[qon:morpheme:${accusative.id}]]，位格 [[morpheme:-dA]]，与格 [[语素:-kA]]；阴性名词（[[sila]]、[[vene]]）的与格是 -gA，构形里只写一条 ¢{阴:g|k}A。整套变格见 [[构形:名词]]，单数位格那一格是 [[构形:名词#单数.位格|名词 · 单数位格]]。`,
    '',
    '| | 单数 | 复数 |',
    '|---|---|---|',
    '| 主格 | [[kaso]] | kasolar |',
    '| 位格 | kasoda | kasolarda |',
    '',
    '## 动词',
    '词根-否定-时-人称：`sör-me-dü-m` 我没看见。第三人称零标记，否定现在第三人称用迂说法（构形里已屏蔽）。',
    '',
    '两种变位法：变位法一过去时 -dU（sördüm），变位法二过去时 -tI（tur- → turtim、sal- → saltim）。',
    '',
    '## 疑问',
    '句末附着词 =mU：`sen kelsen mü`。',
    '',
    '## 连读',
    '小品词 ve 后面，下一个词词首的 p t k 浊化：`ilen ve dovar`（[[tovar]]「朋友」）。构形页的「连读浊化」作用于所有词，语料分词时反推回原形。'
  ].join('\n')
  const protoDoc = createDoc(P.id, '祖语拟构说明')
  protoDoc.markdown =
    '# 祖语拟构说明\n\n词根表在「语素」页；「音变 → Proto → Aelith」给出到现代语的规则，用「整库演化」可以整表推导：词尾 u 降为 o（*kasu → kaso，k、g 后面不降），词尾闭音节的 o 前化为 ö（*nol → nöl、*sor → sör-），θ 在词首变 t、在别处变 s（*θura → tura）。'
  const locative = createDoc(L.id, '位格例句')
  locative.format = 'html'
  locative.markdown =
    '<h1>位格例句</h1>\n<p>[[例句:ilenler kasoda jatdu.]]</p>\n<p>孩子们在房子里睡了。点击这条例句可打开语料，从语料的文档引用列表也能回到这里。</p>'
  p.docs.push(about, grammar, protoDoc, locative)

  // ── 缩写表、导出模板、默认列 ──
  abbrs(p, [
    ['SG', '单数', 'singular'],
    ['PL', '复数', 'plural'],
    ['NOM', '主格', 'nominative'],
    ['ACC', '宾格', 'accusative'],
    ['LOC', '位格', 'locative'],
    ['DAT', '与格', 'dative'],
    ['1', '第一人称', 'first person'],
    ['2', '第二人称', 'second person'],
    ['3', '第三人称', 'third person'],
    ['PRS', '现在', 'present'],
    ['PST', '过去', 'past'],
    ['NEG', '否定', 'negative'],
    ['POSS', '领属', 'possessive'],
    ['Q', '疑问', 'question'],
    ['AGT', '施事名词化', 'agent nominalizer'],
    ['DIM', '小称', 'diminutive'],
    ['SUP', '最高级', 'superlative'],
    ['PRIV', '无…的', 'privative'],
    ['VOI', '连读浊化', 'sandhi voicing'],
    ['M', '阳性', 'masculine'],
    ['F', '阴性', 'feminine']
  ])
  p.settings.exportTemplates.push(
    {
      id: newId(),
      name: '四行 gloss',
      kind: 'gloss',
      template:
        '{{text}}\n{{#tokens}}{{sep}}{{morphs}}{{/tokens}}\n{{#tokens}}{{sep}}{{gloss}}{{/tokens}}\n‘{{translation}}’（{{source}}）'
    },
    {
      id: newId(),
      name: '简明词条',
      kind: 'entry',
      template: '**{{lemma}}** /{{ipa}}/ {{pos}} — {{definition}}'
    }
  )
  p.settings.lexiconColumns = ['pos', 'def:zh', 'def:en', 'tags']
  // 自动标音：词库里的发音按罗马化推出来，勾了「对重音影响」的词带着词类与特殊重音
  derivePronunciationsOf(p, L)
  save('Aelith.laim.json', p)
}

// ───────────────────────── Tsahun：孤立声调语 ─────────────────────────
function makeTsahun(): void {
  const p = createProject({
    name: 'Tsahun',
    template: 'blank',
    appVersion: '0.9.0',
    uiLocale: 'zh'
  })
  p.meta.author = '千语集示例'
  p.meta.description =
    '孤立声调语示例（虚构）：单音节、五声调、双正字法、音节文字的拼合与竖排、重叠构形、手填表、已 gloss 的语料。'
  const L = p.languages[0]
  L.abbr = 'ts'
  L.color = '#d97706'
  L.notes =
    '孤立声调语：单音节词，五个声调，无屈折，语法靠语序与小品词。罗马化用数字标调，另有西里尔正字法；音节文字不写声调。'
  L.alphabet = 'a e i o u p t k ts m n ng s h l w j'.split(' ')
  L.dialects = [{ id: newId(), name: '河谷话', abbr: 'R' }]
  const rom = L.orthographies[0]
  rom.name = '罗马化'
  rom.rulesToIpa = [
    '; 连读变调：35 调后面还接着音节时读 33（叠词前一个音节），否则仍是 35——满足 / 不满足环境两路写成一条',
    '35 > ˧?˧˥ / _C , _V',
    '; 数字调 → 五度标调字母',
    '55 > ˥',
    '35 > ˧˥',
    '-( 数字调',
    '21 > ˨˩',
    '[51 33] > [˥˩.˧]',
    '-)'
  ].join('\n')
  rom.rulesFromIpa = ['˧˥ > 35', '˨˩ > 21', '˥˩ > 51', '˥ > 55', '˧ > 33'].join('\n')
  L.orthographies.push({
    id: newId(),
    name: '西里尔正字',
    font: '',
    direction: 'ltr',
    rulesToIpa: '',
    rulesFromIpa: [
      't͡s > ц',
      'ŋ > ң',
      'w > в',
      'j > й',
      'h > х',
      'k > к',
      'p > п',
      't > т',
      'm > м',
      'n > н',
      's > с',
      'l > л',
      'a > а',
      'i > и',
      'u > у',
      'e > е',
      'o > о',
      '˥ > ⁵⁵',
      '˧˥ > ³⁵',
      '˨˩ > ²¹',
      '˥˩ > ⁵¹',
      '˧ > ³³'
    ].join('\n'),
    isPrimary: false
  })
  const cyr = L.orthographies[1]
  L.phonemes = 'p t k t͡s m n ŋ s h l w j a i u e o'.split(' ').map((s) => ({
    id: newId(),
    symbol: s,
    features:
      s === 't͡s'
        ? {
            type: 'consonant',
            voice: 'voiceless',
            place: 'alveolar',
            manner: 'affricate',
            syllabic: 'no'
          }
        : inferFeatures(s),
    graphemes: {},
    notes: ''
  }))
  L.digraphs = [{ from: 'ng', to: 'ŋ' }]
  // 各音位在罗马化里怎么写：音节与韵律的测试按拼写输入时 ts、ng 各算一个音，构形的重叠也按它数
  for (const ph of L.phonemes)
    ph.graphemes[rom.id] = ph.symbol === 't͡s' ? 'ts' : ph.symbol === 'ŋ' ? 'ng' : ph.symbol
  syncPhonemeRules(L, rom, { initialize: true, activateAll: true })
  L.classes = [
    { id: newId(), name: 'C', members: 'p t k ts m n ng s h l w j'.split(' '), featureQuery: null },
    { id: newId(), name: 'V', members: 'a i u e o'.split(' '), featureQuery: null },
    { id: newId(), name: 'T', members: ['55', '35', '21', '51', '33'], featureQuery: null }
  ]
  L.syllable = { enabled: true, template: '(C)V(C)', strategy: 'template' }
  L.prosody = {
    type: 'tone',
    stressPosition: 'initial',
    rules: '连读变调：21 在 55 前读 35。',
    tones: [
      { id: newId(), name: '高平', letter: '˥', digits: '55' },
      { id: newId(), name: '升', letter: '˧˥', digits: '35' },
      { id: newId(), name: '低降', letter: '˨˩', digits: '21' },
      { id: newId(), name: '降', letter: '˥˩', digits: '51' },
      { id: newId(), name: '中平', letter: '˧', digits: '33' }
    ]
  }
  L.phonotactics = {
    onsets: 'p t k t͡s m n ŋ s h l w j kw'.split(' '),
    nuclei: 'a i u e o ai'.split(' '),
    codas: ['n', 'ŋ', 'm', 'k', 'p', 't'],
    illegal: ['ŋi'],
    weights: { k: 2, t: 2, a: 3, kw: 0.5 },
    minSyllables: 1,
    maxSyllables: 1
  }

  const N = pos(p, '名词', 'noun', 'n.')
  const V = pos(p, '动词', 'verb', 'v.')
  const A = pos(p, '形容词', 'adjective', 'adj.')
  const PRO = pos(p, '代词', 'pronoun', 'pron.')
  const PART = pos(p, '小品词', 'particle', 'part.')
  const NUM = pos(p, '数词', 'numeral', 'num.')
  N.stemSlots = [{ name: '词干', notes: '单音节词本身；重叠复数从这里起' }]
  const number = category(p, '数', 'number', [
    ['单数', 'singular', 'SG'],
    ['复数', 'plural', 'PL']
  ])
  const degree = category(p, '级', 'degree', [
    ['原级', 'positive', 'POS'],
    ['强调', 'intensive', 'INT']
  ])
  // 维度按词类限定
  number.posIds = [N.id, PRO.id]
  degree.posIds = [A.id]
  const words: [string, PartOfSpeech, string, string, string[]][] = [
    ['tsa55', N, '水', 'water', ['自然']],
    ['tsa21', N, '火', 'fire', ['自然']],
    ['lun35', N, '人', 'person', ['人']],
    ['wa55', N, '房子', 'house', ['建筑']],
    ['mek33', N, '山', 'mountain', ['自然']],
    ['sip51', N, '鱼', 'fish', ['动物', '食物']],
    ['nok21', N, '鸟', 'bird', ['动物']],
    ['hu35', N, '路', 'road', []],
    ['kwe51', V, '吃', 'eat', ['食物']],
    ['hem55', V, '看', 'see', ['感知']],
    ['lai33', V, '来', 'come', ['运动']],
    ['pun21', V, '去', 'go', ['运动']],
    ['tsun35', V, '住', 'live', []],
    ['jam55', V, '给', 'give', []],
    ['pak51', A, '大', 'big', ['尺寸']],
    ['sin35', A, '小', 'small', ['尺寸']],
    ['hok33', A, '红', 'red', ['颜色']],
    ['tsing55', A, '尖', 'sharp', ['形状']],
    // 同形词：跟上面的「红」同音同调，语料里按译文挑
    ['hok33', V, '学；学习', 'learn; study', ['认知']],
    ['ngo21', PRO, '我', 'I', []],
    ['ni33', PRO, '你', 'you', []],
    ['ta51', PRO, '他 / 她', 'he / she', []],
    ['ta33', PART, '完成体标记', 'perfective marker', []],
    ['lo21', PART, '疑问语气', 'question particle', []],
    ['ka55', PART, '领属连接', 'possessive linker', []],
    ['mo35', PART, '否定', 'negation', []],
    ['tui55', PART, '们（复数）', 'plural marker', []],
    ['it55', NUM, '一', 'one', ['数']],
    ['ni51', NUM, '二', 'two', ['数']],
    ['sam33', NUM, '三', 'three', ['数']]
  ]
  const lex = new Map<string, Lexeme>()
  for (const [lemma, ps, zh, en, tags] of words) {
    const lx = createLexeme(L.id, lemma)
    lx.posId = ps.id
    lx.senses[0].definition = { zh, en }
    lx.tags = tags
    lx.stems = { 词干: lemma }
    p.lexemes.push(lx)
    lex.set(lemma, lx)
  }
  // 同音节异调的最小对
  lex.get('tsa55')!.relations.push({ kind: 'related', lexemeId: lex.get('tsa21')!.id })
  lex.get('tsa21')!.relations.push({ kind: 'related', lexemeId: lex.get('tsa55')!.id })
  lex.get('pak51')!.relations.push({ kind: 'antonym', lexemeId: lex.get('sin35')!.id })
  lex.get('sin35')!.relations.push({ kind: 'antonym', lexemeId: lex.get('pak51')!.id })
  const hu = lex.get('hu35')!
  const huWay = createSense()
  huWay.definition = { zh: '方法；办法', en: 'way; method' }
  huWay.registers = ['书面', '正式']
  hu.senses.push(huWay)
  hu.notes = '「路」引申为「方法」。'
  const tsa = lex.get('tsa55')!
  tsa.images.push({ id: newId(), dataUrl: svgImage('tsa55', '#2563eb'), caption: '水' })
  tsa.dialectIds = [L.dialects[0].id]
  tsa.pronunciations[rom.id] = { ipa: 't͡saː˥', irregular: true }
  // 复合词与借词
  const well = createLexeme(L.id, 'tsa55wa55')
  well.posId = N.id
  well.senses[0].definition = { zh: '井（字面：水屋）', en: 'well (lit. water-house)' }
  well.tags = ['复合', '建筑']
  well.stems = { 词干: 'tsa55wa55' }
  well.etymology = {
    type: 'compound',
    sources: [
      { kind: 'lexeme', id: tsa.id },
      { kind: 'lexeme', id: lex.get('wa55')!.id }
    ],
    stages: [],
    notes: '复合词修饰语在前。'
  }
  p.lexemes.push(well)
  for (const n of ['it55', 'ni51', 'sam33']) {
    const lx = lex.get(n)!
    lx.etymology = {
      type: 'borrowing',
      sources: [
        {
          kind: 'external',
          language: '邻语',
          form: n.replace(/\d+$/, ''),
          meaning: lx.senses[0].definition.zh
        }
      ],
      stages: [],
      notes: '数词整套借入，声调按本语音系重配。'
    }
  }
  // 语素：小品词与量词
  for (const [form, gloss, zh, en] of [
    ['ta33', 'PFV', '完成体', 'perfective'],
    ['lo21', 'Q', '疑问', 'question'],
    ['ka55', 'POSS', '领属', 'possessive'],
    ['mo35', 'NEG', '否定', 'negation']
  ]) {
    const m = createMorpheme(L.id, 'particle')
    m.form = form
    m.gloss = gloss
    m.meaning = { zh, en }
    m.tags = ['小品词']
    if (form === 'ta33')
      m.etymology = {
        type: 'derivation',
        sources: [{ kind: 'lexeme', id: lex.get('ta51')!.id }],
        stages: [{ id: newId(), form: 'ta51', type: '', notes: '第三人称代词虚化，变调' }],
        notes: ''
      }
    p.morphemes.push(m)
  }
  const clf = createMorpheme(L.id, 'root')
  clf.form = 'lun35'
  clf.gloss = 'CLF'
  clf.meaning = { zh: '量词（人）', en: 'classifier (people)' }
  clf.tags = ['量词']
  clf.notes = '与名词 lun35「人」同形，用在数词之后。'
  p.morphemes.push(clf)

  // 构形：孤立语也有——名词复数整词重叠，形容词强调重叠首音节；代词手填表
  const nounP = paradigm(p, '名词（重叠复数）', 'noun (reduplicated plural)', [number])
  nounP.generators[value(number, 'SG')] = pipeline('词干')
  nounP.generators[value(number, 'PL')] = pipeline(
    '词干',
    step('reduplication', { scope: 'full', length: 1 })
  )
  N.paradigmId = nounP.id
  const adjP = paradigm(p, '形容词（强调）', 'adjective (intensive)', [degree])
  adjP.generators[value(degree, 'POS')] = pipeline('词干')
  adjP.generators[value(degree, 'INT')] = pipeline(
    '词干',
    step('reduplication', { scope: 'initial', length: 2 })
  )
  A.paradigmId = adjP.id
  // 代词复数：后面空一格接 tui55「们」。@tui55 在语素表里没有，就引用词库里的同名词条；
  // 推出来的 ngo21 tui55 带空格，语料里连着的两个词会并成一个认
  const proP = paradigm(p, '代词（后接 tui55）', 'pronoun (+ tui55)', [number])
  proP.generators[value(number, 'SG')] = pipeline('词干')
  proP.generators[value(number, 'PL')] = pipeline('词干', step('suffix', { text: ' @tui55' }))
  PRO.paradigmId = proP.id
  console.log(`  Tsahun 推导屈折形 ${deriveAll(p, L)} 个`)

  // ── 文字：音节文字（切罗基区），拼合 + 竖排 ──
  const syl = createScript('Tsahun 音节文字')
  syl.type = 'syllabary'
  syl.vertical = true
  syl.font.family = 'Segoe UI Historic'
  const cons = ['', 'p', 't', 'k', 'ts', 'm', 'n', 'ng', 's', 'h', 'l', 'w', 'j']
  const vows = ['a', 'i', 'u', 'e', 'o']
  let cp = 0x13a0
  for (const c of cons)
    for (const v of vows)
      syl.glyphs.push({
        id: newId(),
        char: String.fromCodePoint(cp++),
        name: `${c}${v}`,
        value: c + v,
        category: c ? 'syllable' : 'vowel',
        notes: ''
      })
  syl.glyphs.push({
    id: newId(),
    char: 'Ᏹ',
    name: 'killer',
    value: '°',
    category: 'sign',
    notes: '消音符：前一个音节的元音不读，用来写尾辅音'
  })
  syl.packing = {
    enabled: true,
    symbolRules: [{ pattern: '[?]', output: '？' }],
    killer: '°',
    letterMap: '',
    marked: '',
    lengths: '',
    baseVowels: '',
    dummyVowel: 'a',
    letters: 'ts ng p t k m n s h l w j a i u e o',
    vowels: 'a i u e o'
  }
  syl.rules = '@glyphs'
  // 括号连内容都不写：短语里 (lo21) 这种可省的语气词不进音节文字
  syl.parens = 'omit'
  syl.notes =
    '拼合模式：mek → me + ka + 消音符。数字声调不写进文字。勾了「竖排显示」，语料与词库里都竖着排。'
  L.scripts.push(syl)

  // ── 检视器模块：「异体字」用音节文字的字体显示在释义上方，「语用说明」放在最下面 ──
  const glyphOf = (v: string): string => syl.glyphs.find((g) => g.value === v)?.char ?? ''
  const person = lex.get('lun35')!
  person.scriptForms[syl.id] = glyphOf('lu')
  person.scriptFormInflections = [syl.id]
  person.forms['复数'].scriptForms = { [syl.id]: glyphOf('lu') + '々' }
  const variantChars = createCustomField({ zh: '异体字', en: 'Variant characters' })
  variantChars.kind = 'list'
  variantChars.position = 'beforeSenses'
  variantChars.scriptId = syl.id
  variantChars.aliases = ['variants', '异体']
  const usage = createCustomField({ zh: '语用说明', en: 'Usage note' })
  usage.position = 'end'
  p.customFields.push(variantChars, usage)
  lex.get('wa55')!.custom = { [variantChars.id]: [glyphOf('wa'), glyphOf('wo')].join('、') }
  lex.get('lo21')!.custom = { [usage.id]: '只放在句末；熟人之间常省掉，短语簿里写成 (lo21)。' }
  lex.get('ta33')!.custom = { [usage.id]: '紧跟在动词后面，中间不插别的词。' }

  // ── 意音文字：字形的转写填字号（k01……），词条的「字号」模块写这个词用哪几个字；
  //    转写来源选这个模块，词库的文字列、语料与短语的文字行都逐词查词库写出来，没有字号的虚词照原文 ──
  const codes = createCustomField({ zh: '字号', en: 'Glyph codes' })
  codes.position = 'end'
  codes.aliases = ['codes']
  p.customFields.push(codes)
  const logo = createScript('Tsahun 刻符')
  logo.type = 'logographic'
  logo.from = `custom:${codes.id}`
  logo.notes =
    '意音文字：每个字的转写是字号，不是读音。词条「字号」里写这个词用哪几个字（空格隔开），虚词没有字号，照原文写。'
  const marks: [string, string, string][] = [
    ['k01', '⽔', '水'],
    ['k02', '⽕', '火'],
    ['k03', '⼈', '人'],
    ['k04', '⼧', '屋顶'],
    ['k05', '⼭', '山'],
    ['k06', '⿂', '鱼'],
    ['k07', '⿃', '鸟'],
    ['k08', '⽬', '眼'],
    ['k09', '⼝', '口'],
    ['k10', '⼤', '大'],
    ['k11', '⼩', '小'],
    ['k12', '⼰', '自己'],
    ['k13', '⾛', '走']
  ]
  for (const [value, char, name] of marks)
    logo.glyphs.push({ id: newId(), char, name, value, category: 'glyph', notes: '' })
  L.scripts.push(logo)
  const codeOf: Record<string, string> = {
    tsa55: 'k01',
    tsa21: 'k02',
    lun35: 'k03',
    wa55: 'k04 k03',
    mek33: 'k05',
    sip51: 'k06',
    nok21: 'k07',
    hem55: 'k08',
    kwe51: 'k09',
    pak51: 'k10',
    sin35: 'k11',
    ngo21: 'k12',
    lai33: 'k13',
    pun21: 'k13 k05'
  }
  for (const [lemma, code] of Object.entries(codeOf))
    for (const lx of p.lexemes.filter((x) => x.lemma === lemma))
      lx.custom = { ...lx.custom, [codes.id]: code }

  // ── 语料 ──
  const sentences: [string, string, string, string, string[]][] = [
    ['ngo21 kwe51 ta33 sip51', '我吃了鱼。', 'I ate fish.', '语法书 · 体', ['完成体']],
    [
      'ni33 hem55 lun35 lo21',
      '你看见人了吗？',
      'Did you see the person?',
      '语法书 · 疑问',
      ['疑问']
    ],
    ['ta51 ka55 wa55 pak51', '他的房子大。', 'His house is big.', '语法书 · 领属', ['领属']],
    ['nok21 mo35 lai33', '鸟不来。', 'The bird does not come.', '语法书 · 否定', ['否定']],
    [
      'sam33 lun35 tsun35 mek33',
      '三个人住在山上。',
      'Three people live on the mountain.',
      '民间故事',
      ['数词', '量词']
    ],
    [
      'lun35lun35 pun21 hu35',
      '人们上路了。',
      'The people took the road.',
      '民间故事',
      ['复数', '重叠']
    ],
    ['ngo21 tui55 lai33', '我们来了。', 'We came.', '语法书 · 代词复数', ['复数']],
    ['ngo21 hok33 ta33', '我学了。', 'I studied.', '语法书 · 同形词', ['同形词']],
    ['wa55 hok33', '房子是红的。', 'The house is red.', '语法书 · 同形词', ['同形词']],
    ['hok33 lo21', '是这个吗？', 'Is it this one?', '语法书 · 同形词', ['同形词']]
  ]
  const sents: Sentence[] = []
  for (const [text, zh, en, source, tags] of sentences) {
    const s = createSentence(L.id)
    // 中英文示例文档都嵌入第一条例句，重新生成时保留它的引用。
    if (!sents.length) s.id = '53252450-0954-452f-99fa-f9e47ac3bd3e'
    s.text = text
    s.translation = { zh, en }
    s.source = source
    s.tags = tags
    p.sentences.push(s)
    sents.push(s)
  }
  sents[0].orthoTexts[cyr.id] = 'ңо²¹ кве⁵¹ та³³ сип⁵¹'
  sents[0].extraLines.push({ label: '声调', text: '21 51 33 51' })
  sents[1].notes = '疑问语气词放句末。'
  const badTs = analyzeAll(p, sents)
  // hok33 lo21 的译文分不出是「红」还是「学」，留着没确认：原文下画波浪线，悬浮时并排给两个候选
  sents[sents.length - 1].notes =
    'hok33 有「红」「学」两个同形词，这句的译文分不出来：悬浮时并排给候选，点「就是这个」固定下来。'
  lex.get('kwe51')!.senses[0].examples.push(sents[0].id)
  lex.get('lun35')!.senses[0].examples.push(sents[1].id, sents[5].id)
  if (badTs) console.log(`  Tsahun 语料里还有 ${badTs} 个词没认出来`)

  // ── 短语簿 ──
  const phrase = (
    cat: string,
    text: string,
    zh: string,
    en: string,
    variants: [string, string][] = []
  ): void => {
    const x = createPhrase(L.id, cat)
    x.text = text
    x.translation = { zh, en }
    x.variants = variants.map(([t, note]) => ({ text: t, note }))
    x.tags = [cat]
    p.phrasebook.push(x)
  }
  phrase('问候', 'ni33 lai33 lo21', '你来了？', 'You’ve come?', [['lai33 lo21', '熟人之间']])
  phrase('问候', 'hem55 ni33', '再见（字面：看你）', 'goodbye (lit. see you)')
  phrase('句式', 'ngo21 jam55 [数词] tsa55', '我给[数词]份水', 'I give [numeral] water')
  phrase('市集', 'sip51 pak51 lo21', '鱼大吗？', 'Is the fish big?')
  // 括号里的可省；音节文字设了「括号连内容都不写」，文字行里没有 (lo21)
  phrase('句式', 'ni33 hem55 (lo21)', '你看见了（吗）', 'You saw it (?)')

  // 可选的语素槽示范只重现已有语料片段；放在原构形推导和语料分析之后。
  const corpusParticleSlot = {
    id: newId(),
    name: '语料小品词',
    description: '仅复现公开语料中 kwe51 后的 ta33 与 lun35 后的 lo21；由词条明确绑定具体语素。'
  }
  p.morphemeSlots = [corpusParticleSlot]
  const corpusDemoCategory = category(p, '语料组合示范', 'corpus-combination demo', [
    ['语料组合', 'corpus combination', 'DEMO']
  ])
  const corpusParticleDemo = paradigm(
    p,
    '语素槽（语料组合示范）',
    'morpheme slot (corpus combinations)',
    [corpusDemoCategory]
  )
  corpusParticleDemo.generators[value(corpusDemoCategory, 'DEMO')] = pipeline(
    'lemma',
    step('suffix', {
      text: '',
      morphemeSlot: corpusParticleSlot.id,
      slotBefore: ' ',
      slotAfter: ''
    })
  )
  for (const [lemma, particle] of [
    ['kwe51', 'ta33'],
    ['lun35', 'lo21']
  ] as const)
    lex.get(lemma)!.morphemeBindings = {
      [corpusParticleSlot.id]: p.morphemes.find(
        (m) => m.languageId === L.id && m.form === particle
      )!.id
    }

  // ── 文档、缩写、导出模板 ──
  const about = createDoc(null, '关于这个示例')
  about.css = applyDocumentTemplate(undefined, 'manual')
  about.markdown = [
    '# 关于这个示例',
    '',
    '## 搜索项目字符',
    '',
    '按 Ctrl+I 打开字符面板，在搜索框里输入 k01 或 U+2F54，找到项目字符 ⽔。核对它所属的语言和文字，点击即可插入。',
    '',
    '还可以在副本中先录入一条含有生词的例句，再到词库补充词条。把原句中的旧写法填进中间态，回到语料，查看自动补上的释义。',
    '',
    '## 试试查词与中间态',
    '',
    '选中此处的 velanuqa，在缺词卡上点「新增」并填写一个释义。试着在词源中添加一个中间态，再在语料中输入这个旧写法。合并同形词时，如果两条路径不同，可以先对照再保留。',
    '',
    '在字符面板搜索 U+0348，试着给辅音加上紧音附标 ◌͈。',
    '',
    '## 试试文档、导出与录音',
    '',
    '打开「LaTeX 排版示例」，点击「分栏」查看源码和预览。用工具栏嵌入词条，找不到时可直接「新增并嵌入」。',
    '',
    '在语料列表中多选例句，尝试合并导出或按例句打包为 ZIP。在「设置 → 项目设置 → 导出 → 田野调查速查表」中核对例句，导出 Excel 工作簿。',
    '',
    '如需朗读自己的录音，在「设置 → MCP与插件」启用「发声支持」，再到词库录入界面附加本地音频。示例工程没有预置录音。',
    '',
    '## 用键盘练习和为音位命名',
    '',
    '在首页打开「Sage 拼词」或「猜词」并选择此示例。输入字母，按 Backspace 撤回，按 Enter 检查。填字时可点击线索，按空格切换交叉格的方向。',
    '',
    '在「音系 → 音位」选中一个符号，查看它的自动名称。点击铅笔可自定义音位名称，也可恢复自动识别。没有识别出的符号可以直接命名。',
    '',
    '## 从文件夹打开记录',
    '',
    '打开「文档」，把右侧文件夹视图中的一页拖到左侧正文区，即可打开这页。语料和短语也可以这样打开。拖到目录树仍然是移动记录。',
    '',
    '在「设置 → 通用设置」中选择「文件夹视图」。在右侧检视器切换图标视图和详细信息，对比调整前后的排列。',
    '',
    '## 试试音位和字符收藏',
    '',
    '在「音系 → 音位」手动输入 d，再从字符面板插入 ʱ。选中 dʱ，点击「按 IPA 表重新推断特征」，查看清浊、送气和气声。悬停「发音部位」和「齿龈」可查看原文 place 和 alveolar。自定义音位若列在「其他」，可拖到「元音」或「辅音」。',
    '',
    '将鼠标移到 ʱ 或大写上标 ꟱ 上，点右上角的星标。关闭面板后按 Ctrl+I，便能在「收藏」中找到它们。',
    '',
    '## 用 MCP 读写这个示例',
    '',
    '在桌面版「设置 → MCP」连接客户端后，可以请 AI 列出文档，查找例句引用，再预演把两篇文档移到同一个文件夹。确认窗口会列出具体操作，点击「取消」不会写入。练习前可先另存为自己的副本。',
    '',
    '可先调用 project_info 和 list_collections 查看工程及数据类型，使用 preview_changes 检查批量修改，核对后再调用 apply_changes。',
    '',
    '在检视器打开「排版模板」，可预览六种版式。切到「文件夹」，按住 Ctrl 或 ⌘ 点击几项，或从空白处拖动框选，再点击「批量导出」。',
    '',
    '在「可视化」模式选中表格中的一个单元格，再点击工具栏的「表格」图标。试着居中或合并单元格，切换到「源代码」查看对应写法。',
    '',
    '[]{#demo-table}下面的表格包含公式[^1]和文字样式。[^side-1]',
    '',
    '[^1]: 选中工具栏中的「数学公式」，即可预览并插入公式。',
    '[^side-1]: 将鼠标停在脚注或旁注标记上可以预览全文，点击标记即可编辑。',
    '',
    '| 格式 | 示例 |',
    '| --- | :---: |',
    '| 数学公式 | $x^2 + y^2$ |',
    '| 背景色 | [ABC]{style="background-color:#fce6a8;color:#332708"} |',
    '',
    '文档工具栏里的「嵌入」可以插入下面这样的例句。也可用上标和下标试写 x^2^、a~1~。',
    '',
    `[[qon:sentence:${p.sentences[0].id}]]`,
    '',
    '在词库中试用「表头=词」与「界面标题=词库」，再用普通搜索查词条。也可在文字页一次选择多张图片，逐张预览后再决定导入哪些字形。',
    '',
    '在 Aelith 示例中打开「Proto → Aelith」的链图，可按早期音查询 th（规则里写作 θ）的两个去向，再按晚期音 t 查看其来源。',
    '',
    '在「Tsahun 音节文字」下试写半角问号，可看到全角问号。词库里的 lun35「人」用 lu 的字形作为固定写法。语料中 lun35lun35「人们」按复数格位添写重字符 々。悬浮任一字形可查看对应原文。',
    '',
    '### 在副本中试验音节拼合',
    '',
    '复制 Tsahun 示例，在「Tsahun 音节文字」的字形表保留原有读音，按顺序把六个字形的读音填为 `la/ak`、`lo/kam`、`le/am`、`lu/map`、`li/mip`、`ko/em`。下列拼写用于测试规则。',
    '',
    '1. 在音节拼合设置开启从左到右选字，试写 `akamo`。三个字依次采用 `ak`、`am`、`o`。',
    '',
    '2. 在复辅音读音中填写 `map mip`。试写 `ump` 和 `imp`，末尾依次用 `map` 或 `mip`，各加一个消音符。',
    '',
    '3. 开启优先借本音节元音，在非词首对应中填写 `h=k`。输入 `neh` 应得到 `ne-ke-°`。最后在复辅音前元音对应中填写 `i=e`，再输入 `imp`，得到 `em-pa-°`。',
    '',
    '罗马化把部分数字调放在同一个同时音变组，组内各行都匹配进入该组时的词形。',
    '',
    'Tsahun 是虚构的孤立声调语，与另一个示例 **Aelith** 互补，专门展示这些功能：',
    '',
    '在罗马化的「正字法 → IPA」测试框依次输入 tsang55 和 TSANG55。默认设置下两者得到相同的读音。',
    '',
    '- **声调**：韵律类型选「声调」，五个调各有调符与数字；罗马化转 IPA 的第一条是连读变调 `35 > ˧?˧˥ / _C , _V`（满足 / 不满足环境两路），叠词 lun35lun35 读 lun˧lun˧˥',
    '- **应急音类**：在「音系 → 正字法 → 罗马化」展开高级规则，最后一条 `[51 33] > [˥˩.˧]` 把两种数字调按位置对应到完整调符串。左侧的 51、33 是完整的多字符成员，不拆成单个数字；在试写框输入词库里的 kwe51、mek33，分别得到 kwe˥˩、mek˧。前面的连读变调与其他调值仍按原顺序处理。',
    '- **双正字法**：罗马化（数字标调）与西里尔正字，例句可以并列两种写法；音位表里填了每个音位在罗马化里的写法，「音节与韵律」的测试按拼写输入 tsang55 时 ts、ng 各算一个音，形容词强调重叠 tsing55 得 tsitsing55（按字母数会是 tstsing55）',
    '- 在「音系 → 正字法」选择罗马化，可查看从音位写法生成的 ts → t͡s 和 ng → ŋ，单独微调一行，再用试写框检查结果。',
    '- **文字**：音节文字的**拼合**（辅音+元音自动拼格，尾辅音用消音符）与**竖排显示**',
    '- **语素槽**：在「构形」选择 [[构形:语素槽（语料组合示范）]]，在测试台选择「对比」，分别输入 kwe51 和 lun35 并点击词库候选，再查看「语料组合」这一格。同一构形从词条的「语料小品词」槽取用具体语素：kwe51 绑定 ta33，生成 `kwe51 ta33`；lun35 绑定 lo21，生成 `lun35 lo21`。可在词条录入的「语素槽」查看这两项 ID 绑定。ta33 表完成体，lo21 表疑问；后接一步只表示按空格拼接，示范取自已有句子中的相邻片段。',
    '- **构形**：孤立语也有构形——重叠出复数与强调；代词复数后面空一格接 `@tui55`（语素表里没有就引用同名词条），推出带空格的 `ngo21 tui55`',
    '- **语料**：重叠形也能被自动 gloss 认出来（`lun35lun35`），带空格的 `ngo21 tui55` 并成一个词认；`hok33 lo21` 里的同形词故意没确认，悬浮时并排给候选；工作台里点一个动词，附着台列出语料里跟动词用过的小品词：完成体 ta33 放在后面、否定 mo35 放在前面（按语料里惯常挨着的那一边）。将带问号的译文送入工作台，完成前可核对原文的句首和问号。在工作台输入「否定」并选择一个 mo35，另一条记录的 mo35 会收进垃圾桶。点击垃圾桶图标并把它拖回候选区即可重新选择。',
    '- **词库**：同音异调的最小对、同形词 hok33（红 / 学）、复合词、整套借入的数词、一个义项几个语域（hu35）',
    '- **检视器模块**：「异体字」用音节文字的字体显示在释义上方（wa55），「语用说明」放在最下面（lo21、ta33）',
    '- **文字的括号设置**：音节文字设成「括号连内容都不写」，短语 `ni33 hem55 (lo21)` 的文字行里没有括号那段',
    '- **按字号写的意音文字**：「Tsahun 刻符」每个字的转写是字号（k01、k02……），不是读音；词条的检视器模块「字号」写这个词用哪几个字（wa55 是 `k04 k03`），文字页的「转写来源」选了这个模块。词库的文字列、语料与短语的文字行都逐词查词库写出来：`ngo21 kwe51 ta33 sip51` 写成 ⼰ ⼝ ta33 ⿂，没有字号的虚词照原文'
  ].join('\n')
  const doc = createDoc(L.id, 'Tsahun 语法概要')
  about.markdown = about.markdown.replace(
    '# 关于这个示例',
    `# 关于这个示例\n\n编辑时可单击链接跳转，按住 Alt 点击可放置光标。\n\n[跳到表格](#demo-table) · [阅读语法概要中的声调](qon-doc:${doc.id}#tones)`
  )
  doc.markdown = [
    '# Tsahun 语法概要',
    '',
    '## 声调 {#tones}',
    '五个声调：55 高平、35 升、21 低降、51 降、33 中平。同音节异调是不同的词：[[tsa55]]「水」/ [[tsa21]]「火」。',
    '',
    '连读变调：35 调后面还接着音节时读 33，所以叠词 `lun35lun35` 读 lun˧lun˧˥。',
    '',
    '## 语序',
    'SVO；领属用 ka55 连接：`ta51 ka55 wa55` 他的房子。',
    '',
    '## 体与否定',
    '完成体 ta33 在动词后；否定 mo35 在动词前。',
    '',
    '## 复数',
    '名词整词重叠：`lun35lun35` 人们。代词后面接 [[tui55]]：`ngo21 tui55` 我们。'
  ].join('\n')
  p.docs.push(about, doc)
  abbrs(p, [
    ['PFV', '完成体', 'perfective'],
    ['Q', '疑问', 'question'],
    ['POSS', '领属', 'possessive'],
    ['NEG', '否定', 'negation'],
    ['CLF', '量词', 'classifier'],
    ['SG', '单数', 'singular'],
    ['PL', '复数', 'plural']
  ])
  p.settings.exportTemplates.push({
    id: newId(),
    name: '三行 gloss',
    kind: 'gloss',
    template: '{{text}}\n{{gloss}}\n‘{{translation}}’'
  })
  p.settings.lexiconColumns = ['pos', 'def:zh', 'tags', `script:${syl.id}`, `script:${logo.id}`]
  save('Tsahun.laim.json', p)
}

// 瑟乌丝林语示例项目由 scripts/make-theusrin.ts 单独生成（npm run examples:theusrin）。

makeAelith()
makeTsahun()
