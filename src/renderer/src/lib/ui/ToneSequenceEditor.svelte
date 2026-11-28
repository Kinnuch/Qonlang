<script lang="ts">
  import type { TonePhoneme } from '$lib/core/toneModel'
  import { t } from '$lib/i18n/index.svelte'
  import { Plus, X } from '@lucide/svelte'
  let {
    value,
    phonemes,
    onchange,
    disabled = false
  }: {
    value: (string | null)[]
    phonemes: TonePhoneme[]
    onchange: (v: (string | null)[]) => void
    disabled?: boolean
  } = $props()
</script>

<div class="sequence row wrap" data-tone-sequence>
  {#each value as id, i (i)}<span class="row"
      ><span class="small muted">{i + 1}</span><select
        class="select"
        data-tone-sequence-unit={i + 1}
        value={id ?? '@none'}
        {disabled}
        onchange={(e) =>
          onchange(
            value.map((v, j) =>
              j === i ? (e.currentTarget.value === '@none' ? null : e.currentTarget.value) : v
            )
          )}
        ><option value="@none">{t('toneFlow.untoned')}</option>{#each phonemes as p (p.id)}<option
            value={p.id}>{p.name}</option
          >{/each}{#if id && !phonemes.some((p) => p.id === id)}<option value={id}
            >{t('toneFlow.missing')}</option
          >{/if}</select
      ><button
        class="btn ghost icon sm"
        {disabled}
        aria-label={t('common.delete')}
        onclick={() => onchange(value.filter((_, j) => i !== j))}><X size={12} /></button
      ></span
    >{/each}<button
    class="btn sm"
    data-tone-sequence-add
    {disabled}
    onclick={() => onchange([...value, phonemes[0]?.id ?? null])}
    ><Plus size={12} />{t('common.add')}</button
  >
</div>

<style>
  .sequence {
    gap: 6px;
  }
  .sequence > span {
    gap: 3px;
  }
  .select {
    max-inline-size: 150px;
  }
</style>
