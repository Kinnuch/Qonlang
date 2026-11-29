import type { Etymology, Id, Lexeme, Project, Sense } from './model'
import { moveItem } from './move'

export interface RemovedLexemeSense {
  owner: Lexeme
  sense: Sense
  index: number
}

/** 按稳定ID删除；最后一条也可删除，空数组仍可继续添加义项。 */
export function removeLexemeSense(
  project: Project,
  owner: Lexeme,
  senseId: Id
): RemovedLexemeSense | null {
  if (project.meta.readOnly || !project.lexemes.includes(owner)) return null
  const index = owner.senses.findIndex((sense) => sense.id === senseId)
  if (index < 0) return null
  const [sense] = owner.senses.splice(index, 1)
  return { owner, sense, index }
}

/** 仅恢复原词条中的这一项，不覆盖删除后新添的义项或其它编辑。 */
export function restoreLexemeSense(project: Project, removed: RemovedLexemeSense): boolean {
  const { owner, sense, index } = removed
  if (
    project.meta.readOnly ||
    !project.lexemes.includes(owner) ||
    owner.senses.some((item) => item.id === sense.id)
  )
    return false
  owner.senses.splice(Math.min(index, owner.senses.length), 0, sense)
  return true
}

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
