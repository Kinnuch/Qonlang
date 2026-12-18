import type {
  DocPage,
  Id,
  LocalizedText,
  MorphemeType,
  Paradigm,
  Project,
  ScriptType,
  TextDirection
} from './model'
import {
  createDoc,
  createLanguage,
  createLexeme,
  createMorpheme,
  createOrthography,
  createPhrase,
  createRuleSet,
  createScript,
  createSentence,
  LANGUAGE_COLORS,
  newId
} from './factory'
import { createDocEmbedResolver, formatDocEmbed, type DocEmbedKind } from './docEmbeds'
import { derivePronunciations, transcribe } from './pronounce'
import { primaryOrthography } from './sourceOrthography'
import { validProjectFolder } from './projectFolders'
import { gEquivalent } from '$lib/ipa/equivalence'
import { inferFeatures } from '$lib/ipa/features'
import { analyzeSentence } from '$lib/engine/gloss'

export interface EmbedDraft {
  kind: DocEmbedKind
  text: string
  languageId?: Id | null
  folderId?: Id
  localized?: LocalizedText
  posId?: Id
  ipa?: string
  morphType?: MorphemeType
  gloss?: string
  form2?: string
  source?: string
  category?: string
  abbr?: string
  scriptType?: ScriptType
  direction?: TextDirection
  customName?: string
  rules?: string
  word?: string
  format?: DocPage['format']
}
export type CreationResult = { token: string } | { error: 'stale' | 'duplicate' | 'noEffect' }

/** 由文档编辑器在插入同一个撤销事务内调用。完成校验、分析和引用计算后再写入，不产生占位记录。 */
export function createEmbeddedRecord(project: Project, draft: EmbedDraft): CreationResult {
  const text = draft.text.trim()
  const lang = project.languages.find((l) => l.id === draft.languageId)
  const stale = { error: 'stale' } as const
  if (project.meta.readOnly || !text || (draft.languageId && !lang)) return stale
  if (draft.folderId && !validProjectFolder(project, draft.folderId)) return stale
  const localized = Object.fromEntries(
    Object.entries(draft.localized ?? {})
      .filter(([, v]) => v.trim())
      .map(([k, v]) => [k, v.trim()])
  )
  const token = (id: Id): CreationResult => ({ token: formatDocEmbed(draft.kind, id) })
  switch (draft.kind) {
    case 'lexeme': {
      if (!lang || (draft.posId && !project.posList.some((p) => p.id === draft.posId))) return stale
      const item = createLexeme(lang.id, text)
      item.posId = draft.posId || null
      item.senses[0].definition = localized
      const primary = primaryOrthography(lang)
      if (draft.ipa?.trim() && primary)
        item.pronunciations[primary.id] = { ipa: draft.ipa.trim(), irregular: true }
      derivePronunciations(lang, item, project)
      project.lexemes.push(item)
      return token(item.id)
    }
    case 'morpheme': {
      if (!lang) return stale
      const item = createMorpheme(lang.id, draft.morphType)
      item.form = text
      item.form2 = draft.form2?.trim() ?? ''
      item.gloss = draft.gloss?.trim() ?? ''
      item.meaning = localized
      project.morphemes.push(item)
      return token(item.id)
    }
    case 'sentence': {
      if (!lang) return stale
      const item = createSentence(lang.id)
      item.text = text
      item.translation = localized
      item.source = draft.source?.trim() ?? ''
      if (draft.folderId) item.folderId = draft.folderId
      item.tokens = analyzeSentence(project, item).tokens
      project.sentences.unshift(item)
      return token(item.id)
    }
    case 'phrase': {
      if (!lang) return stale
      const item = createPhrase(lang.id, draft.category?.trim())
      item.text = text
      item.translation = localized
      if (draft.folderId) item.folderId = draft.folderId
      item.tokens = analyzeSentence(project, {
        languageId: lang.id,
        text,
        translation: localized,
        tokens: []
      }).tokens
      for (const o of lang.orthographies) {
        const ipa = transcribe(lang, o, text)
        if (ipa !== null) item.pronunciations[o.id] = { ipa, irregular: false }
      }
      project.phrasebook.unshift(item)
      return token(item.id)
    }
    case 'language': {
      const used = new Set(project.languages.map((l) => l.color))
      const color =
        LANGUAGE_COLORS.find((c) => !used.has(c)) ??
        LANGUAGE_COLORS[project.languages.length % LANGUAGE_COLORS.length]
      const item = createLanguage({ name: text, abbr: draft.abbr?.trim() ?? '', color })
      project.languages.push(item)
      return token(item.id)
    }
    case 'phoneme': {
      if (!lang) return stale
      if (lang.phonemes.some((p) => gEquivalent(p.symbol, text))) return { error: 'duplicate' }
      const id = newId()
      lang.phonemes.push({
        id,
        symbol: text,
        features: inferFeatures(text),
        graphemes: {},
        notes: '',
        ...(draft.customName?.trim() ? { customName: draft.customName.trim() } : {})
      })
      return token(id)
    }
    case 'orthography': {
      if (!lang) return stale
      const item = createOrthography(text, !lang.orthographies.length)
      item.direction = draft.direction ?? 'ltr'
      lang.orthographies.push(item)
      return token(item.id)
    }
    case 'script': {
      if (!lang) return stale
      const item = createScript(text)
      item.type = draft.scriptType ?? 'alphabet'
      item.direction = draft.direction ?? 'ltr'
      lang.scripts.push(item)
      return token(item.id)
    }
    case 'paradigm': {
      const item: Paradigm = {
        id: newId(),
        name: { [project.settings.glossLanguages[0] ?? 'zh']: text },
        languageId: lang?.id ?? null,
        variants: [],
        dimensionIds: [],
        disabledSlots: [],
        generators: {},
        inheritsFrom: null
      }
      project.paradigms.push(item)
      return token(item.id)
    }
    case 'ruleSet': {
      const item = createRuleSet(text, draft.rules?.trim())
      const word = draft.word?.trim()
      if (word) {
        const resolve = createDocEmbedResolver({ ...project, ruleSets: [item] }, lang?.id)
        if (word.length > 256 || !resolve({ kind: 'ruleSet', id: item.id, word }))
          return { error: 'noEffect' }
      }
      project.ruleSets.push(item)
      return { token: formatDocEmbed('ruleSet', item.id, word ? { word } : {}) }
    }
    case 'doc': {
      const item = createDoc(lang?.id ?? null, text)
      if (draft.folderId) item.folderId = draft.folderId
      if (draft.format && draft.format !== 'markdown') item.format = draft.format
      project.docs.unshift(item)
      return token(item.id)
    }
  }
}
