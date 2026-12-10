<script lang="ts">
  import type { Glyph, Script } from '$lib/core/model'
  import { t } from '$lib/i18n/index.svelte'
  import { addKerningGroup, setGlyphKerningGroup } from '$lib/script/spacing'
  import HelpDot from './HelpDot.svelte'
  let {
    glyph,
    script,
    disabled = false,
    onchange
  }: { glyph: Glyph; script: Script; disabled?: boolean; onchange: () => void } = $props()
  type Side = 'both' | 'first' | 'second'
  const groups = $derived(script.kerningGroups ?? [])
  const same = $derived(glyph.kerningGroups?.first === glyph.kerningGroups?.second)
  let creating = $state<Side | null>(null),
    name = $state('')
  function select(side: Side, id: string): void {
    if (disabled) return
    if (id === 'new:') {
      creating = side
      name = ''
      return
    }
    creating = null
    setGlyphKerningGroup(script, glyph, side, id)
    onchange()
  }
  function create(): void {
    if (disabled || !creating) return
    const id = addKerningGroup(script, name)
    if (id) select(creating, id)
  }
</script>

{#snippet selectGroup(side: Side, label: string)}
  <label class="field">
    <span>{label}</span>
    <select
      class="select"
      data-glyph-kerning-group={side}
      {disabled}
      value={creating === side
        ? 'new:'
        : side === 'both'
          ? same
            ? (glyph.kerningGroups?.first ?? '')
            : 'split:'
          : (glyph.kerningGroups?.[side] ?? '')}
      onchange={(e) => select(side, e.currentTarget.value)}
    >
      <option value="">—</option>
      {#if side === 'both' && !same}<option value="split:" disabled
          >{t('script.separateKerningSides')}</option
        >{/if}
      {#each groups as group (group.id)}<option value={group.id}>{group.name}</option>{/each}
      <option value="new:">{t('script.newKerningGroup')}</option>
    </select>
  </label>
  {#if creating === side}
    <div class="row">
      <input
        class="input grow"
        data-new-kerning-group
        {disabled}
        aria-label={t('common.name')}
        placeholder={t('common.name')}
        bind:value={name}
        onkeydown={(e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault()
            create()
          }
        }}
      />
      <button
        class="btn sm"
        data-create-kerning-group
        disabled={disabled || !name.trim()}
        onclick={create}>{t('common.add')}</button
      >
    </div>
  {/if}
{/snippet}
<fieldset class="kerning" data-glyph-kerning>
  <legend>{t('script.kerningGroup')} <HelpDot tip={t('script.kerningGroupHint')} /></legend>
  {@render selectGroup('both', t('script.bothKerningSides'))}
  <details open={!same || creating === 'first' || creating === 'second'}>
    <summary>{t('script.separateKerningSides')}</summary>
    {@render selectGroup('first', t('script.asFirstGlyph'))}
    {@render selectGroup('second', t('script.asSecondGlyph'))}
  </details>
</fieldset>

<style>
  .kerning {
    border: 0;
    padding: 0;
    margin: 12px 0;
    min-inline-size: 0;
  }
  legend {
    padding: 0;
    font-weight: 600;
  }
  summary {
    cursor: pointer;
  }
  .row {
    margin-block: 5px;
  }
</style>
