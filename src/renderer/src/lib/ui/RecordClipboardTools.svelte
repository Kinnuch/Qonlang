<script lang="ts">
  import type { Project, Id } from '$lib/core/model'
  import type { RecordClipboardKind } from '$lib/core/recordClipboard'
  import type { ProjectRecordKind } from '$lib/core/projectFolders'
  import {
    clipboardRecordEventAllowed,
    directoryClipboardTarget,
    copyRecords,
    pasteRecords,
    copyProjectRecords,
    pasteProjectRecords
  } from '$lib/state/recordClipboard.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { Copy, Scissors, ClipboardPaste } from '@lucide/svelte'
  import {
    matchesShortcut,
    defaultShortcut,
    shortcutLabel,
    shortcutCapture
  } from '$lib/state/shortcuts.svelte'
  let {
    project,
    kind,
    ids,
    targetLanguageId = null,
    folderId = '',
    enabled = true,
    controls = true,
    listen = true,
    onpasted = () => {},
    onconfirm
  }: {
    project: Project
    kind: RecordClipboardKind | ProjectRecordKind
    ids: Id[]
    targetLanguageId?: Id | null
    folderId?: Id
    enabled?: boolean
    controls?: boolean
    listen?: boolean
    onpasted?: (ids: Id[]) => void
    onconfirm?: () => void
  } = $props()
  const writable = $derived(enabled && projectState.project === project && !projectState.readOnly)
  async function copy(mode: 'copy' | 'cut', event?: ClipboardEvent): Promise<void> {
    if (!writable || !ids.length) return
    if (kind === 'sentence' || kind === 'phrase' || kind === 'doc')
      await copyProjectRecords(
        project,
        ids.map((id) => ({ kind: kind as ProjectRecordKind, id })),
        mode,
        event
      )
    else await copyRecords(project, kind, ids, mode, event)
  }
  async function paste(event?: ClipboardEvent): Promise<void> {
    if (!writable) return
    const owner = project
    const targetKind = kind,
      targetFolder = folderId,
      targetLanguage = targetLanguageId
    const stillValid = (): boolean =>
      writable &&
      project === owner &&
      kind === targetKind &&
      folderId === targetFolder &&
      targetLanguageId === targetLanguage
    if (kind === 'sentence' || kind === 'phrase' || kind === 'doc') {
      const result = await pasteProjectRecords(owner, folderId, event, stillValid, {
        allowFolders: !!folderId
      })
      if (result?.ok && projectState.project === owner)
        onpasted(result.refs.filter((r) => r.kind === kind).map((r) => r.id))
    } else {
      const result = await pasteRecords(owner, kind, targetLanguageId, event, stillValid)
      if (result?.ok && projectState.project === owner) onpasted(result.ids)
    }
  }
  function accepts(event: Event): boolean {
    return listen && clipboardRecordEventAllowed(event) && !directoryClipboardTarget(event)
  }
  function eventCopy(e: ClipboardEvent, mode: 'copy' | 'cut'): void {
    if (accepts(e)) void copy(mode, e)
  }
</script>

<svelte:document
  onkeydowncapture={(e) => {
    if (!enabled || shortcutCapture.active || !accepts(e)) return
    const copyKey = matchesShortcut('recordCopy', e),
      cutKey = matchesShortcut('recordCut', e),
      pasteKey = matchesShortcut('recordPaste', e),
      confirmKey = matchesShortcut('recordConfirm', e)
    if (!copyKey && !cutKey && !pasteKey && !confirmKey) {
      if (
        defaultShortcut('recordCopy', e) ||
        defaultShortcut('recordCut', e) ||
        defaultShortcut('recordPaste', e) ||
        defaultShortcut('recordConfirm', e)
      )
        e.preventDefault()
      return
    }
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (copyKey) void copy('copy')
    else if (cutKey) void copy('cut')
    else if (pasteKey) void paste()
    else if (confirmKey && onconfirm && writable && ids.length) onconfirm()
  }}
  oncopy={(e) => eventCopy(e, 'copy')}
  oncut={(e) => eventCopy(e, 'cut')}
  onpaste={(e) => {
    if (accepts(e)) void paste(e)
  }}
/>
{#if controls}<span class="clipboard-tools" data-record-clipboard={kind}>
    <button
      class="btn ghost sm"
      data-record-copy
      disabled={!writable || !ids.length}
      title={shortcutLabel('recordCopy')}
      onclick={() => void copy('copy')}><Copy size={13} />{t('clipboard.copy')}</button
    >
    <button
      class="btn ghost sm"
      data-record-cut
      disabled={!writable || !ids.length}
      title={shortcutLabel('recordCut')}
      onclick={() => void copy('cut')}><Scissors size={13} />{t('clipboard.cut')}</button
    >
    <button
      class="btn ghost sm"
      data-record-paste
      disabled={!writable}
      title={shortcutLabel('recordPaste')}
      onclick={() => void paste()}><ClipboardPaste size={13} />{t('clipboard.paste')}</button
    >
  </span>{/if}

<style>
  .clipboard-tools {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px;
    max-width: 100%;
  }
</style>
