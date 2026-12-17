<script lang="ts">
  import SettingItem from './SettingItem.svelte'
  import { onMount } from 'svelte'
  import { platform } from '$lib/platform'
  import { t } from '$lib/i18n/index.svelte'
  import { defaultExternalOptions, validEndpoint } from '../../../../shared/external-analysis'
  import HelpDot from './HelpDot.svelte'

  const api = platform.externalAnalysis
  let saved = $state({ ...defaultExternalOptions })
  let form = $state({ ...defaultExternalOptions })
  // 只对比启用状态和分析权重。地址、密钥和输入中的凭据都不进入列表或预览。
  let before = $state<number | false>()
  function summary(weight: string | number | boolean): string {
    return weight === false
      ? t('settings.off')
      : t('analysisBudget.externalWeight', {
          external: Number(weight),
          local: 100 - Number(weight)
        })
  }
  let key = $state(''),
    forget = $state(false),
    saving = $state(false),
    ready = $state(false)
  let failed = $state(false),
    applied = $state(false)
  const changed = $derived(!!key || forget || JSON.stringify(form) !== JSON.stringify(saved))
  const valid = $derived(
    !form.enabled || (!!form.model.trim() && validEndpoint(form.endpoint.trim()))
  )
  onMount(() => {
    if (api)
      void api
        .read()
        .then((settings) => {
          before = settings.enabled && settings.weight
          saved = settings
          form = { ...settings }
          ready = true
        })
        .catch(() => {
          failed = true
        })
  })
  async function apply(): Promise<void> {
    if (!api || !valid || !ready || saving) return
    saving = true
    failed = false
    try {
      const next = await api.save({
        enabled: form.enabled,
        endpoint: form.enabled ? form.endpoint : saved.endpoint,
        model: form.enabled ? form.model : saved.model,
        weight: form.weight,
        ...(key.trim() && form.enabled ? { key: key.trim() } : forget ? { key: '' } : {})
      })
      key = ''
      forget = false
      saved = next
      form = { ...next }
      applied = true
    } catch {
      failed = true
    } finally {
      saving = false
    }
  }
</script>

{#if api}
  <SettingItem
    id="analysis-external"
    label={t('analysisBudget.externalTitle')}
    {before}
    value={ready ? form.enabled && form.weight : undefined}
    format={summary}
    keywords={[
      t('analysisBudget.externalEndpoint'),
      t('analysisBudget.externalModel'),
      t('analysisBudget.externalKey')
    ].join(' ')}
  >
    <fieldset data-external-settings disabled={!ready || saving}>
      <legend>
        <label
          ><input type="checkbox" data-external-enabled bind:checked={form.enabled} />
          {t('analysisBudget.externalTitle')}</label
        >
        <HelpDot tip={t('analysisBudget.externalScope')} />
      </legend>
      {#if form.enabled}
        <p class="small muted">{t('analysisBudget.externalScope')}</p>
        <label class="line"
          >{t('analysisBudget.externalEndpoint')}
          <input
            class="input"
            data-external-url
            type="url"
            bind:value={form.endpoint}
            placeholder="https://…/v1/chat/completions"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <label class="line"
          >{t('analysisBudget.externalModel')}
          <input
            class="input"
            data-external-model
            bind:value={form.model}
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <label class="line"
          >{t('analysisBudget.externalKey')}
          <input
            class="input"
            type="password"
            data-external-key
            bind:value={key}
            autocomplete="new-password"
            placeholder={saved.hasKey && saved.endpoint === form.endpoint && !forget
              ? t('analysisBudget.externalStored')
              : ''}
          />
        </label>
        {#if saved.hasKey}
          <label class="small"
            ><input type="checkbox" bind:checked={forget} disabled={!!key} />{t(
              'analysisBudget.externalForget'
            )}</label
          >
        {/if}
        <label class="line"
          >{t('analysisBudget.externalWeight', { external: form.weight, local: 100 - form.weight })}
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            data-external-weight
            bind:value={form.weight}
          />
        </label>
        {#if !valid}<span class="small muted">{t('analysisBudget.externalHint')}</span>{/if}
      {/if}
      {#if form.enabled || changed || applied || failed}
        <div class="row">
          <button
            class="btn sm"
            type="button"
            data-external-save
            disabled={!valid || !changed}
            onclick={apply}>{t('common.save')}</button
          >
          {#if failed}<span role="alert" class="small">{t('analysisBudget.externalError')}</span>
          {:else if applied && !changed}<span role="status" class="small muted"
              >{t('analysisBudget.externalSaved')}</span
            >{/if}
        </div>
      {/if}
    </fieldset>
  </SettingItem>
{/if}

<style>
  fieldset {
    min-width: 0;
    display: grid;
    gap: 9px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0;
    padding: 0.7rem 0.9rem;
  }
  legend {
    font-weight: 600;
  }
  .line {
    display: grid;
    gap: 0.4rem;
    grid-template-columns: minmax(0, 1fr);
    align-items: center;
  }
  input {
    min-width: 0;
  }
  p {
    margin: 0;
  }
  .row {
    flex-wrap: wrap;
  }
</style>
