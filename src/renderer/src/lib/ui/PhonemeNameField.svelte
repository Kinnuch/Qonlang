<script lang="ts">
  import { tick } from 'svelte'
  import { Pencil, RotateCcw, Wand2 } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import type { Phoneme } from '$lib/core/model'
  import { projectState } from '$lib/state/project.svelte'
  import { phonemeLabels } from '$lib/ipa/phonemeLabels'
  let { phoneme: p }: { phoneme: Phoneme } = $props()
  const auto = $derived(phonemeLabels(p.symbol))
  const id = $props.id()
  let editing = $state(false)
  let field = $state<HTMLInputElement>()
  async function edit(): Promise<void> {
    if (projectState.readOnly) return
    editing = true
    await tick()
    field?.focus({ preventScroll: true })
    field?.select()
  }
  function update(value: string): void {
    if (projectState.readOnly) return
    if (value.trim()) p.customName = value
    else delete p.customName
    projectState.touch()
  }
  function reset(): void {
    if (projectState.readOnly) return
    if (p.customName) update('')
    editing = false
  }
</script>

<div class="phoneme-name" data-phoneme-name>
  {#if auto && !editing && !p.customName}
    <div class="identified" data-phoneme-auto-name title={auto.english}>
      <Wand2 size={15} aria-label={t('phonology.autoName')} />
      <span class="grow">{auto.label}</span>
      {#if !projectState.readOnly}
        <button
          type="button"
          class="btn ghost icon sm"
          data-edit-phoneme-name
          aria-label={t('phonology.customName')}
          title={t('phonology.customName')}
          onclick={edit}
        >
          <Pencil size={13} />
        </button>
      {/if}
    </div>
  {:else}
    <div class="name-row">
      <label for={id} class="small">{t('phonology.customName')}</label>
      {#if auto && !projectState.readOnly}
        <button
          type="button"
          data-restore-phoneme-name
          class="btn ghost sm"
          onclick={reset}
          title={auto.label}
        >
          <RotateCcw size={13} />{t('phonology.restoreName')}
        </button>
      {/if}
    </div>
    <input
      class="input"
      data-phoneme-custom-name
      bind:this={field}
      {id}
      value={p.customName ?? ''}
      disabled={projectState.readOnly}
      placeholder={auto?.label ?? t('phonology.unknownName')}
      oninput={(event) => update(event.currentTarget.value)}
      onfocus={() => (editing = true)}
      onblur={() => {
        if (!p.customName) editing = false
      }}
      onkeydown={(event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  {/if}
</div>

<style>
  .phoneme-name {
    margin-block: 7px 17px;
    min-inline-size: 0;
  }
  .identified,
  .name-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .identified {
    padding: 4px 7px 4px 10px;
    min-block-size: 36px;
    background: var(--accent-soft);
    color: var(--accent-text);
    border-radius: var(--radius-sm);
    font-size: 13px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .identified :global(svg) {
    flex: none;
  }
  .identified .btn {
    color: inherit;
    padding: 6px;
  }
  .name-row {
    justify-content: space-between;
    flex-wrap: wrap;
    color: var(--text-2);
    margin-block-end: 5px;
  }
  .name-row .btn {
    font-size: 12px;
    white-space: normal;
    padding: 3px 5px;
  }
  .input {
    min-inline-size: 0;
  }
</style>
