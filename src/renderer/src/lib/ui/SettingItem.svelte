<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import { ChevronRight, Check, Minus } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { matchText, parseQuery } from '$lib/core/query'
  import Portal from './Portal.svelte'
  import { settingsLayout, type SettingValue } from './settingsLayout'

  let {
    id,
    label,
    value,
    before,
    format,
    preview,
    children,
    keywords = '',
    disabled = false,
    showValue = true,
    tour,
    readonly = false
  }: {
    id: string
    label: string
    value?: SettingValue
    before?: SettingValue
    format?: (value: SettingValue) => string
    preview?: Snippet<[SettingValue]>
    children: Snippet
    keywords?: string
    disabled?: boolean
    showValue?: boolean
    tour?: string
    readonly?: boolean
  } = $props()
  const layout = settingsLayout()
  // 保留进入本页时的值，来回切换设置项不丢失对照。只接收用于展示的标量。
  const initial = untrack(() => value)
  const previous = $derived(before ?? initial)
  const selected = $derived(layout.selected === id)
  function describe(v: SettingValue): string {
    if (format) return format(v)
    if (typeof v === 'boolean') return t(v ? 'settings.on' : 'settings.off')
    return String(v) || '—'
  }
  const summary = $derived(value === undefined || !showValue ? '' : describe(value))
  const visible = $derived(
    !ui.search || matchText(parseQuery(ui.search), [label, keywords, summary])
  )
</script>

{#snippet sample(v: SettingValue)}
  {#if preview}{@render preview(v)}
  {:else if typeof v === 'boolean'}
    <span class="toggle" class:on={v}
      >{#if v}<Check size={14} />{:else}<Minus size={14} />{/if}{describe(v)}</span
    >
  {:else}<span class="sample">{describe(v) || '—'}</span>{/if}
{/snippet}

{#if layout.compact}
  {@render children()}
{:else}
  {#if visible}
    <button
      type="button"
      class="setting-item"
      class:chosen={selected}
      data-settings-item={id}
      data-tour={tour}
      aria-pressed={selected}
      {disabled}
      onclick={() => layout.select(id)}
    >
      <span class="caption">{label}</span>
      {#if summary}<span class="summary" title={summary}>{summary}</span>{/if}
      <ChevronRight size={15} />
    </button>
  {/if}
  {#if selected}
    <Portal>
      <section
        class="setting-detail"
        data-setting-detail={id}
        data-local-setting={!readonly ? true : undefined}
      >
        <fieldset class="control" disabled={readonly}>
          <legend>{label}</legend>
          {@render children()}
        </fieldset>
        {#if previous !== undefined && value !== undefined}
          <div class="comparison" class:changed={value !== previous}>
            <div class="state" data-setting-before>
              <div class="caption">{t('settings.before')}</div>
              {@render sample(previous)}
            </div>
            <div class="state current" data-setting-after>
              <div class="caption">{t('settings.after')}</div>
              {@render sample(value)}
            </div>
          </div>
        {/if}
      </section>
    </Portal>
  {/if}
{/if}

<style>
  .setting-item {
    inline-size: 100%;
    min-inline-size: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    background: transparent;
    color: var(--text);
    padding: 10px 9px;
    border: 1px solid transparent;
    text-align: start;
    cursor: pointer;
    border-radius: var(--radius-sm);
    font-size: 13px;
    line-height: 1.45;
  }
  .setting-item:hover {
    background: var(--bg-hover);
  }
  .setting-item.chosen {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  .setting-item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .setting-item:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .setting-item .caption {
    flex: 1;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .setting-item.chosen .caption {
    font-weight: 600;
  }
  .setting-item .summary {
    color: var(--text-2);
    font-size: 12px;
    max-inline-size: 39%;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .setting-item :global(svg) {
    flex: none;
    color: var(--text-3);
  }
  .setting-item.chosen :global(svg) {
    color: var(--accent-text);
  }
  .setting-detail {
    display: flex;
    flex-direction: column;
    gap: 18px;
    min-inline-size: 0;
    overflow-wrap: anywhere;
    container-type: inline-size;
  }
  .control {
    border: 0;
    padding: 0;
    margin: 0;
    min-inline-size: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  legend {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .control > :global(.field),
  .control > :global(.check) {
    margin: 0;
  }
  .control :global(.row) {
    flex-wrap: wrap;
  }
  .control :global(.row > .input),
  .control :global(.row > .select) {
    min-inline-size: 0;
    flex: 1 1 90px;
  }
  .control :global(.btn) {
    max-inline-size: 100%;
    white-space: normal;
    text-align: start;
  }
  .control :global(.btn svg) {
    flex: none;
  }
  .comparison {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    border-block-start: 1px solid var(--border);
    padding-block-start: 16px;
  }
  .state {
    font-size: 13px;
    display: flex;
    flex-direction: column;
    align-items: start;
    gap: 8px;
    min-inline-size: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 12px;
    background: var(--bg-sunken);
  }
  .state .caption {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-2);
  }
  .current {
    background: var(--bg-elev);
  }
  .current .caption,
  .toggle.on {
    color: var(--accent-text);
  }
  .changed .current {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .sample {
    white-space: pre-wrap;
    max-inline-size: 100%;
    max-block-size: 180px;
    overflow: auto;
  }
  @container (max-width:285px) {
    .comparison {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
