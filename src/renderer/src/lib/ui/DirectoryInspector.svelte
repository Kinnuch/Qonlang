<script lang="ts">
  import { FileText, Folder, MessageCircle, Quote } from '@lucide/svelte'
  import { tick } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import type { ProjectRecordKind } from '$lib/core/projectFolders'

  let {
    kind,
    label,
    folders,
    onchange
  }: {
    kind: ProjectRecordKind
    label: string
    folders: boolean
    onchange: (next: boolean) => void
  } = $props()
  const RecordIcon = $derived(kind === 'doc' ? FileText : kind === 'phrase' ? MessageCircle : Quote)

  function change(next: boolean): void {
    if (next === folders) return
    onchange(next)
    void tick().then(() => document.getElementById('inspector-slot')?.scrollTo(0, 0))
  }
</script>

<div
  class="seg inspector-tabs"
  data-directory-inspector={kind}
  data-document-inspector={kind === 'doc' ? '' : undefined}
>
  <button
    type="button"
    class:active={!folders}
    aria-pressed={!folders}
    data-doc-panel={kind === 'doc' ? 'page' : undefined}
    data-phrase-panel={kind === 'phrase' ? 'record' : undefined}
    data-sentence-panel={kind === 'sentence' ? 'record' : undefined}
    onclick={() => change(false)}><RecordIcon size={14} />{label}</button
  >
  <button
    type="button"
    class:active={folders}
    aria-pressed={folders}
    data-doc-panel={kind === 'doc' ? 'folders' : undefined}
    data-phrase-panel={kind === 'phrase' ? 'folders' : undefined}
    data-sentence-panel={kind === 'sentence' ? 'folders' : undefined}
    onclick={() => change(true)}><Folder size={14} />{t('docFolders.title')}</button
  >
</div>

<style>
  .inspector-tabs {
    margin-block-end: 14px;
    max-inline-size: 100%;
  }
  .inspector-tabs button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
</style>
