<script lang="ts">
  import SettingItem from './SettingItem.svelte'
  import { settingsLayout } from './settingsLayout'
  import ExternalAnalysisSettings from './ExternalAnalysisSettings.svelte'
  import AffixPrioritySettings from './AffixPrioritySettings.svelte'
  import GpuAnalysisSettings from './GpuAnalysisSettings.svelte'
  import { setGpuMode } from '$lib/engine/gloss/computeBalance'
  import { Cpu, Gauge, RotateCcw } from '@lucide/svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  import {
    ANALYSIS_KEYS,
    ANALYSIS_RANGES,
    normalizeAnalysisValue,
    type AnalysisKey,
    type AnalysisLimits
  } from '$lib/core/analysisBudget'
  const layout = settingsLayout()
  const uid = $props.id()
  let drafts = $state<AnalysisLimits>({ ...ui.analysis.values }),
    pending = $state<AnalysisKey | 'all' | null>(null)
  $effect(() => {
    void ui.analysisPreferenceRevision
    if (!pending) drafts = { ...ui.analysis.values }
  })
  async function apply(key: AnalysisKey): Promise<void> {
    const value = normalizeAnalysisValue(key, drafts[key])
    if (value === undefined || value === ui.analysis.values[key]) return
    const revision = ui.analysisPreferenceRevision,
      above = value > ui.analysis.recommended[key]
    pending = key
    try {
      if (
        above &&
        !(await ui.confirm(
          t('analysisBudget.confirmTitle', { name: t(`analysisBudget.${key}`) }),
          t('analysisBudget.warning')
        ))
      ) {
        drafts = { ...drafts, [key]: ui.analysis.values[key] }
        return
      }
      // 另一个窗口改变设置或本机能力更新时，不用旧对话框的答复覆盖新设置。
      if (revision !== ui.analysisPreferenceRevision) {
        drafts = { ...ui.analysis.values }
        return
      }
      await ui.setAnalysisBudget(key, value, above)
    } catch (error) {
      drafts = { ...ui.analysis.values }
      ui.error(t('analysisBudget.saveFailed', { message: String(error) }))
    } finally {
      pending = null
    }
  }
  async function restore(key: AnalysisKey | 'all'): Promise<void> {
    pending = key
    try {
      if (key === 'all') {
        await ui.restoreAnalysisBudget()
        setGpuMode('auto')
      } else await ui.setAnalysisBudget(key, null)
    } catch (error) {
      ui.error(t('analysisBudget.saveFailed', { message: String(error) }))
    } finally {
      pending = null
    }
  }
</script>

