import { sourceForm } from './etymology'
import type { Lexeme, Project } from './model'
import { etymologyPaths } from './etymologyPaths'
import { relinkDocument } from './relinkDocument'
import { syncReciprocalRelations } from './lexemeRelations'

/** 合并词条后，原先指向各个同形词的引用也要跟随保留的词条。 */
export function remapMergedReferences(
  project: Project,
  target: Lexeme,
  others: readonly Lexeme[]
): void {
  const merged = new Set(others.map((x) => x.id))
  const ids = new Map([...merged].map((id) => ['lexeme\0' + id, target.id]))
  for (const word of project.lexemes) {
    if (!word.relations.some((r) => merged.has(r.lexemeId) || r.lexemeId === word.id)) continue
    const seen = new Set<string>()
    word.relations = word.relations.filter((r) => {
      if (merged.has(r.lexemeId)) r.lexemeId = target.id
      const key = JSON.stringify([r.kind, r.lexemeId])
      if (r.lexemeId === word.id || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  for (const owner of [...project.lexemes, ...project.morphemes]) {
    for (const path of etymologyPaths(owner)) {
      for (const [index, source] of path.sources.entries()) {
        if (source.kind !== 'lexeme') continue
        if (owner === target && (source.id === target.id || merged.has(source.id))) {
          // 若同形词本就互为来源，改存当时的写法，避免合并后变成指向自身的词源。
          const word = others.find((x) => x.id === source.id) ?? target
          const lang = project.languages.find((x) => x.id === word.languageId)
          const language =
            lang?.stages?.find((x) => x.id === word.stageId)?.name || lang?.name || ''
          const form = sourceForm({ ...project, lexemes: [word] }, source)
          const meaning = word.senses
            .map((s) => Object.values(s.definition).find(Boolean))
            .filter(Boolean)
            .join(' · ')
          path.sources[index] = { kind: 'external', language, form, meaning }
        } else if (merged.has(source.id)) source.id = target.id
      }
    }
  }
  for (const row of [...project.sentences, ...project.phrasebook]) {
    for (const token of row.tokens ?? [])
      for (const analysis of token.analyses) {
        if (analysis.lexemeId && merged.has(analysis.lexemeId)) analysis.lexemeId = target.id
        for (const part of analysis.morphs)
          if (part.lexemeId && merged.has(part.lexemeId)) part.lexemeId = target.id
      }
  }
  for (const page of project.docs) {
    if (page.markdown.includes('qon:lexeme:')) relinkDocument(page, page, project, ids)
  }
  syncReciprocalRelations(project, [target])
}
