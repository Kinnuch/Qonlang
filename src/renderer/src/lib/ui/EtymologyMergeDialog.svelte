<script lang="ts">
  import { onMount } from 'svelte'
  import { Merge, X } from '@lucide/svelte'
  import { t, pickText } from '$lib/i18n/index.svelte'
  import type { Project, Lexeme } from '$lib/core/model'
  import { etymologyPaths, hasEtymology, pathLabel } from '$lib/core/etymologyPaths'
  import { historyChain } from '$lib/core/history'
  import { etymologyTypeLabel } from './labels'
  let {
    project,
    words,
    differentStages,
    onmerge,
    oncancel
  }: {
    project: Project
    words: Lexeme[]
    differentStages: boolean
    onmerge: () => void
    oncancel: () => void
  } = $props()
  let box: HTMLDialogElement
  onMount(() => {
    box.showModal()
    box.querySelector<HTMLButtonElement>('[data-cancel-merge]')?.focus()
  })
</script>

<dialog
  class="card merge-dialog"
  data-merge-paths
  bind:this={box}
  aria-label={t('evolutionPaths.paths')}
  {oncancel}
>
  <div class="row top">
    <Merge size={18} /><strong class="grow"
      >{t(differentStages ? 'evolutionPaths.different' : 'evolutionPaths.origins')}</strong
    ><button class="btn ghost icon sm" aria-label={t('common.close')} onclick={oncancel}
      ><X size={15} /></button
    >
  </div>
  <p class="small muted">{t('evolutionPaths.keepHint', { n: words.length })}</p>
  <div class="paths">
    {#each words as word (word.id)}
      <section>
        <div class="row">
          <b class="data">{word.lemma}</b>
          <span class="small"
            >{word.senses
              .map((s) => pickText(s.definition, project.settings.glossLanguages))
              .filter(Boolean)
              .join(' · ')}</span
          >
        </div>
        {#each etymologyPaths(word) as path (path)}
          {@const computed = historyChain(project, word, path)}
          <div class="route" data-merge-route>
            <span class="small muted">{etymologyTypeLabel(path.type)}</span>
            <span class="data"
              >{hasEtymology(path) ? pathLabel(project, path, word.lemma) : t('common.none')}</span
            >
          </div>
          {#if computed && computed.steps.length > 2}<div class="small muted">
              {computed.ruleSetName} ·
              <span class="data">{computed.steps.map((step) => step.form).join(' → ')}</span>
            </div>{/if}
          {#if path.notes}<div class="small muted">{path.notes}</div>{/if}
        {/each}
      </section>
    {/each}
  </div>
  <div class="row actions">
    <button class="btn" data-cancel-merge onclick={oncancel}>{t('common.cancel')}</button>
    <button class="btn primary" data-keep-paths onclick={onmerge}
      ><Merge size={15} />{t('evolutionPaths.keep')}</button
    >
  </div>
</dialog>

<style>
  .merge-dialog {
    inline-size: min(510px, 92vw);
    max-block-size: 85vh;
    margin: auto;
    inset: 0;
    box-shadow: var(--shadow-lg);
    color: var(--text);
    background: var(--bg-elev);
    border: 1px solid var(--border);
    padding: 18px;
  }
  .merge-dialog[open] {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .merge-dialog::backdrop {
    background: rgb(0 0 0/0.26);
  }
  .top :global(svg:first-child) {
    color: var(--accent-text);
  }
  .paths {
    overflow: auto;
    min-block-size: 0;
    display: grid;
    gap: 8px;
  }
  section {
    padding: 12px;
    background: var(--bg-sunken);
    border-radius: var(--radius-sm);
    overflow-wrap: anywhere;
  }
  .route {
    display: flex;
    gap: 9px;
    align-items: baseline;
    flex-wrap: wrap;
    line-height: 1.6;
    margin-block-start: 4px;
  }
  .route .data {
    color: var(--accent-text);
    font-size: 16px;
  }
  .actions {
    justify-content: flex-end;
    flex-wrap: wrap;
  }
  .actions button {
    white-space: normal;
  }
  p {
    margin: 0;
    line-height: 1.6;
  }
</style>
