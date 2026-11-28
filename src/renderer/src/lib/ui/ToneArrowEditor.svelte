<script lang="ts">
  import type { ToneArrow } from '$lib/core/toneModel'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  let {
    value,
    onchange,
    disabled = false
  }: {
    value: ToneArrow | undefined
    onchange: (v: ToneArrow) => void
    disabled?: boolean
  } = $props()
</script>

<div class="row wrap" data-tone-arrow-editor>
  <label class="field"
    ><span>{t('toneFlow.arrows')}</span><select
      class="select"
      data-tone-arrow-mode
      value={value?.mode ?? 'auto'}
      {disabled}
      onchange={(e) => onchange({ ...value, mode: e.currentTarget.value as ToneArrow['mode'] })}
      >{#each ['auto', 'none', 'up', 'down'] as mode (mode)}<option value={mode}
          >{t(`toneFlow.arrowModes.${mode}`)}</option
        >{/each}</select
    ></label
  ><label class="field grow"
    ><span class="row">{t('toneFlow.arrowPositions')}<HelpDot tip={t('toneFlow.arrowHint')} /></span
    ><input
      class="input mono"
      data-tone-arrow-positions
      value={value?.positions?.join(' ') ?? ''}
      placeholder={t('toneFlow.auto')}
      {disabled}
      onchange={(e) => {
        const positions = e.currentTarget.value
          .split(/[\s,，]+/)
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0)
        onchange({
          mode: value?.mode ?? 'auto',
          positions: positions.length ? [...new Set(positions)] : undefined
        })
      }}
    /></label
  >
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
