<script lang="ts">
  import { Files, FileText, Upload, X, Check } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { sentenceExport, type ExportChoice } from '$lib/state/sentenceExport.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import {
    sentenceExtensions,
    type SentenceFormat,
    type SentenceLayout
  } from '$lib/export/sentenceBatch'
  const request = $derived(sentenceExport.request)
  const formats = Object.keys(sentenceExtensions) as SentenceFormat[]
  let format = $state<SentenceFormat | 'directory-files' | 'directory-json'>('leipzig')
  let layout = $state<SentenceLayout>('combined')
  const all = $derived(format === 'directory-files' || format === 'directory-json')
  const tabular = $derived(format === 'csv' || format === 'json')
  $effect(() => {
    if (!request) return
    if (request.project !== projectState.project || projectState.readOnly) {
      sentenceExport.close(null)
      return
    }
    format = request.entire ? 'directory-files' : request.initial.format
    layout = request.initial.layout
  })
  function show(dialog: HTMLDialogElement): { destroy: () => void } {
    dialog.showModal()
    return { destroy: () => dialog.close() }
  }
  function submit(): void {
    const choice: ExportChoice =
      format === 'directory-files' || format === 'directory-json' ? format : { format, layout }
    sentenceExport.close(choice)
  }
</script>

{#if request}
  <dialog
    use:show
    data-sentence-export
    class="card"
    aria-label={t('sharedFolders.batchExport')}
    oncancel={() => sentenceExport.close(null)}
  >
    <form
      onsubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div class="row heading">
        <Upload size={17} />
        <h2 class="grow">{t('sharedFolders.batchExport')}</h2>
        <button
          class="btn ghost icon sm"
          type="button"
          aria-label={t('common.close')}
          onclick={() => sentenceExport.close(null)}><X size={16} /></button
        >
      </div>
      <label class="field"
        ><span class="small">{t('batchExamples.format')}</span>
        <select class="select" data-sentence-format bind:value={format}>
          {#if request.directory}
            <optgroup label={t('batchExamples.all')}>
              <option value="directory-files">{t('directoryBatch.files')}</option>
              {#if request.entire}<option value="directory-json">JSON</option>{/if}
            </optgroup>
          {/if}
          <optgroup label={t('batchExamples.only', { n: request.count })}>
            {#each formats as kind (kind)}
              <option value={kind}
                >{kind === 'leipzig'
                  ? t('batchExamples.leipzig')
                  : kind === 'csv'
                    ? 'CSV'
                    : kind === 'json'
                      ? 'JSON'
                      : t(`corpus.formats.${kind}`)} (.{sentenceExtensions[kind]})</option
              >
            {/each}
          </optgroup>
        </select>
      </label>
      {#if all}
        <p class="small muted">{t('directoryBatch.exportHint')}</p>
      {:else}
        <div class="layouts">
          {#each ['combined', 'separate'] as mode (mode)}
            <button
              type="button"
              data-sentence-layout={mode}
              class:active={layout === mode}
              aria-pressed={layout === mode}
              onclick={() => (layout = mode === 'separate' ? 'separate' : 'combined')}
            >
              <span class="row">
                {#if mode === 'combined'}<FileText size={18} />{:else}<Files size={18} />{/if}
                <strong class="grow"
                  >{t(
                    mode === 'combined' ? 'batchExamples.combined' : 'batchExamples.separate'
                  )}</strong
                >
                {#if layout === mode}<Check size={16} />{/if}
              </span>
              <span class="small"
                >{t(
                  mode === 'combined'
                    ? tabular
                      ? 'batchExamples.structured'
                      : 'batchExamples.blank'
                    : 'batchExamples.zip'
                )}</span
              >
            </button>
          {/each}
        </div>
        {#if request.mixed}<p class="warn small">{t('batchExamples.mixed')}</p>
        {:else if tabular && layout === 'separate'}<p class="muted small">
            {t('batchExamples.standalone')}
          </p>{/if}
      {/if}
      <div class="row foot">
        <span class="small muted grow"
          >{all ? t('batchExamples.all') : t('corpus.selectedN', { n: request.count })}</span
        >
        <button type="button" class="btn" onclick={() => sentenceExport.close(null)}
          >{t('common.cancel')}</button
        >
        <button class="btn primary" data-sentence-export-save type="submit"
          ><Upload size={15} />{t('common.export')}</button
        >
      </div>
    </form>
  </dialog>
{/if}

<style>
  dialog {
    margin: auto;
    inline-size: min(500px, 94vw);
    max-block-size: 90vh;
    padding: 0;
    background: var(--bg-elev);
    color: var(--text);
    box-shadow: var(--shadow-lg);
    overflow: auto;
  }
  dialog::backdrop {
    background: color-mix(in srgb, black 27%, transparent);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 18px;
    container-type: inline-size;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  .heading > :global(svg),
  .layouts :global(svg) {
    color: var(--accent-text);
    flex: none;
  }
  .field {
    margin: 0;
    color: var(--text-2);
  }
  .field select {
    color: var(--text);
  }
  .layouts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .layouts button {
    padding: 12px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    border-radius: var(--radius);
    text-align: start;
    cursor: pointer;
    overflow-wrap: anywhere;
    display: flex;
    flex-direction: column;
    gap: 7px;
    color: var(--text);
  }
  .layouts button:hover,
  .layouts button.active {
    border-color: var(--accent);
  }
  .layouts button.active {
    background: var(--accent-soft);
  }
  .layouts .row {
    inline-size: 100%;
    gap: 6px;
  }
  .layouts strong {
    font-size: 13px;
  }
  .layouts .small {
    color: var(--text-2);
  }
  .foot {
    border-block-start: 1px solid var(--border);
    padding-block-start: 14px;
    flex-wrap: wrap;
  }
  @container (max-width:360px) {
    .layouts {
      grid-template-columns: 1fr;
    }
  }
</style>
