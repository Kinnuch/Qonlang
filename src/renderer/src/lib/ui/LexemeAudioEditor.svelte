<script lang="ts">
  import { onDestroy } from 'svelte'
  import { FileAudio, Trash2 } from '@lucide/svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { now } from '$lib/core/factory'
  import type { Lexeme } from '$lib/core/model'
  import { readLexemeAudio, recordingAccept, type LexemeRecording } from '$lib/core/lexemeAudio'
  import LexemeAudioButton from './LexemeAudioButton.svelte'

  let { lexeme }: { lexeme: Lexeme } = $props()
  let input: HTMLInputElement
  let pending = $state(false)
  const lifetime = new AbortController()
  onDestroy(() => lifetime.abort())

  function change(next?: LexemeRecording): void {
    if (
      projectState.readOnly ||
      !ui.builtinOn('voice-support') ||
      !projectState.project?.lexemes.includes(lexeme)
    )
      return
    projectState.transaction(() => {
      if (next) lexeme.recording = next
      else delete lexeme.recording
      lexeme.updatedAt = now()
      projectState.touch()
    })
  }
  async function attach(): Promise<void> {
    const file = input.files?.[0]
    input.value = ''
    if (!file || pending || projectState.readOnly) return
    const owner = projectState.project
    const selected = lexeme
    const previous = lexeme.recording
    pending = true
    try {
      const next = await readLexemeAudio(file, lifetime.signal)
      if (
        !lifetime.signal.aborted &&
        owner === projectState.project &&
        selected === lexeme &&
        previous === selected.recording
      )
        change(next)
    } catch {
      if (!lifetime.signal.aborted) ui.toast(t('voiceSupport.invalid'))
    } finally {
      pending = false
    }
  }
</script>

<div class="recording" data-lexeme-recording={lexeme.id}>
  <input
    type="file"
    accept={recordingAccept}
    data-recording-file
    hidden
    bind:this={input}
    disabled={pending || projectState.readOnly}
    onchange={attach}
  />
  <div class="row tools">
    <span class="small muted grow">{t('voiceSupport.recording')}</span>
    <button
      type="button"
      class="btn sm"
      data-attach-recording
      onclick={() => input.click()}
      disabled={pending || projectState.readOnly}
    >
      <FileAudio size={14} />{t(
        pending
          ? 'voiceSupport.loading'
          : lexeme.recording
            ? 'voiceSupport.replace'
            : 'voiceSupport.add'
      )}
    </button>
  </div>
  {#if lexeme.recording}
    <div class="row attached">
      <LexemeAudioButton {lexeme} />
      <span class="grow small file-name" title={lexeme.recording.name}>{lexeme.recording.name}</span
      >
      <button
        type="button"
        class="btn ghost icon sm danger"
        aria-label={t('voiceSupport.remove')}
        title={t('voiceSupport.remove')}
        data-remove-recording
        disabled={pending || projectState.readOnly}
        onclick={() => change()}><Trash2 size={14} /></button
      >
    </div>
  {/if}
  <span class="small muted">{t('voiceSupport.sharing')}</span>
</div>

<style>
  .recording {
    display: grid;
    gap: 5px;
    min-inline-size: 0;
    margin-block: 5px 8px;
    padding-block-start: 8px;
    border-block-start: 1px solid var(--border);
  }
  .tools {
    flex-wrap: wrap;
  }
  .tools .grow {
    flex-basis: 6em;
    overflow-wrap: anywhere;
  }
  .tools .btn {
    white-space: normal;
    text-align: start;
    max-inline-size: 100%;
  }
  .attached {
    border-radius: var(--radius-sm);
    background: var(--bg-sunken);
    padding: 4px;
    gap: 5px;
  }
  .file-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
