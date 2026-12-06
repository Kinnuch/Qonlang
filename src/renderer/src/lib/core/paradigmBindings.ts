import type { Id, Lexeme, Paradigm, PartOfSpeech, Project } from './model'
import { bindPosParadigm, ownParadigmIds, posStemSlotList } from './pos'

export function paradigmLanguage(p?: Paradigm | null): Id | null {
  return (p?.appliesToAll ? p.appliesToLanguageId : p?.languageId) ?? null
}

export function setParadigmLanguage(p: Paradigm, id: Id | null): void {
  if (p.appliesToAll) p.appliesToLanguageId = id
  else p.languageId = id
}

/** 切换类型只移交当前有效的范围；旧工程关掉全词构形时曾留下失效的语言编号。 */
export function setParadigmGeneral(p: Paradigm, general: boolean): void {
  if (!!p.appliesToAll === general) return
  const id = paradigmLanguage(p)
  p.appliesToAll = general || undefined
  if (general) delete p.languageId
  else delete p.appliesToLanguageId
  setParadigmLanguage(p, id)
}

/** 没指定语言的构形沿用项目共享范围；顶栏选择全部时可见每套构形。 */
export function paradigmInLanguage(p: Paradigm, languageId: Id | null | undefined): boolean {
  const scope = paradigmLanguage(p)
  return !languageId || !scope || scope === languageId
}

/** 当前测试词有自己的词干；不把其他词条、其他语言的私有词干混入列表。 */
export function paradigmStemNames(
  project: Pick<Project, 'posList'>,
  word: Lexeme | null,
  boundPos: PartOfSpeech[],
  boundWords: Lexeme[]
): string[] {
  const slots = word
    ? posStemSlotList(project, word.posId)
    : boundPos.flatMap((pos) => posStemSlotList(project, pos.id))
  const words = word ? [word] : boundWords
  return [
    ...new Set(
      [
        ...slots.map((slot) => slot.name.trim()),
        ...words.flatMap((entry) => Object.keys(entry.stems)).sort()
      ].filter(Boolean)
    )
  ]
}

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
