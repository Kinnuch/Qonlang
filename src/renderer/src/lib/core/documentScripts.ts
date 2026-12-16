import type { Id, Language, Project, Script } from './model'
import { lexemeScript } from '../script/render'
import { textScript } from '../script/lexiconScript'
export interface DocumentScriptOptions {
  project: Project
  languageId: Id | null
  overrides?: Record<string, string>
}
export interface DocumentScript {
  language: Language
  script: Script
  convert: (raw: string, wordId?: string) => string
}
export function documentScriptFamily(script: Script): string {
  return (
    'QonScript-' +
    script.id.replace(/[^a-zA-Z0-9-]/gu, (c) => '_' + c.codePointAt(0)!.toString(16) + '_')
  )
}
const key = (family: string): string =>
  family
    .trim()
    .replace(/^["']|["']$/g, '')
    .normalize('NFC')
    .toLowerCase()

// 工程文字的 ID 不随字体、主题或名称改变。旧文档指定实际字体族时，只认能唯一对应的文字。
export function documentScriptLookup({
  project,
  languageId,
  overrides
}: DocumentScriptOptions): (family: string) => DocumentScript | undefined {
  const exact = new Map<string, DocumentScript>(),
    names = new Map<string, DocumentScript[]>()
  let words: Map<Id, Project['lexemes'][number]> | undefined
  for (const language of project.languages)
    for (const script of language.scripts) {
      const item: DocumentScript = {
        language,
        script,
        convert(raw, wordId) {
          if (wordId) {
            words ??= new Map(project.lexemes.map((w) => [w.id, w]))
            const word = words.get(wordId)
            if (word?.languageId === language.id && raw.trim() === word.lemma)
              return raw.replace(word.lemma, () => lexemeScript(language, script, word))
          }
          return textScript(project, language, script, raw)
        }
      }
      for (const name of [
        documentScriptFamily(script),
        'qy-script-' + script.id,
        'qy-drawn-' + script.id
      ])
        exact.set(key(name), item)
      for (const name of new Set([script.name, script.font.family, overrides?.[script.id]])) {
        if (!name?.trim()) continue
        const k = key(name)
        if (
          /^(?:inherit|initial|serif|sans-serif|monospace|system-ui|cursive|fantasy|unset)$/.test(k)
        )
          continue
        const matches = names.get(k) ?? []
        if (!matches.includes(item)) matches.push(item)
        names.set(k, matches)
      }
    }
  return (family) => {
    const first = key(family.split(',')[0])
    const direct = exact.get(first)
    if (direct) return direct
    const candidates = names.get(first)
    if (!candidates) return
    const local = candidates.filter((c) => c.language.id === languageId)
    if (local.length === 1) return local[0]
    if (!local.length && candidates.length === 1) return candidates[0]
    return
  }
}
