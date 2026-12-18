import type { Project } from '$lib/core/model'
import type { ProjectClipboardRef } from '$lib/core/projectFolders'
import { newId } from '$lib/core/factory'
import {
  deleteDirectoryItems,
  directoryMoveTargets,
  directorySelectionCounts,
  moveDirectoryItems
} from '$lib/core/directoryBatch'
import { collectDirectoryExport, directoryFiles, directoryJson } from '$lib/core/directoryExport'
import { t } from '$lib/i18n/index.svelte'
import { sentenceExport, saveSentenceSelection } from './sentenceExport.svelte'
import { platform } from '$lib/platform'
import { projectState } from './project.svelte'
import { ui } from './ui.svelte'

const writable = (project: Project): boolean =>
  projectState.project === project && !projectState.readOnly

function rejected(): false {
  ui.toast(t('directoryBatch.stale'))
  return false
}

function completed(project: Project, message: string): true {
  const revision = projectState.calculationRevision
  ui.toast(message, {
    action: {
      label: t('common.undo'),
      run: () => {
        // 之前的提示条可能还在，不能撤销提示之后的另一笔编辑。
        if (
          !writable(project) ||
          revision !== projectState.calculationRevision ||
          !projectState.canUndo
        ) {
          rejected()
          return
        }
        projectState.undo()
      }
    }
  })
  return true
}

export async function moveDirectorySelection(
  project: Project,
  refs: readonly ProjectClipboardRef[],
  currentId: string,
  rootView: boolean,
  target?: string,
  targetRoot?: boolean
): Promise<boolean> {
  if (!writable(project)) return false
  const picks = refs.map((ref) => ({ ...ref }))
  const folders = picks.some((ref) => ref.kind === 'folder')
  const revision = projectState.calculationRevision
  if (target === undefined) {
    const options = directoryMoveTargets(project, picks).filter(
      (row) => row.id !== currentId || rootView !== (!row.id && folders)
    )
    if (!options.length) {
      ui.toast(t('sharedFolders.invalid'))
      return false
    }
    const choice = await ui.choose(
      t('sharedFolders.move'),
      t('directoryBatch.move', { n: picks.length }),
      [
        ...options.map((row) => ({
          value: 'to:' + row.id,
          label: row.path.join(' / ') || (folders ? t('sharedFolders.root') : 'Default')
        })),
        { value: 'cancel', label: t('common.cancel') }
      ]
    )
    if (!choice?.startsWith('to:')) return false
    target = choice.slice(3)
  }
  if (!writable(project) || revision !== projectState.calculationRevision) return rejected()
  const destination = target
  const done = projectState.transaction(() => {
    if (!moveDirectoryItems(project, picks, destination, targetRoot ?? (!destination && folders)))
      return false
    projectState.touch()
    return true
  })
  if (!done) {
    ui.toast(t('sharedFolders.invalid'))
    return false
  }
  return completed(project, t('directoryBatch.moved', { n: picks.length }))
}

export async function removeDirectorySelection(
  project: Project,
  refs: readonly ProjectClipboardRef[]
): Promise<boolean> {
  if (!writable(project)) return false
  const picks = refs.map((ref) => ({ ...ref }))
  const counts = directorySelectionCounts(project, picks)
  if (!counts) return rejected()
  const revision = projectState.calculationRevision
  if (
    !(await ui.confirm(
      t('common.delete'),
      t(counts.folders ? 'directoryBatch.removeBoth' : 'directoryBatch.removeRecords', counts),
      t('common.delete')
    ))
  )
    return false
  if (!writable(project) || revision !== projectState.calculationRevision) return rejected()
  const done = projectState.transaction(() => {
    if (!deleteDirectoryItems(project, picks)) return false
    projectState.touch()
    return true
  })
  return done
    ? completed(project, t('directoryBatch.removed', { n: counts.folders + counts.records }))
    : rejected()
}

export async function exportDirectorySelection(
  project: Project,
  refs: readonly ProjectClipboardRef[]
): Promise<boolean> {
  if (!writable(project)) return false
  const picks = refs.map((ref) => ({ ...ref }))
  if (!directorySelectionCounts(project, picks)) return rejected()
  const revision = projectState.calculationRevision
  try {
    const selection = collectDirectoryExport(project, picks)
    if (!selection) return rejected()
    const { sentences, docs, phrases } = selection.all
    let format: string | null
    if (sentences.length) {
      const mixed = !!(docs.length || phrases.length)
      const choice = await sentenceExport.ask(project, sentences.length, {
        directory: true,
        entire: mixed || !!selection.folders.length,
        mixed
      })
      if (!choice) return false
      if (!writable(project) || revision !== projectState.calculationRevision) return rejected()
      if (typeof choice === 'object') {
        // 目录快照会移除未选中的父目录 ID。使用原记录解析文字作用域，并保持语料列表的顺序。
        const ids = new Set(sentences.map((s) => s.id))
        const entries = project.sentences.filter((s) => ids.has(s.id))
        if (entries.length !== sentences.length) return rejected()
        return saveSentenceSelection(project, entries, project.meta.name + '-corpus', choice)
      }
      format = choice === 'directory-json' ? 'json' : 'files'
    } else {
      format = await ui.choose(t('common.export'), t('directoryBatch.exportHint'), [
        { value: 'cancel', label: t('common.cancel') },
        { value: 'json', label: 'JSON' },
        { value: 'files', label: t('directoryBatch.files'), primary: true }
      ])
      if (format !== 'json' && format !== 'files') return false
      if (!writable(project) || revision !== projectState.calculationRevision) return rejected()
    }
    // 一个独立子目录，避免同一输出目录多次导出无提示地覆盖旧内容。
    const root = 'Qonlang-' + new Date().toISOString().slice(0, 10) + '-' + newId().slice(0, 12)
    const ok =
      format === 'json'
        ? await platform.saveTextFile(root + '.json', directoryJson(selection))
        : await platform.exportFolder(
            directoryFiles(
              project,
              selection,
              root,
              t('docs.embedMissing'),
              projectState.currentLanguageId
            ),
            root
          )
    if (ok && projectState.project === project) ui.toast(t('dict.exported'))
    return ok
  } catch (error) {
    ui.error(
      t('errors.saveFailed', { msg: error instanceof Error ? error.message : String(error) })
    )
    return false
  }
}
