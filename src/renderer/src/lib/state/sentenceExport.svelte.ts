import type { Project, Sentence } from '$lib/core/model'
import {
  renderSentenceBatch,
  type SentenceFormat,
  type SentenceLayout
} from '$lib/export/sentenceBatch'
import { i18n, t } from '$lib/i18n/index.svelte'
import { platform } from '$lib/platform'
import { projectState } from './project.svelte'
import { ui } from './ui.svelte'

export interface SentenceExportChoice {
  format: SentenceFormat
  layout: SentenceLayout
}
export type ExportChoice = SentenceExportChoice | 'directory-files' | 'directory-json'
interface ExportRequest {
  project: Project
  count: number
  /** 目录导出时保留整包导出选项。混选或含子目录时默认导出全选内容。 */
  directory: boolean
  entire: boolean
  mixed: boolean
  initial: SentenceExportChoice
  resolve: (result: ExportChoice | null) => void
}

class SentenceExportPicker {
  request = $state.raw<ExportRequest | null>(null)
  ask(
    project: Project,
    count: number,
    options: {
      format?: SentenceFormat
      directory?: boolean
      entire?: boolean
      mixed?: boolean
    } = {}
  ): Promise<ExportChoice | null> {
    this.close(null)
    const memo = ui.memo<{
      batchExampleFormat: SentenceFormat
      batchExampleLayout: SentenceLayout
    }>('corpus')
    return new Promise((resolve) => {
      this.request = {
        project,
        count,
        directory: !!options.directory,
        entire: !!options.entire,
        mixed: !!options.mixed,
        initial: {
          format: options.format ?? memo.batchExampleFormat ?? 'leipzig',
          layout: memo.batchExampleLayout ?? 'combined'
        },
        resolve
      }
    })
  }
  close(result: ExportChoice | null): void {
    if (!this.request) return
    const { resolve } = this.request
    this.request = null
    if (result && typeof result === 'object')
      Object.assign(ui.memo('corpus'), {
        batchExampleFormat: result.format,
        batchExampleLayout: result.layout
      })
    resolve(result)
  }
}
export const sentenceExport = new SentenceExportPicker()

/** 只在用户确认并重新核对工程后，才开始排版和弹出保存窗口。 */
export async function saveSentenceSelection(
  project: Project,
  entries: Sentence[],
  name: string,
  choice: SentenceExportChoice
): Promise<boolean> {
  if (projectState.project !== project || projectState.readOnly) return false
  try {
    const output = renderSentenceBatch(project, entries, choice.format, choice.layout, i18n.locale)
    const safe =
      name
        .replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')
        .trim()
        .replace(/[. ]+$/, '') || 'corpus'
    const filename = safe + '.' + output.extension
    const ok =
      'data' in output
        ? await platform.saveBinaryFile(filename, output.data)
        : await platform.saveTextFile(filename, output.text)
    if (ok && projectState.project === project) ui.toast(t('dict.exported'))
    return ok
  } catch (error) {
    ui.error(
      error instanceof RangeError
        ? t('batchExamples.large')
        : t('errors.saveFailed', { msg: error instanceof Error ? error.message : String(error) })
    )
    return false
  }
}

export async function exportSentenceSelection(
  project: Project,
  entries: Sentence[],
  name: string,
  format?: SentenceFormat
): Promise<void> {
  if (project !== projectState.project || projectState.readOnly) return
  if (!entries.length) {
    ui.toast(t('batchExamples.empty'))
    return
  }
  const revision = projectState.calculationRevision
  const choice = await sentenceExport.ask(project, entries.length, { format })
  if (!choice || typeof choice === 'string') return
  if (
    project !== projectState.project ||
    projectState.readOnly ||
    projectState.calculationRevision !== revision
  ) {
    ui.toast(t('directoryBatch.stale'))
    return
  }
  await saveSentenceSelection(project, entries, name, choice)
}
