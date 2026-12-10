<script lang="ts">
  import { t } from '$lib/i18n/index.svelte'
  import type { TracePose } from '$lib/script/traceTransform'
  const fields = [
    ['x', 'x', 'traceX'],
    ['y', 'y', 'traceY'],
    ['scaleX', 'scale-x', 'traceWidth'],
    ['scaleY', 'scale-y', 'traceHeight'],
    ['rotation', 'rotation', 'traceAngle']
  ] as const
  let {
    pose,
    locked,
    disabled,
    onset,
    onlock,
    onreset
  }: {
    pose: TracePose
    locked: boolean
    disabled: boolean
    onset: (key: keyof TracePose, n: number) => void
    onlock: (locked: boolean) => void
    onreset: () => void
  } = $props()
</script>

<div class="row controls" data-trace-controls>
  {#each fields as [key, slug, label] (key)}
    <label class="row small">
      {t(`glyphPad.${label}`)}
      <input
        class="input sm"
        type="number"
        step="any"
        {...{ ['data-trace-' + slug]: '' }}
        min={key === 'scaleX' || key === 'scaleY' ? 1 : undefined}
        max={key === 'scaleX' || key === 'scaleY' ? 10000 : undefined}
        {disabled}
        value={Math.round(pose[key] * 100) / 100}
        onchange={(e) => {
          onset(key, e.currentTarget.valueAsNumber)
          e.currentTarget.value = String(Math.round(pose[key] * 100) / 100)
        }}
      />
    </label>
  {/each}
  <label class="row small"
    ><input
      type="checkbox"
      data-trace-lock
      {disabled}
      checked={locked}
      onchange={(e) => onlock(e.currentTarget.checked)}
    />{t('glyphPad.traceLock')}</label
  >
  <button class="btn sm" data-trace-reset {disabled} onclick={onreset}
    >{t('glyphPad.traceReset')}</button
  >
</div>

<style>
  .controls {
    gap: 8px;
    flex-wrap: wrap;
  }
  input[type='number'] {
    width: 67px;
  }
</style>
