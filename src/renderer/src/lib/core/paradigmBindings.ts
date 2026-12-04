import type { Paradigm, PartOfSpeech, Project } from './model'
import { bindPosParadigm, ownParadigmIds } from './pos'

/** 旧项目沿用原词类顺序；之后按实际勾选先后把已绑定项置顶。 */
export function orderedParadigmPos(
  project: Pick<Project, 'posList'>,
  paradigm: Pick<Paradigm, 'id' | 'boundPosOrder'>
): PartOfSpeech[] {
  const bound = new Map(
    project.posList
      .filter((pos) => ownParadigmIds(pos).includes(paradigm.id))
      .map((pos) => [pos.id, pos])
  )
  const first: PartOfSpeech[] = []
  for (const id of paradigm.boundPosOrder ?? []) {
    const pos = bound.get(id)
    if (!pos) continue
    first.push(pos)
    bound.delete(id)
  }
  first.push(...bound.values())
  const selected = new Set(first.map((pos) => pos.id))
  return [...first, ...project.posList.filter((pos) => !selected.has(pos.id))]
}

export function setParadigmPosBound(
  project: Pick<Project, 'posList'>,
  paradigm: Paradigm,
  pos: PartOfSpeech,
  on: boolean
): void {
  // 必须在变更成员之前取旧顺序，避免新项按词类原位置插入。
  const before = orderedParadigmPos(project, paradigm)
    .filter((item) => ownParadigmIds(item).includes(paradigm.id) && item.id !== pos.id)
    .map((item) => item.id)
  bindPosParadigm(pos, paradigm.id, on)
  paradigm.boundPosOrder = on ? [...before, pos.id] : before
}
