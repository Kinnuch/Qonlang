<script lang="ts">
  import type { ToneCondition, TonePhoneme } from '$lib/core/toneModel'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  let {
    value,
    phonemes,
    onchange,
    disabled = false
  }: {
    value: ToneCondition
    phonemes: TonePhoneme[]
    onchange: (v: ToneCondition) => void
    disabled?: boolean
  } = $props()
  const specials = ['@boundary', '@none', '@toned', '@H', '@L']
</script>

<div class="conditions" data-tone-condition>
  <div class="row wrap">
    <label class="field"
      ><span>{t('toneFlow.position')}</span><select
        class="select"
        value={value.position ?? 'any'}
        {disabled}
        onchange={(e) =>
          onchange({ ...value, position: e.currentTarget.value as ToneCondition['position'] })}
        >{#each ['any', 'initial', 'medial', 'final'] as p (p)}<option value={p}
            >{t(`toneFlow.positions.${p}`)}</option
          >{/each}</select
      ></label
    ><label class="field"
      ><span class="row">{t('toneFlow.at')}<HelpDot tip={t('toneFlow.atHint')} /></span><input
        class="input num"
        type="number"
        value={value.at ?? ''}
        {disabled}
        onchange={(e) => onchange({ ...value, at: Number(e.currentTarget.value) || undefined })}
      /></label
    >{#each ['minUnits', 'maxUnits'] as key (key)}<label class="field"
        ><span>{t(`toneFlow.${key}`)}</span><input
          class="input num"
          type="number"
          min="1"
          value={value[key as 'minUnits' | 'maxUnits'] ?? ''}
          {disabled}
          onchange={(e) =>
            onchange({ ...value, [key]: Number(e.currentTarget.value) || undefined })}
        /></label
      >{/each}
  </div>
  <div class="grid2">
    {#each ['before', 'after'] as key (key)}<label class="field"
        ><span>{t(`toneFlow.${key}`)}</span><select
          class="select"
          value={value[key as 'before' | 'after'] ?? ''}
          {disabled}
          onchange={(e) => onchange({ ...value, [key]: e.currentTarget.value || undefined })}
          ><option value="">{t('toneFlow.any')}</option>{#each specials as s (s)}<option value={s}
              >{t(`toneFlow.matches.${s.slice(1)}`)}</option
            >{/each}{#each phonemes as p (p.id)}<option value={p.id}>{p.name}</option
            >{/each}</select
        ></label
      >{/each}
  </div>
</div>

<style>
  .conditions {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
