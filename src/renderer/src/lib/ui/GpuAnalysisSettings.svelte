<script lang="ts">
  import SettingItem from './SettingItem.svelte'
  import { onMount, onDestroy } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import {
    calibrateCompute,
    computeState,
    detectCompute,
    gpuEnabled,
    onComputeChange,
    setGpuMode
  } from '$lib/engine/gloss/computeBalance'
  let deviceState = $state({ ...computeState }),
    enabled = $state(gpuEnabled()),
    progress = $state(0),
    busy = $state(false)
  let controller: AbortController | null = null
  onMount(() => {
    const update = (): void => {
      deviceState = { ...computeState }
      enabled = gpuEnabled()
    }
    update()
    const off = onComputeChange(update)
    void detectCompute()
    return off
  })
  onDestroy(() => controller?.abort())
  async function balance(): Promise<void> {
    if (busy) return
    busy = true
    progress = 0
    controller = new AbortController()
    try {
      await calibrateCompute(controller.signal, (n) => (progress = n))
    } catch (error) {
      if (!controller.signal.aborted) ui.error(t('gpuAnalysis.failed') + ' ' + String(error))
    } finally {
      busy = false
      controller = null
    }
  }
</script>

<SettingItem
  id="analysis-gpu"
  label={t('gpuAnalysis.toggle')}
  value={deviceState.mode}
  keywords={t('gpuAnalysis.balance')}
  format={(value) =>
    t(
      value === 'auto'
        ? 'analysisBudget.automatic'
        : value === 'on'
          ? 'settings.on'
          : 'settings.off'
    )}
>
  <div class="gpu-analysis" data-gpu-settings>
    <div class="row">
      <label class="row"
        ><input
          data-gpu-toggle
          type="checkbox"
          checked={enabled}
          disabled={busy || !deviceState.available}
          onchange={(event) => setGpuMode(event.currentTarget.checked ? 'on' : 'off')}
        />{t('gpuAnalysis.toggle')}</label
      >
      <button class="btn sm" data-balance-compute disabled={!enabled || busy} onclick={balance}
        >{t('gpuAnalysis.balance')}</button
      >
    </div>
    <span class="small muted" data-gpu-device
      >{deviceState.available
        ? deviceState.label
        : t(deviceState.checked ? 'gpuAnalysis.unavailable' : 'gpuAnalysis.detecting')}</span
    >
    {#if deviceState.balance}<span class="small" data-gpu-threshold
        >{deviceState.balance.threshold === null
          ? t('gpuAnalysis.cpuBest')
          : t('gpuAnalysis.threshold', { n: deviceState.balance.threshold })}</span
      >{/if}
    {#if busy}<div class="calibration" role="status">
        <progress max="1" value={progress}></progress>
        <button class="btn sm" data-cancel-calibration onclick={() => controller?.abort()}
          >{t('common.cancel')}</button
        >
      </div>{/if}
  </div>
</SettingItem>

<style>
  .gpu-analysis {
    min-inline-size: 0;
    overflow-wrap: anywhere;
    display: grid;
    gap: 5px;
  }
  .gpu-analysis .row {
    flex-wrap: wrap;
  }
  .calibration {
    display: grid;
    justify-items: start;
    gap: 5px;
  }
</style>
