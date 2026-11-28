import type { Etymology, Id, Project } from './model'
import { moveItem } from './move'

/** 仅挪现有对象，不重建义项或来源：已绑定的ID、义项例句与手填字段均保持。 */
export function reorderLexemeSenses(project: Project, id: Id, from: number, to: number): boolean {
  if (project.meta.readOnly || !Number.isInteger(from) || !Number.isInteger(to)) return false
  const word = project.lexemes.find((word) => word.id === id)
  return !!word && moveItem(word.senses, from, to)
}

export function reorderEtymologySources(
  project: Project,
  ownerId: Id,
  etymology: Etymology,
  from: number,
  to: number
): boolean {
  if (project.meta.readOnly || !Number.isInteger(from) || !Number.isInteger(to)) return false
  const owner =
    project.lexemes.find((word) => word.id === ownerId) ??
    project.morphemes.find((morpheme) => morpheme.id === ownerId)
  return !!owner && owner.etymology === etymology && moveItem(etymology.sources, from, to)
}