<section class="card group analysis-settings" data-analysis-settings>
  <h3><Gauge size={15} />{t('analysisBudget.title')}</h3>
  <div class="settings-grid" class:compact={layout.compact}>
    <SettingItem
      id="analysis-hardware"
      label={t('analysisBudget.hardware')}
      keywords={t('analysisBudget.restoreAll')}
    >
      <p class="small hardware" data-analysis-hardware>
        <Cpu size={14} />{t('analysisBudget.cores', {
          n: ui.analysisHardware.logicalCores ?? t('analysisBudget.unknown')
        })} · {t('analysisBudget.parallelism', {
          n: ui.analysisHardware.parallelism ?? t('analysisBudget.unknown')
        })} · {t('analysisBudget.memory', {
          n: ui.analysisHardware.memoryGiB?.toFixed(1) ?? t('analysisBudget.unknown')
        })}{#if ui.analysisHardware.freeMemoryGiB !== null}
          · {t('analysisBudget.freeMemory', {
            n: ui.analysisHardware.freeMemoryGiB.toFixed(1)
          })}{/if}
      </p>
      <p class="small muted">
        {t(
          ui.analysisHardware.source === 'browser'
            ? 'analysisBudget.browserHardware'
            : 'analysisBudget.recommendationHint'
        )}
      </p>
      <p class="small muted">{t('analysisBudget.protection')}</p>
      <button
        class="btn sm"
        data-analysis-restore-all
        disabled={pending !== null}
        onclick={() => restore('all')}
        ><RotateCcw size={13} />{t('analysisBudget.restoreAll')}</button
      >
    </SettingItem>
    <GpuAnalysisSettings />
    <ExternalAnalysisSettings />
    <AffixPrioritySettings />
    {#each ANALYSIS_KEYS as key (key)}
      {@const range = ANALYSIS_RANGES[key]}
      <SettingItem
        id={'analysis-' + key}
        label={t(`analysisBudget.${key}`)}
        value={drafts[key]}
        keywords={t(`analysisBudget.${key}Hint`)}
      >
        {#snippet preview(value)}
          <div class="budget-preview">
            <strong>{value}</strong>
            <meter
              min={range.min}
              max={range.max}
              value={Number(value)}
              aria-label={t(`analysisBudget.${key}`)}
            ></meter>
          </div>
        {/snippet}
        <div class="budget-row" data-analysis-row={key}>
          <label for={uid + '-' + key}
            >{t(`analysisBudget.${key}`)}<HelpDot tip={t(`analysisBudget.${key}Hint`)} /></label
          >
          <div class="range-row">
            <div class="range-control">
              <input
                id={uid + '-' + key}
                type="range"
                min={range.min}
                max={range.max}
                step={range.step}
                value={drafts[key]}
                list={uid + '-ticks-' + key}
                data-analysis-range={key}
                disabled={pending !== null}
                aria-label={t(`analysisBudget.${key}`)}
                oninput={(event) =>
                  (drafts = { ...drafts, [key]: Number(event.currentTarget.value) })}
                onchange={() => apply(key)}
              />
              <span class="tick-track" aria-hidden="true" data-analysis-ticks={key}
                ><i style:inset-inline-start="0%"></i><i
                  class="recommended-tick"
                  style:inset-inline-start={((ui.analysis.recommended[key] - range.min) /
                    (range.max - range.min)) *
                    100 +
                    '%'}
                ></i><i style:inset-inline-start="100%"></i></span
              >
            </div>
            <datalist id={uid + '-ticks-' + key}
              ><option value={range.min}></option><option
                value={ui.analysis.recommended[key]}
                label={t('analysisBudget.recommended', { n: ui.analysis.recommended[key] })}
              ></option><option value={range.max}></option></datalist
            >
            <output for={uid + '-' + key} data-analysis-value={key}>{drafts[key]}</output>
            <button
              class="btn ghost icon sm"
              data-analysis-restore={key}
              title={t('analysisBudget.restoreOne')}
              aria-label={t('analysisBudget.restoreOne')}
              disabled={pending !== null || ui.prefs.analysisBudget?.overrides?.[key] === undefined}
              onclick={() => restore(key)}><RotateCcw size={13} /></button
            >
          </div>
          <div class="row small muted">
            <span>{t('analysisBudget.recommended', { n: ui.analysis.recommended[key] })}</span><span
              class="grow"
            ></span><span data-analysis-mode={key}
              >{t(
                ui.prefs.analysisBudget?.overrides?.[key] === undefined
                  ? 'analysisBudget.automatic'
                  : 'analysisBudget.manual'
              )}</span
            >
          </div>
          {#if drafts[key] > ui.analysis.recommended[key]}<p
              class="over-budget small"
              data-analysis-warning={key}
            >
              {t('analysisBudget.warning')}
            </p>{/if}
          {#if ui.analysis.unapproved.includes(key)}<p class="small warn">
              {t('analysisBudget.needsConfirmation')}
            </p>{/if}
        </div>
      </SettingItem>
    {/each}
  </div>
</section>

<style>
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
  }
  .analysis-settings {
    min-width: 0;
    padding: 16px;
    display: grid;
    gap: 12px;
  }
  .hardware {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  .budget-preview {
    inline-size: 100%;
    min-inline-size: 0;
    display: grid;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }
  .budget-preview meter {
    inline-size: 100%;
    block-size: 10px;
  }
  .budget-preview meter::-webkit-meter-optimum-value {
    background: var(--accent);
  }
  .compact {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .budget-row {
    min-width: 0;
  }
  label {
    display: flex;
    align-items: center;
    gap: 5px;
    font-weight: 600;
  }
  .range-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-block: 7px 3px;
  }
  input[type='range'] {
    width: 100%;
    margin: 0;
    display: block;
    min-width: 0;
    accent-color: var(--accent);
  }
  .range-control {
    position: relative;
    flex: 1;
    min-width: 0;
    padding-block-end: 7px;
  }
  .tick-track {
    position: absolute;
    inset-inline: 8px;
    bottom: 0;
    height: 6px;
    pointer-events: none;
  }
  .tick-track i {
    position: absolute;
    height: 4px;
    border-inline-start: 1px solid var(--text-3);
  }
  .tick-track .recommended-tick {
    height: 6px;
    border-color: var(--accent);
  }
  output {
    min-width: 5ch;
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .over-budget {
    color: var(--danger);
    margin-block: 6px 0;
    line-height: 1.6;
  }
</style>
