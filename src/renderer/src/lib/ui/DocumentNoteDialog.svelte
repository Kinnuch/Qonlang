<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { ListEnd, MessageSquareText, X, Trash2 } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import type { DocPage } from '$lib/core/model'
  import { notesIn, type NoteKind } from '$lib/core/documentNotes'
  let {
    kind,
    page,
    noteId,
    onapply,
    onclose
  }: {
    kind: NoteKind
    page: DocPage
    noteId?: string
    onapply: (value: string | null) => void
    onclose: () => void
  } = $props()
  let dialog: HTMLDialogElement, field: HTMLTextAreaElement
  let value = $state(untrack(() => (noteId ? (notesIn(page).get(noteId)?.text ?? '') : '')))
  const label = $derived(t(kind === 'footnote' ? 'docs.tools.footnote' : 'docs.tools.sidenote'))
  let confirming = $state(false)
  onMount(() => {
    dialog.showModal()
    field.focus({ preventScroll: true })
    return () => dialog?.close()
  })
</script>

<dialog
  data-doc-note-dialog={kind}
  bind:this={dialog}
  class="card"
  aria-label={label}
  oncancel={onclose}
>
  <form
    onsubmit={(e) => {
      e.preventDefault()
      if (value.trim()) onapply(value.trim())
    }}
  >
    <div class="row">
      {#if kind === 'footnote'}<ListEnd size={17} />{:else}<MessageSquareText size={17} />{/if}
      <h2 class="grow">{label}</h2>
      <button
        class="btn ghost sm icon"
        type="button"
        aria-label={t('common.close')}
        onclick={onclose}><X size={16} /></button
      >
    </div>
    <textarea
      class="textarea"
      rows="4"
      bind:this={field}
      bind:value
      data-doc-note-text
      aria-label={label}
      oninput={() => (confirming = false)}
    ></textarea>
    <div class="row">
      {#if noteId}
        <button
          class="btn danger"
          type="button"
          data-doc-note-remove
          onclick={() => {
            if (confirming) onapply(null)
            else confirming = true
          }}
          ><Trash2 size={14} />{confirming ? t('common.ok') + ' · ' : ''}{t(
            'common.delete'
          )}</button
        >
      {/if}
      <span class="grow"></span>
      <button class="btn" type="button" onclick={onclose}>{t('common.cancel')}</button>
      <button data-doc-note-apply class="btn primary" type="submit" disabled={!value.trim()}
        >{t('common.ok')}</button
      >
    </div>
  </form>
</dialog>

<style>
  dialog {
    margin: auto;
    inline-size: min(460px, 94vw);
    max-block-size: 90vh;
    padding: 0;
    background: var(--bg-elev);
    color: var(--text);
    box-shadow: var(--shadow-lg);
    border: 1px solid var(--border);
    overflow: auto;
  }
  dialog::backdrop {
    background: color-mix(in srgb, black 27%, transparent);
  }
  form {
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  textarea {
    inline-size: 100%;
    min-block-size: 80px;
    max-block-size: 55vh;
    resize: vertical;
  }
</style>
