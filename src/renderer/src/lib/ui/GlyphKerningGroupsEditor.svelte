<script lang="ts">
  import { tick } from 'svelte'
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
  const uid = $props.id()
  const groups = $derived(script.kerningGroups ?? [])
  const same = $derived(glyph.kerningGroups?.first === glyph.kerningGroups?.second)
  let expanded = $state<boolean | undefined>()
  const split = $derived(expanded ?? !same)
  let creating = $state<Side | null>(null)
  let name = $state('')

  function focus(side: Side, field: 'name' | 'select'): void {
    void tick().then(() => document.getElementById(`${uid}-${side}-${field}`)?.focus())
  }

  function select(side: Side, id: string): void {
    if (disabled) return
    name = ''
    if (id === 'new:') {
      creating = side
      focus(side, 'name')
      return
    }
    creating = null
    setGlyphKerningGroup(script, glyph, side, id)
    onchange()
  }

  function create(side: Side): void {
    if (disabled || creating !== side || !name.trim()) return
    const id = addKerningGroup(script, name)
    if (id) {
      select(side, id)
      focus(side, 'select')
    }
  }

  function cancel(side: Side): void {
    creating = null
    name = ''
    focus(side, 'select')
  }
</script>

{#snippet groupField(side: Side, label: string)}
  <div class="field">
    <label for={`${uid}-${side}-select`}
      >{label}{#if side === 'both'}<HelpDot tip={t('script.kerningGroupHint')} />{/if}</label
    >
    <select
      id={`${uid}-${side}-select`}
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
      {#if side === 'both' && !same}
        <option value="split:" disabled>{t('script.separateKerningSides')}</option>
      {/if}
      {#each groups as group (group.id)}<option value={group.id}>{group.name}</option>{/each}
      <option value="new:">{t('script.newKerningGroup')}</option>
    </select>
  </div>
  {#if creating === side}
    <div class="field" data-new-kerning-form={side}>
      <label for={`${uid}-${side}-name`}>{t('script.kerningGroupName')}</label>
      <input
        id={`${uid}-${side}-name`}
        class="input"
        data-new-kerning-group
        {disabled}
        bind:value={name}
        onkeydown={(event) => {
          if (event.isComposing) return
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Enter') create(side)
          else cancel(side)
        }}
      />
      <div class="row wrap actions">
        <button
          class="btn sm primary"
          data-create-kerning-group
          disabled={disabled || !name.trim()}
          onclick={() => create(side)}>{t('common.add')}</button
        >
        <button class="btn sm" data-cancel-kerning-group onclick={() => cancel(side)}
          >{t('common.cancel')}</button
        >
      </div>
    </div>
  {/if}
{/snippet}

<div data-glyph-kerning class="kerning-fields">
  {@render groupField('both', t('script.kerningGroup'))}
  <label class="row small split-control">
    <input
      type="checkbox"
      data-kerning-split
      aria-controls={uid + '-sides'}
      checked={split}
      onchange={(e) => {
        expanded = e.currentTarget.checked
        if (!expanded && creating && creating !== 'both') {
          creating = null
          name = ''
        }
      }}
    />{t('script.separateKerningSides')}
  </label>
  {#if split}
    <div id={uid + '-sides'} class="sides">
      {@render groupField('first', t('script.asFirstGlyph'))}
      {@render groupField('second', t('script.asSecondGlyph'))}
    </div>
  {/if}
</div>

<style>
  .kerning-fields,
  .kerning-fields input,
  .kerning-fields select {
    min-inline-size: 0;
  }
  .kerning-fields .input,
  .kerning-fields .select {
    box-sizing: border-box;
    inline-size: 100%;
  }
  .actions {
    justify-content: flex-end;
  }
  .split-control {
    align-items: center;
    margin-block: 4px 10px;
  }
</style>
