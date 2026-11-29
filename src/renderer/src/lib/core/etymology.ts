/**
 * 词源链的纯函数：编辑器、词条卡片、图谱、导出共用。
 * 链条读作「来源 > 中间态… > 词条本身」。
 */
import type { Etymology, EtymologySource, Language, Morpheme, Project } from './model'
import { canonicalG } from '$lib/ipa/equivalence'

/** 语素的显示形式：环缀写成「前半…后半」，别的就是形式本身 */
export function morphemeLabel(m: Morpheme | undefined | null): string {
  if (!m) return ''
  return m.type === 'circumfix' && m.form2 ? `${m.form}…${m.form2}` : m.form
}

/** 词根来源按惯例前面加星号 */
export function etymologyStar(ety: Etymology): string {
  return ety.type === 'root' ? '*' : ''
}

export function sourceForm(project: Project, s: EtymologySource): string {
  if (s.kind === 'morpheme') return morphemeLabel(project.morphemes.find((m) => m.id === s.id))
  if (s.kind === 'lexeme') {
    const word = project.lexemes.find((m) => m.id === s.id)
    if (!word) return ''
    if (s.formKey !== undefined) {
      const variants =
        word.forms[s.formKey]?.surface
          .split(/[,，;；/]+\s*/)
          .map((form) => form.trim())
          .filter(Boolean) ?? []
      const key = (form: string): string => canonicalG(form.normalize('NFC').toLowerCase())
      return (
        variants.find((form) => s.form && key(form) === key(s.form)) ??
        variants[0] ??
        s.form ??
        word.lemma
      )
    }
    return word.lemma
  }
  return s.form
}

/** 每一步一组形式；第一步是来源（复合词有多个），最后一步是词条本身 */
export function etymologyChain(
  project: Project,
  ety: Etymology,
  ownerForm: string,
  showExternalLanguage = false
): string[][] {
  const star = etymologyStar(ety)
  const origin = ety.sources
    .map((s) =>
      showExternalLanguage && s.kind === 'external' && s.language.trim()
        ? `${s.language.trim()} ${s.form}`
        : sourceForm(project, s)
    )
    .filter(Boolean)
  return [
    origin.map((f) => star + f),
    ...ety.stages.map((s) => (s.form ? [s.form] : [])),
    ownerForm ? [ownerForm] : []
  ]
}

/** 「*kal + *tar > kaltar > kaldar」；空步骤省略 */
export function etymologyText(
  project: Project,
  ety: Etymology,
  ownerForm = '',
  showExternalLanguage = false
): string {
  return etymologyChain(project, ety, ownerForm, showExternalLanguage)
    .filter((step) => step.length)
    .map((step) => step.join(' + '))
    .join(' > ')
}

/** 链条起点：给词库的「来源」列用 */
export function etymologyOrigin(project: Project, ety: Etymology): string {
  const star = etymologyStar(ety)
  return ety.sources
    .map((s) => sourceForm(project, s))
    .filter(Boolean)
    .map((f) => star + f)
    .join(' + ')
}

/** 拆分符：项目里的语素边界，再加上复合常用的 + 与空格 */
function splitters(project: Project): string[] {
  const set = new Set([...project.settings.morphemeBoundaries, '+', ' ', '·', '-'])
  return [...set].filter(Boolean)
}

/**
 * 把「gēs-sal」「seuk-(é)-rēn」「a + b」这样拼接的来源形拆成成分，去掉括号与星号。
 * 拆不开就是它本身一项。
 */
export function splitSourceForm(project: Project, form: string): string[] {
  const seps = splitters(project)
  let pieces = [form]
  for (const sep of seps) pieces = pieces.flatMap((p) => p.split(sep))
  return pieces
    .map((p) =>
      p
        .replace(/^\*+/, '')
        .replace(/^\((.*)\)$/, '$1')
        .trim()
    )
    .filter(Boolean)
}

/** 上下标数字换成普通数字（h₁ → h1）；kʷ、tʰ 这类修饰字母不动，它们是不同的音 */
const plainDigits = (s: string): string =>
  s
    .replace(/[₀-₉]/g, (d) => String(d.charCodeAt(0) - 0x2080))
    .replace(/[⁰¹²³⁴-⁹]/g, (d) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(d)))

/**
 * 模糊匹配用的键：上下标数字换成普通数字、去掉所有变音符、转小写，
 * 再去掉这门语言设置里要忽略的字符。
 */
