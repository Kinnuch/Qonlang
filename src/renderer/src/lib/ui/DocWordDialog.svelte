<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { parseDocEmbed } from '$lib/core/docEmbeds'
  import type { DocumentWordRequest } from './documentSelectionLookup'
  import DocEmbedCreate from './DocEmbedCreate.svelte'

  let { request, onclose }: { request: DocumentWordRequest; onclose: () => void } = $props()
  let dialog: HTMLDialogElement
  let complete = false
  let created: string | undefined
  onMount(() => {
    dialog.showModal()
    const field = dialog.querySelector<HTMLInputElement>('[data-doc-create-text]')
    field?.focus({ preventScroll: true })
    field?.select()
    return () => dialog?.close()
  })
  // 复用嵌入的词条表单，但不改写正文、不插入链接。
  function create(add: () => string): void {
    if (
      complete ||
      projectState.readOnly ||
      projectState.project !== request.project ||
      !request.project.docs.some((d) => d.id === request.docId)
    )
      return
    projectState.transaction(() => {
      const token = add()
      if (!token) return
      created = parseDocEmbed(token.slice(2, -2))?.id
      projectState.touch()
    })
  }
  function finish(): void {
    if (complete) return
    complete = true
    const done = request.complete
    onclose()
    void tick().then(() => done(created))
  }
</script>

<dialog
  class="card"
  bind:this={dialog}
  data-doc-word-dialog
  aria-label={t('hoverCreate.add', { word: request.word })}
  oncancel={finish}
>
  <DocEmbedCreate
    project={request.project}
    kind="lexeme"
    label={t('docs.kinds.lexeme')}
    query={request.word}
    word=""
    languageId={request.languageId}
    lexiconOnly
    oncreate={create}
    oncancel={finish}
    onclose={finish}
  />
</dialog>

<style>
  dialog {
    inline-size: min(560px, 90vw);
    max-block-size: calc(100vh - 48px);
    padding: 0;
    color: var(--text);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
</style>
