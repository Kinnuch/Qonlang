<script lang="ts">
  import { onMount } from 'svelte'
  import { ChevronRight, Layers, SlidersHorizontal, X } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { anchoredFloating } from './anchoredFloating'

  let {
    anchor,
    temporary = false,
    onclass,
    onfeature,
    onclose
  }: {
    anchor: HTMLButtonElement
    temporary?: boolean
    onclass: () => void
    onfeature: () => void
    onclose: () => void
  } = $props()
  let panel: HTMLDivElement
  let first: HTMLButtonElement
  let second: HTMLButtonElement
  function cancel(): void {
    onclose()
    anchor?.focus({ preventScroll: true })
  }
  onMount(() => {
    if (anchor.matches(':focus-visible')) first.focus({ preventScroll: true })
    function outside(event: Event): void {
      if (
        event.target instanceof Node &&
        !panel.contains(event.target) &&
        !anchor.contains(event.target)
      )
        onclose()
    }
    function keys(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        const next =
          e.key === 'Home'
            ? first
            : e.key === 'End'
              ? second
              : document.activeElement === first
                ? second
                : first
        next.focus({ preventScroll: true })
      }
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    window.addEventListener('keydown', keys, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
      window.removeEventListener('keydown', keys, true)
    }
  })
</script>

<div
  class="card picker"
  role="dialog"
  aria-label={t('soundDefinitionScope.chooseKind')}
  tabindex="-1"
  bind:this={panel}
  data-definition-kind-choice={temporary ? undefined : ''}
  data-temporary-definition-kind={temporary ? '' : undefined}
  use:anchoredFloating={{ anchor, width: 326, align: 'end', gap: 6, onAnchorHidden: onclose }}
>
  <div class="row picker-head">
    <strong class="grow">{t('soundDefinitionScope.chooseKind')}</strong>
    <button
      type="button"
      class="btn ghost icon sm"
      aria-label={t('common.cancel')}
      title={t('common.cancel')}
      onclick={cancel}><X size={14} /></button
    >
  </div>
  <button type="button" class="option" data-definition-class bind:this={first} onclick={onclass}>
    <span class="icon-box"><Layers size={17} /></span>
    <span class="grow"
      ><strong>{t('soundDefinitionScope.classKind')}</strong><span class="hint"
        >{t('soundDefinitionScope.classPurpose')}</span
      ></span
    >
    <ChevronRight size={15} />
  </button>
  <button
    type="button"
    class="option"
    data-definition-feature
    bind:this={second}
    onclick={onfeature}
  >
    <span class="icon-box"><SlidersHorizontal size={17} /></span>
    <span class="grow"
      ><strong>{t('soundDefinitionScope.featureKind')}</strong><span class="hint"
        >{t('soundDefinitionScope.featurePurpose')}</span
      ></span
    >
    <ChevronRight size={15} />
  </button>
</div>

<style>
  .picker {
    position: fixed;
    z-index: 220;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--bg-elev);
    color: var(--text);
    box-shadow: var(--shadow-lg);
    padding: 6px;
    isolation: isolate;
  }
  .picker-head {
    padding: 3px 3px 7px 10px;
    border-block-end: 1px solid var(--border);
    margin-block-end: 4px;
    font-size: 13px;
  }
  .picker-head .btn {
    padding: 4px;
  }
  .option {
    display: flex;
    align-items: center;
    text-align: start;
    gap: 12px;
    inline-size: 100%;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    padding: 11px 10px;
    cursor: pointer;
    color: inherit;
  }
  .option:hover,
  .option:focus-visible {
    background: var(--accent-soft);
    border-color: var(--border);
    outline-offset: -2px;
  }
  .icon-box {
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent-text);
    border-radius: var(--radius-sm);
    flex: none;
    inline-size: 34px;
    block-size: 34px;
  }
  .option:hover .icon-box,
  .option:focus-visible .icon-box {
    background: var(--bg-elev);
  }
  .option strong,
  .hint {
    display: block;
  }
  .option .hint {
    color: var(--text-2);
    line-height: 1.5;
    margin-block-start: 2px;
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .option > :global(svg) {
    flex: none;
    color: var(--text-3);
  }
</style>