export function looseKey(s: string, ignore = ''): string {
  let x = canonicalG(plainDigits(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase())
  if (ignore) {
    const drop = new Set(
      Array.from(canonicalG(plainDigits(ignore).normalize('NFD').toLowerCase())).filter(
        (c) => !/\s/.test(c) && !/\p{M}/u.test(c)
      )
    )
    x = Array.from(x)
      .filter((c) => !drop.has(c))
      .join('')
  }
  return x.trim()
}

function fold(s: string): string {
  return canonicalG(s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim())
}

const languageKey = (name: string): string => name.normalize('NFC').trim().toLowerCase()

/** 只有语言名/缩写惟一对应一个语言时才解析；歧义不能按项目顺序擅选。 */
export function findLanguageByName(
  project: Project,
  name: string
): Project['languages'][number] | null {
  const q = languageKey(name)
  if (!q) return null
  const matches = project.languages.filter(
    (lang) => languageKey(lang.name) === q || languageKey(lang.abbr) === q
  )
  return matches.length === 1 ? matches[0] : null
}

export type ResolvedForm = { kind: 'lexeme'; id: string } | { kind: 'morpheme'; id: string } | null

type FormRef = NonNullable<ResolvedForm>
export interface ExternalFormResolver {
  language: (name: string) => Language | null
  resolve: (language: string, form: string, excludeId?: string) => ResolvedForm
}

/** 一次构建供图谱/比较/批量导入复用。显式陌生外语绝不回退全库；空语言旧记录仅接受惟一对象。 */
export function createExternalFormResolver(project: Project): ExternalFormResolver {
  const names = new Map<string, Language | null>(),
    languages = new Map(project.languages.map((lang) => [lang.id, lang]))
  for (const lang of project.languages)
    for (const name of [lang.name, lang.abbr]) {
      const key = languageKey(name)
      if (!key) continue
      if (!names.has(key)) names.set(key, lang)
      else if (names.get(key)?.id !== lang.id) names.set(key, null)
    }
  const language = (name: string): Language | null => names.get(languageKey(name)) ?? null
  const tiers = Array.from({ length: 5 }, () => new Map<string, FormRef[]>())
  const globalLoose = new Map<string, Map<string, FormRef[]>>()
  const tuple = (scope: string, value: string): string => JSON.stringify([scope, value])
  const strip = (value: string): string => value.trim().replace(/^[-=*·]+|[-=*·]+$/gu, '')
  const keys = (value: string): string[] => [
    canonicalG(value),
    canonicalG(value.normalize('NFC')),
    canonicalG(value.normalize('NFC').toLowerCase()),
    fold(value)
  ]
  const add = (map: Map<string, FormRef[]>, key: string, ref: FormRef): void => {
    const bucket = map.get(key)
    if (bucket) bucket.push(ref)
    else map.set(key, [ref])
  }
  const remember = (scope: string, raw: string, ref: FormRef): void => {
    const lang = languages.get(scope),
      clean = strip(raw)
    if (!lang || !clean) return
    keys(clean).forEach((key, i) => {
      add(tiers[i], tuple(scope, key), ref)
      add(tiers[i], tuple('*', key), ref)
    })
    const ignore = lang.matchIgnore ?? '',
      loose = looseKey(clean, ignore)
    if (!loose) return
    add(tiers[4], tuple(scope, loose), ref)
    let index = globalLoose.get(ignore)
    if (!index) globalLoose.set(ignore, (index = new Map()))
    add(index, loose, ref)
  }
  for (const word of project.lexemes)
    remember(word.languageId, word.lemma, { kind: 'lexeme', id: word.id })
  for (const morpheme of project.morphemes)
    remember(morpheme.languageId, morpheme.form, { kind: 'morpheme', id: morpheme.id })
  const unique = (bucket: readonly FormRef[] | undefined, excludeId?: string): FormRef[] => [
    ...new Map(
      (bucket ?? [])
        .filter((ref) => ref.id !== excludeId)
        .map((ref) => [ref.kind + ':' + ref.id, ref])
    ).values()
  ]
  return {
    language,
    resolve: (name, raw, excludeId) => {
      const clean = strip(raw)
      if (!clean) return null
      const lang = language(name)
      if (name.trim() && !lang) return null
      const scope = lang?.id ?? '*'
      for (const [i, key] of keys(clean).entries()) {
        const found = unique(tiers[i].get(tuple(scope, key)), excludeId)
        if (found.length) return found.length === 1 ? { ...found[0] } : null
      }
      const found = lang
        ? unique(tiers[4].get(tuple(scope, looseKey(clean, lang.matchIgnore ?? ''))), excludeId)
        : unique(
            [...globalLoose].flatMap(([ignore, index]) => index.get(looseKey(clean, ignore)) ?? []),
            excludeId
          )
      return found.length === 1 ? { ...found[0] } : null
    }
  }
}

/** 单次入口沿同一严格语言/惟一对象政策；批量调用应复用createExternalFormResolver。 */
export function resolveFormInLanguage(
  project: Project,
  languageName: string,
  form: string
): ResolvedForm {
  return createExternalFormResolver(project).resolve(languageName, form)
}
