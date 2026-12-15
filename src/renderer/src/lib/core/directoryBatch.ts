import type { Id, Project, ProjectFolder } from './model'
import { createFolderIndex, type FolderTreeIndex } from './folderTree'
import { directoryCollections } from './projectDirectory'
import {
  ensureProjectFolders,
  normalizeProjectFolders,
  projectFolderOf,
  projectFolders,
  type ProjectClipboardRef,
  type ProjectRecord,
  type ProjectRecordKind
} from './projectFolders'

type Ref = ProjectClipboardRef
interface Selection {
  folders: Set<Id>
  records: Record<ProjectRecordKind, Set<Id>>
  count: number
}

// 同一 ID 可以分别出现在不同类型中。无效或有歧义的选择必须整批拒绝。
function selection(project: Project, refs: readonly Ref[]): Selection | null {
  if (!refs.length || project.meta.readOnly) return null
  const folders = new Set<Id>()
  const records: Selection['records'] = { sentence: new Set(), phrase: new Set(), doc: new Set() }
  for (const ref of refs) {
    if (!ref.id) return null
    if (ref.kind === 'folder') folders.add(ref.id)
    else if (Object.hasOwn(records, ref.kind)) records[ref.kind].add(ref.id)
    else return null
  }
  const rows = projectFolders(project)
  if (folders.size) {
    const valid = new Set(rows.map((row) => row.id))
    if ([...folders].some((id) => !valid.has(id))) return null
    if (project.folders && project.folders.filter((f) => folders.has(f.id)).length !== folders.size)
      return null
  }
  let count = folders.size
  for (const [kind, list] of directoryCollections(project, 'all')) {
    const ids = records[kind]
    if (!ids.size) continue
    const hit = new Set<Id>()
    for (const item of list)
      if (ids.has(item.id)) {
        if (hit.has(item.id)) return null
        hit.add(item.id)
      }
    if (hit.size !== ids.size) return null
    count += ids.size
  }
  return { folders, records, count }
}

export function directorySelectionCounts(
  project: Project,
  refs: readonly Ref[]
): { folders: number; records: number } | null {
  const picked = selection(project, refs)
  return picked
    ? { folders: picked.folders.size, records: picked.count - picked.folders.size }
    : null
}

interface MovePlan {
  index: FolderTreeIndex<ProjectFolder>
  blocked: Set<Id>
  roots: ProjectFolder[]
  records: ProjectRecord[]
}
function movePlan(project: Project, refs: readonly Ref[]): MovePlan | null {
  const selected = selection(project, refs)
  if (!selected) return null
  const folders = projectFolders(project)
  const index = createFolderIndex(folders)
  const roots = folders.filter(
    (f) =>
      selected.folders.has(f.id) && !index.ancestors(f.id).some((p) => selected.folders.has(p.id))
  )
  const included = new Set<Id>()
  for (const folder of roots)
    for (const id of index.normalizedDescendants(folder.id)) included.add(id)
  const rootNames = new Set(roots.map((row) => row.name))
  if (rootNames.size !== roots.length) return null
  const blocked = new Set(included)
  if ([...rootNames].some((name) => name.toLowerCase() === 'default')) blocked.add('')
  for (const row of folders) {
    if (!included.has(row.id) && rootNames.has(row.name)) blocked.add(row.parentId ?? '')
  }
  // 选中整个目录时，子树里的记录仍留在原位置，不提升到新目录的顶层。
  const records: ProjectRecord[] = []
  const current = new Set(roots.map((f) => f.parentId ?? ''))
  for (const [kind, list] of directoryCollections(project, 'all')) {
    const ids = selected.records[kind]
    if (!ids.size) continue
    for (const item of list) {
      if (!ids.has(item.id)) continue
      const parent =
        project.folders === undefined ? projectFolderOf(project, item) : (item.folderId ?? '')
      if (!included.has(parent)) {
        records.push(item)
        current.add(parent)
      }
    }
  }
  if (current.size === 1) blocked.add([...current][0])
  return { index, blocked, roots, records }
}

export function directoryMoveTargets(
  project: Project,
  refs: readonly Ref[]
): { id: string; path: string[] }[] {
  const plan = movePlan(project, refs)
  if (!plan) return []
  return ['', ...plan.index.nodes.keys()]
    .filter((id) => !plan.blocked.has(id))
    .map((id) => ({
      id,
      path: plan.index.path(id).map((f) => f.name)
    }))
}

export function moveDirectoryItems(
  project: Project,
  refs: readonly Ref[],
  target: Id,
  rootTarget = false
): boolean {
  const plan = movePlan(project, refs)
  if (
    !plan ||
    plan.blocked.has(target) ||
    !plan.index.has(target) ||
    (rootTarget && !!target) ||
    (!target && !rootTarget && plan.roots.length)
  )
    return false
  // 全部验证后才改项目。根目录只容纳目录，移至根层的独立记录进入 Default。
  const rows = ensureProjectFolders(project)
  if (plan.roots.length) {
    const ids = new Set(plan.roots.map((row) => row.id))
    const moving = rows.filter((row) => ids.has(row.id))
    for (const row of moving) {
      if (target) row.parentId = target
      else delete row.parentId
    }
    project.folders = [...rows.filter((row) => !ids.has(row.id)), ...moving]
  }
  for (const item of plan.records) {
    if (target) item.folderId = target
    else delete item.folderId
  }
  return true
}

/** 和单个删除一致，只删显式选中的记录。未选中的内容提升至最近的保留父级。 */
export function deleteDirectoryItems(project: Project, refs: readonly Ref[]): boolean {
  const picked = selection(project, refs)
  if (!picked) return false
  const { folders, records } = picked
  if (folders.size) {
    const rows = ensureProjectFolders(project)
    const index = createFolderIndex(rows)
    const mapped = new Map<Id, Id>()
    const remainingParent = (id: Id): Id => {
      const path: Id[] = []
      while (folders.has(id) && !mapped.has(id)) {
        path.push(id)
        id = index.parent(id)
      }
      const parent = mapped.get(id) ?? id
      for (const key of path) mapped.set(key, parent)
      return parent
    }
    // 原有同级目录优先保留名称。只给提升过来的同名目录添加序号，顺序仍按旧位置。
    const keep: ProjectFolder[] = [],
      lift: ProjectFolder[] = []
    for (const row of rows) {
      if (folders.has(row.id)) continue
      if (!row.parentId || !folders.has(row.parentId)) {
        keep.push(row)
        continue
      }
      const parent = remainingParent(row.parentId)
      const next = { ...row }
      if (parent) next.parentId = parent
      else delete next.parentId
      lift.push(next)
    }
    const normalized = new Map(normalizeProjectFolders([...keep, ...lift]).map((f) => [f.id, f]))
    project.folders = rows
      .filter((row) => !folders.has(row.id))
      .map((row) => normalized.get(row.id)!)
    for (const [kind, list] of directoryCollections(project, 'all'))
      for (const item of list) {
        if (records[kind].has(item.id) || !item.folderId || !folders.has(item.folderId)) continue
        const parent = remainingParent(item.folderId)
        if (parent) item.folderId = parent
        else delete item.folderId
      }
  }
  if (records.sentence.size)
    project.sentences = project.sentences.filter((row) => !records.sentence.has(row.id))
  if (records.phrase.size)
    project.phrasebook = project.phrasebook.filter((row) => !records.phrase.has(row.id))
  if (records.doc.size) project.docs = project.docs.filter((row) => !records.doc.has(row.id))
  return true
}
