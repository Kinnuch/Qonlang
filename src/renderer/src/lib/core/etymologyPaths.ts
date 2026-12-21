import type { Etymology, Lexeme, Id, Project } from './model'
import { canonicalG } from '../ipa/equivalence'
import { etymologyText } from './etymology'

type Owner = Pick<Lexeme, 'etymology' | 'alternativeEtymologies'>
export function etymologyPaths(owner: Owner): Etymology[] {
  return [owner.etymology, ...(owner.alternativeEtymologies ?? [])]
}

export function hasEtymology(path: Etymology): boolean {
  return (
    path.type !== 'unknown' ||
    !!path.notes.trim() ||
    !!path.sources.length ||
    path.stages.some((s) => !!(s.form.trim() || s.type?.trim() || s.notes?.trim() || s.stage))
  )
}

function normalized(text: string | undefined): string {
  return canonicalG((text ?? '').normalize('NFC').trim())
}
function stageKey(path: Etymology): string {
  return JSON.stringify(
    path.stages.map((s) => [normalized(s.form), s.stage?.trim() || '', s.type?.trim() ?? ''])
  )
}

/** 不用来源或中间态对象的临时 ID 判断同一条路径。顺序、阶段和类别均有意义。 */
function pathKey(path: Etymology): string {
  return JSON.stringify([
    path.type.trim(),
    path.sources.map((s) =>
      s.kind === 'external'
        ? [s.kind, s.language?.trim() ?? '', normalized(s.form), s.meaning?.trim() ?? '']
        : s.kind === 'lexeme'
          ? [s.kind, s.id, s.formKey ?? '', normalized(s.form)]
          : [s.kind, s.id]
    ),
    stageKey(path)
  ])
}

export function pathLabel(project: Project, path: Etymology, lemma: string): string {
  return etymologyText(project, path, lemma, true).replaceAll(' > ', ' → ')
}

export function stageForms(owner: Owner): string[] {
  return etymologyPaths(owner).flatMap((path) =>
    path.stages.map((s) => s.form.trim()).filter(Boolean)
  )
}

function combinedNote(a: string, b: string): string {
  return !a ? b : !b || a === b ? a : a + '\n' + b
}

/** 先计算预览，不更改原词条。只有整条路径一致才合并，避免把平行路径错误串成先后阶段。 */
export function planEtymologyMerge(words: readonly Lexeme[]): {
  paths: Etymology[]
  differentStages: boolean
} {
  const paths = new Map<string, Etymology>()
  const stages = new Set<string>()
  for (const word of words) {
    const ids = new Set(word.senses.map((s) => s.id))
    for (const path of etymologyPaths(word)) {
      if (!hasEtymology(path)) continue
      const key = pathKey(path),
        before = paths.get(key)
      stages.add(stageKey(path))
      const associated = path.senseIds?.filter((id) => ids.has(id))
      const senseIds = associated ?? [...ids]
      if (!before) {
        paths.set(key, {
          ...path,
          sources: path.sources.map((s) => ({ ...s })),
          stages: path.stages.map((s) => ({ ...s })),
          senseIds
        })
      } else {
        before.senseIds = [...new Set([...(before.senseIds ?? []), ...senseIds])]
        before.notes = combinedNote(before.notes, path.notes)
        path.stages.forEach((s, i) => {
          before.stages[i].notes = combinedNote(before.stages[i].notes, s.notes)
        })
      }
    }
  }
  const result = [...paths.values()]
  if (
    result.length === 1 &&
    words.every((word) => word.senses.every((s) => result[0].senseIds?.includes(s.id)))
  )
    delete result[0].senseIds
  return { paths: result, differentStages: stages.size > 1 }
}

export function applyEtymologyMerge(target: Lexeme, paths: Etymology[]): void {
  if (!paths.length) return
  const ids = new Set(target.senses.map((s) => s.id))
  for (const path of paths) {
    if (path.senseIds) path.senseIds = path.senseIds.filter((id) => ids.has(id))
  }
  target.etymology = paths[0]
  if (paths.length > 1) target.alternativeEtymologies = paths.slice(1)
  else delete target.alternativeEtymologies
}

export function pathSenses(word: Lexeme, path: Etymology): number[] {
  const ids = new Set<Id>(path.senseIds ?? [])
  return word.senses.flatMap((s, i) => (ids.has(s.id) ? [i] : []))
}
