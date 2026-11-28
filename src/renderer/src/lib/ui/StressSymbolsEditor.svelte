<script lang="ts">
  import type { StressSymbols } from '$lib/core/model'
  import { t } from '$lib/i18n/index.svelte'
  import { validStressSymbol, SPACING_STRESS_PRESETS } from '$lib/core/stressSymbols'
  import HelpDot from './HelpDot.svelte'
  import { Plus, X } from '@lucide/svelte'
  let {
    value,
    onchange,
    disabled = false,
    showTitle = true
  }: {
    value: StressSymbols
    onchange: (v: StressSymbols) => void
    disabled?: boolean
    showTitle?: boolean
  } = $props()
  let symbol = $state(''),
    name = $state('')
  const catalog = $derived([
    ...new Map(
      [
        { symbol: value.primary, name: value.primary },
        { symbol: value.secondary, name: value.secondary },
        { symbol: 'ˈ', name: t('prosodyNotation.standardPrimary') },
        { symbol: 'ˌ', name: t('prosodyNotation.standardSecondary') },
        ...SPACING_STRESS_PRESETS.map((s) => ({
          symbol: s,
          name: `U+${s.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`
        })),
        ...(value.additional ?? [])
      ].map((r) => [r.symbol, r])
    ).values()
  ])
  function assign(which: 'primary' | 'secondary', next: string): void {
    const other = which === 'primary' ? 'secondary' : 'primary'
    onchange({
      ...value,
      [which]: next,
      ...(value[other] === next ? { [other]: other === 'primary' ? 'ˈ' : 'ˌ' } : {})
    })
  }
  function add(): void {
    if (!validStressSymbol(symbol) || catalog.some((r) => r.symbol === symbol)) return
    onchange({
      ...value,
      additional: [...(value.additional ?? []), { symbol, name: name.trim() || symbol }]
    })
    symbol = ''
    name = ''
  }
</script>

<div class="notation" data-stress-symbols>
  {#if showTitle}<div class="row">
      <strong>{t('prosodyNotation.title')}</strong><HelpDot tip={t('prosodyNotation.hint')} />
    </div>{/if}
  <div class="grid2">
    {#each ['primary', 'secondary'] as key (key)}<label class="field"
        ><span>{t(`prosodyNotation.${key}`)}</span><select
          class="select"
          data-stress-role={key}
          value={value[key as 'primary' | 'secondary']}
          {disabled}
          onchange={(e) => assign(key as 'primary' | 'secondary', e.currentTarget.value)}
          >{#each catalog.filter((r) => r.symbol !== (key === 'primary' ? 'ˌ' : 'ˈ')) as row (row.symbol)}<option
              value={row.symbol}>{row.symbol} · {row.name}</option
            >{/each}</select
        ></label
      >{/each}
  </div>
  {#each value.additional ?? [] as row, i (i)}<div class="row small">
      <span class="data">{row.symbol}</span><input
        class="input grow"
        aria-label={t('common.name')}
        value={row.name}
        {disabled}
        oninput={(e) =>
          onchange({
            ...value,
            additional: value.additional!.map((r, j) =>
              j === i ? { ...r, name: e.currentTarget.value } : r
            )
          })}
      /><button
        class="btn ghost icon sm"
        aria-label={t('common.delete')}
        {disabled}
        onclick={() =>
          onchange({
            ...value,
            primary: value.primary === row.symbol ? 'ˈ' : value.primary,
            secondary: value.secondary === row.symbol ? 'ˌ' : value.secondary,
            additional: value.additional!.filter((_, j) => j !== i)
          })}><X size={13} /></button
      >
    </div>{/each}
  <div class="row">
    <input
      class="input data mark"
      data-new-stress-symbol
      aria-label={t('prosodyNotation.symbol')}
      placeholder={t('prosodyNotation.symbol')}
      bind:value={symbol}
      {disabled}
    /><input
      class="input grow"
      aria-label={t('common.name')}
      placeholder={t('common.name')}
      bind:value={name}
      {disabled}
    /><button
      class="btn sm"
      data-add-stress-symbol
      disabled={disabled || !validStressSymbol(symbol) || catalog.some((r) => r.symbol === symbol)}
      onclick={add}><Plus size={13} />{t('common.add')}</button
    >
  </div>
  {#if symbol && !validStressSymbol(symbol)}<span class="small warn"
      >{t('prosodyNotation.invalid')}</span
    >{/if}
</div>

<style>
  .notation {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .mark {
    inline-size: 90px;
    flex: none;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .warn {
    color: var(--warn);
  }
</style>
