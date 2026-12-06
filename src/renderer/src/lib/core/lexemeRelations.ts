import { ETYMOLOGY_TYPES, type Id, type Lexeme, type LexemeRelation, type Project } from './model'

export function availableRelationKinds(project: Project): string[] {
  return [
    ...new Set([
      'synonym',
      'antonym',
      'related',
      ...ETYMOLOGY_TYPES,
      ...project.lexemes.flatMap((word) => word.relations.map((r) => r.kind))
    ])
  ].filter(Boolean)
}

export function isReciprocal(kind: string): boolean {
  return kind === 'synonym' || kind === 'antonym'
}

function same(a: LexemeRelation, b: LexemeRelation): boolean {
  return a.lexemeId === b.lexemeId && a.kind === b.kind
}

/** 同、反义关系是无向的。从历史文件、复制或导入的单向记录补齐另一侧。 */
export function syncReciprocalRelations(project: Project, words = project.lexemes): void {
  const byId = new Map(project.lexemes.map((word) => [word.id, word]))
  for (const word of words) {
    for (const relation of word.relations) {
      if (!isReciprocal(relation.kind) || word.id === relation.lexemeId) continue
      const peer = byId.get(relation.lexemeId)
      const reverse = { kind: relation.kind, lexemeId: word.id }
      if (peer && !peer.relations.some((r) => same(r, reverse))) peer.relations.push(reverse)
    }
  }
}

/** 改目标、改类型与删除走同一个入口，避免旧的反向关系悬挂。 */
export function updateLexemeRelation(
  project: Project,
  owner: Lexeme,
  index: number,
  next: LexemeRelation | null
): void {
  const old = owner.relations[index]
  if (!old || (next && same(old, next))) return
  const duplicate = next?.lexemeId && owner.relations.some((r, i) => i !== index && same(r, next))
  if (!next || duplicate) owner.relations.splice(index, 1)
  else owner.relations[index] = next
  if (isReciprocal(old.kind) && old.lexemeId && !owner.relations.some((r) => same(r, old))) {
    const peer = project.lexemes.find((word) => word.id === old.lexemeId)
    if (peer)
      peer.relations = peer.relations.filter((r) => r.kind !== old.kind || r.lexemeId !== owner.id)
  }
  if (next && isReciprocal(next.kind)) syncReciprocalRelations(project, [owner])
}

export function removeReciprocalTargets(project: Project, removed: ReadonlySet<Id>): void {
  for (const word of project.lexemes) {
    if (word.relations.some((r) => isReciprocal(r.kind) && removed.has(r.lexemeId))) {
      word.relations = word.relations.filter(
        (r) => !isReciprocal(r.kind) || !removed.has(r.lexemeId)
      )
    }
  }
}
