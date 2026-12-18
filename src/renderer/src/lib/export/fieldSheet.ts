import { makeCollator } from '$lib/core/collate'
import { lexemeForms, normalizedExampleForm } from '$lib/core/examples'
import type { Id, Language, Lexeme, LocalizedText, Project } from '$lib/core/model'
import { pronunciationOf } from '$lib/core/pronounce'
import { shortMeaning } from '$lib/games/words'
import { spreadsheet } from './spreadsheet'

export interface FieldSentence {
  id: Id
  languageId: Id
  language: string
  text: string
  translation: string
  source: string
}

export interface FieldEntry {
  id: Id
  languageId: Id
  language: string
  spelling: string
  ipa: string
  meaning: string
  suggested: FieldSentence | null
}

export interface FieldSheet {
  words: FieldEntry[]
  corpus: FieldSentence[]
  byId: Map<Id, FieldSentence>
  byLanguage: Map<Id, FieldSentence[]>
}

function pick(text: LocalizedText, order: string[]): string {
  for (const lang of order) if (text[lang]?.trim()) return text[lang].trim()
  return (
    Object.values(text)
      .find((v) => v.trim())
      ?.trim() ?? ''
  )
}

/** 与词库的详情页一致，优先基准正字法，手动输入的发音不重新推导。 */
function ipaOf(p: Project, lang: Language | undefined, l: Lexeme): string {
  if (lang) {
    const primary = lang.orthographies.find((o) => o.isPrimary)
    if (primary) {
      const value = pronunciationOf(lang, primary, l, p)?.ipa.trim()
      if (value) return value
    }
    for (const ortho of lang.orthographies) {
      if (ortho === primary) continue
      const value = pronunciationOf(lang, ortho, l, p)?.ipa.trim()
      if (value) return value
    }
  }
  return (
    Object.values(l.pronunciations)
      .find((v) => v.ipa?.trim())
      ?.ipa.trim() ?? ''
  )
}

/** 同一语言内建立词形索引，避免每个词条都从头扫一遍全部语料。 */
export function collectFieldSheet(project: Project): FieldSheet {
  const order = project.settings.glossLanguages
  const languages = new Map(project.languages.map((l) => [l.id, l]))
  const corpus: FieldSentence[] = project.sentences.map((s) => ({
    id: s.id,
    languageId: s.languageId,
    language: languages.get(s.languageId)?.name ?? '',
    text: s.text,
    translation: pick(s.translation, order),
    source: s.source ?? ''
  }))
  const byId = new Map(corpus.map((s) => [s.id, s]))
  const byLanguage = new Map<Id, FieldSentence[]>()
  for (const sentence of corpus) {
    if (!sentence.text.trim()) continue
    const list = byLanguage.get(sentence.languageId) ?? []
    list.push(sentence)
    byLanguage.set(sentence.languageId, list)
  }
  const groups = new Map<Id, FieldEntry[]>(project.languages.map((l) => [l.id, []]))
  const forms = new Map<Id, Map<string, Id | null>>()
  const byWord = new Map<Id, FieldEntry>()
  const ranks = new Map<Id, number>()
  const suggest = (id: Id | null | undefined, s: FieldSentence | undefined, rank: number): void => {
    if (!id || !s?.text.trim() || rank <= (ranks.get(id) ?? 0)) return
    const word = byWord.get(id)
    if (!word || word.languageId !== s.languageId) return
    word.suggested = s
    ranks.set(id, rank)
  }
  for (const l of project.lexemes) {
    const lang = languages.get(l.languageId)
    const meaning = l.senses.map((s) => pick(s.definition, order)).find(Boolean) ?? ''
    const word: FieldEntry = {
      id: l.id,
      languageId: l.languageId,
      language: lang?.name ?? '',
      spelling: l.lemma,
      ipa: ipaOf(project, lang, l),
      meaning: shortMeaning(meaning),
      suggested: null
    }
    byWord.set(l.id, word)
    const group = groups.get(l.languageId) ?? []
    group.push(word)
    groups.set(l.languageId, group)
    const lookup = forms.get(l.languageId) ?? new Map<string, Id | null>()
    for (const form of lexemeForms(l)) {
      // 只凭写法不能给同形异义词自动选句。
      lookup.set(form, lookup.has(form) && lookup.get(form) !== l.id ? null : l.id)
    }
    forms.set(l.languageId, lookup)
    for (const sense of l.senses)
      for (const id of sense.examples ?? []) suggest(l.id, byId.get(id), 4)
  }
  for (const s of project.sentences) {
    const sentence = byId.get(s.id)
    const lookup = forms.get(s.languageId)
    if (!lookup || !sentence?.text.trim()) continue
    const match = (surface: string): Id | null | undefined =>
      lookup.get(normalizedExampleForm(surface))
    if (!s.tokens.length) {
      for (const surface of s.text.match(/\S+/gu) ?? []) suggest(match(surface), sentence, 1)
      continue
    }
    for (const token of s.tokens) {
      const analysis = token.analyses[token.chosen]
      const whole = match(token.lookupSurface || token.surface)
      if (analysis && (token.confirmed || !analysis.guess)) {
        if (token.confirmed || whole === analysis.lexemeId)
          suggest(analysis.lexemeId, sentence, token.confirmed ? 3 : 2)
        for (const part of analysis.morphs) {
          if (token.confirmed || match(part.form) === part.lexemeId)
            suggest(part.lexemeId, sentence, token.confirmed ? 3 : 2)
        }
      }
      if (token.confirmed && (analysis?.lexemeId || analysis?.morphs.some((m) => m.lexemeId)))
        continue
      if (!analysis?.lexemeId || analysis.lexemeId === whole) suggest(whole, sentence, 1)
    }
  }
  const words: FieldEntry[] = []
  for (const [lang, entries] of groups) {
    const cmp = makeCollator(languages.get(lang)?.alphabet ?? [])
    entries.sort((a, b) => cmp(a.spelling, b.spelling))
    for (const entry of entries) words.push(entry)
  }
  return { words, corpus, byId, byLanguage }
}

export type FieldChoices = ReadonlyMap<Id, Id | null>
export function fieldExample(
  sheet: FieldSheet,
  word: FieldEntry,
  choices: FieldChoices
): FieldSentence | null {
  const choice = choices.get(word.id)
  if (choice === undefined) return word.suggested
  if (choice === null) return null
  const s = sheet.byId.get(choice)
  return s?.text.trim() && s.languageId === word.languageId ? s : word.suggested
}

export interface FieldSheetLabels {
  lexicon: string
  corpus: string
  language: string
  word: string
  meaning: string
  sentence: string
  translation: string
  source: string
}

export function fieldWorkbook(
  sheet: FieldSheet,
  choices: FieldChoices,
  labels: FieldSheetLabels
): Uint8Array {
  return spreadsheet([
    {
      name: labels.lexicon,
      headings: [
        labels.language,
        labels.word,
        'IPA',
        labels.meaning,
        labels.sentence,
        labels.translation,
        labels.source
      ],
      widths: [20, 26, 26, 35, 56, 46, 26],
      rows: sheet.words.map((w) => {
        const s = fieldExample(sheet, w, choices)
        return [
          w.language,
          w.spelling,
          w.ipa,
          w.meaning,
          s?.text ?? '',
          s?.translation ?? '',
          s?.source ?? ''
        ]
      })
    },
    {
      name: labels.corpus,
      headings: [labels.language, labels.sentence, labels.translation, labels.source],
      widths: [20, 60, 54, 34],
      rows: sheet.corpus.map((s) => [s.language, s.text, s.translation, s.source])
    }
  ])
}
