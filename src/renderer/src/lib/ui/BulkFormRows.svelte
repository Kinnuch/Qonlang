<script lang="ts">
  import type { Lexeme, Project } from '$lib/core/model'
  import { formRowOptions, updateFormRows } from '$lib/core/paradigmForms'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { X } from '@lucide/svelte'
  import { untrack } from 'svelte'
  let { project, words, onclose }: { project: Project; words: Lexeme[]; onclose: () => void } =
    $props()
  const owner = untrack(() => project)
  const writable = $derived(projectState.project === owner && !projectState.readOnly)
  const options = $derived(formRowOptions(owner, words))
  let operation = $state<'add' | 'remove'>('add'),
    search = $state(''),
    names = $state('')
  let selected = $state(new Set<string>())
  const shown = $derived(
    options.filter((row) => row.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  )
  $effect(() => {
    void search
    selected = new Set()
  })
  function toggle(id: string, on: boolean): void {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    selected = next
  }
  async function apply(): Promise<void> {
    if (!writable) return
    const revision = projectState.revision,
      refs = options.filter((row) => selected.has(row.id)).map((row) => row.ref)
    const extra =
      operation === 'add'
        ? names
            .split(/\r\n|[\n\r\u2028\u2029]/)
            .map((v) => v.trim())
            .filter(Boolean)
        : []
    if (!refs.length && !extra.length) return
    if (
      operation === 'remove' &&
      !(await ui.confirm(
        t('paradigmTools.removeTitle'),
        t('paradigmTools.removeBody', { n: words.length, rows: refs.length })
      ))
    )
      return
    if (!writable || revision !== projectState.revision) return
    const result = updateFormRows(owner, words, refs, operation, extra)
    if (result.words) projectState.touch()
    ui.toast(t('paradigmTools.rowsDone', { n: result.words, rows: result.rows }))
    onclose()
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (
      e.key === 'Escape' &&
      !e.defaultPrevented &&
      !ui.confirmReq &&
      !ui.chooseReq &&
      !ui.promptReq
    ) {
      e.stopPropagation()
      onclose()
    }
  }}
/>
<div class="backdrop" role="presentation" onclick={onclose}></div>
<div
  class="dialog card"
  role="dialog"
  aria-modal="true"
  aria-label={t('paradigmTools.rowsTitle')}
  tabindex="-1"
  data-bulk-form-rows
>
  <div class="row">
    <h3 class="grow">{t('paradigmTools.rowsTitle')}</h3>
    <button type="button" class="btn ghost icon" aria-label={t('common.close')} onclick={onclose}
      ><X size={16} /></button
    >
  </div>
  <div class="row">
    <span class="small">{t('lexicon.selectedN', { n: words.length })}</span><span class="grow"
    ></span>
    <div class="seg">
      <button
        class:active={operation === 'add'}
        data-form-mode="add"
        onclick={() => (operation = 'add')}>{t('paradigmTools.addRows')}</button
      >
      <button
        class:active={operation === 'remove'}
        data-form-mode="remove"
        onclick={() => (operation = 'remove')}>{t('paradigmTools.removeRows')}</button
      >
    </div>
  </div>
  <p class="small muted">{t('paradigmTools.rowsHint')}</p>
  <input class="input" placeholder={t('common.search')} bind:value={search} data-form-row-search />
  <div class="row">
    <button class="btn ghost sm" onclick={() => (selected = new Set(shown.map((row) => row.id)))}
      >{t('paradigmTools.allShown')}</button
    >
    <button class="btn ghost sm" onclick={() => (selected = new Set())}>{t('common.clear')}</button>
  </div>
  <div class="choices">
    {#each shown as row (row.id)}<label class="row">
        <input
          type="checkbox"
          data-form-row-option={row.id}
          checked={selected.has(row.id)}
          onchange={(e) => toggle(row.id, e.currentTarget.checked)}
          disabled={!writable}
        />
        <span class="grow">{row.label}</span><span class="small muted"
          >{row.ref.kind === 'slot' ? t('paradigmTools.preset') : t('paradigmTools.custom')} · {row.available}/{words.length}</span
        >
      </label>{/each}
  </div>
  {#if operation === 'add'}<label class="field"
      ><span>{t('paradigmTools.newRows')}</span>
      <textarea
        class="textarea"
        rows="3"
        bind:value={names}
        data-new-form-rows
        placeholder={t('paradigmTools.newRowsHint')}
      ></textarea></label
    >{/if}
  <div class="row end">
    <button class="btn" onclick={onclose}>{t('common.cancel')}</button>
    <button
      class="btn primary"
      data-apply-form-rows
      disabled={!writable || (!selected.size && !(operation === 'add' && names.trim()))}
      onclick={apply}>{t('common.ok')}</button
    >
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: #0005;
    z-index: 92;
  }
  .dialog {
    position: fixed;
    z-index: 93;
    inset-inline-start: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(640px, calc(100vw - 32px));
    max-height: 90vh;
    overflow: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h3,
  p {
    margin: 0;
  }
  .choices {
    max-height: 260px;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .choices label {
    padding: 4px 2px;
    align-items: flex-start;
  }
  .end {
    justify-content: flex-end;
  }
</style>
