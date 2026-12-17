<script lang="ts">
  import { onMount } from 'svelte'
  import {
    ArrowRight,
    ArrowDownUp,
    Check,
    ChevronDown,
    CircleAlert,
    Folder,
    Pencil,
    Plus,
    ShieldCheck,
    Trash2,
    X
  } from '@lucide/svelte'
  import type { McpReview } from '$lib/mcp/review'
  import { t } from '$lib/i18n/index.svelte'
  let { review, onresolve }: { review: McpReview; onresolve: (ok: boolean) => void } = $props()
  let expanded = $state(false)
  let box: HTMLDialogElement
  let cancel: HTMLButtonElement
  const titleId = $props.id()
  onMount(() => {
    box.showModal()
    cancel.focus({ preventScroll: true })
    return () => box?.close()
  })
</script>

<dialog
  class="dlg card"
  role="alertdialog"
  data-mcp-review
  aria-labelledby={titleId}
  bind:this={box}
  oncancel={(e) => {
    e.preventDefault()
    onresolve(false)
  }}
>
  <header class="row">
    <span class="shield"><ShieldCheck size={20} /></span>
    <div class="grow">
      <h2 id={titleId}>{t('mcp.reviewTitle')}</h2>
      <div class="row meta small">
        <Folder size={13} /><bdi class="ellip">{review.project}</bdi>
        <span>·</span><span>{t('mcp.requests', { n: review.items.length })}</span>
      </div>
    </div>
    <button
      type="button"
      class="btn icon ghost sm"
      aria-label={t('common.close')}
      onclick={() => onresolve(false)}><X size={16} /></button
    >
  </header>
  <div class="scroll">
    <ol>
      {#each review.items as item, i (i)}
        <li data-review-kind={item.kind} class:removing={item.kind === 'delete'}>
          <div class="row heading">
            <span class="mark">
              {#if item.kind === 'create'}<Plus size={15} />{:else if item.kind === 'delete'}<Trash2
                  size={14}
                />{:else if item.kind === 'reorder'}<ArrowDownUp size={14} />{:else}<Pencil
                  size={13}
                />{/if}
            </span>
            <strong>{item.action}</strong>
            {#if item.name}<bdi>{item.name}</bdi>{/if}
          </div>
          {#if item.rows.length}
            <dl>
              {#each item.rows as line, j (j)}
                <dt>{line.label}</dt>
                <dd>
                  {#if line.before !== undefined}
                    <span class="previous" aria-label={t('mcp.previous')}
                      ><bdi>{line.before}</bdi></span
                    >
                    <ArrowRight size={14} />
                  {/if}
                  <bdi class:changed={line.before !== undefined}>{line.value}</bdi>
                </dd>
              {/each}
            </dl>
          {/if}
          {#if item.warning}<div class="row warning small">
              <CircleAlert size={14} /><span>{item.warning}</span>
            </div>{/if}
        </li>
      {/each}
    </ol>
    <button
      class="btn ghost sm expand"
      type="button"
      data-mcp-details
      aria-expanded={expanded}
      onclick={() => (expanded = !expanded)}
    >
      <ChevronDown size={14} />{t('mcp.details')}
    </button>
    {#if expanded}<pre dir="ltr">{review.raw}</pre>{/if}
  </div>
  <footer class="row foot">
    <button
      bind:this={cancel}
      type="button"
      data-mcp-reject
      class="btn"
      onclick={() => onresolve(false)}>{t('common.cancel')}</button
    >
    <button
      type="button"
      data-mcp-allow
      class="btn"
      class:danger={review.deleting}
      class:primary={!review.deleting}
      onclick={() => onresolve(true)}><Check size={15} />{t('mcp.allow')}</button
    >
  </footer>
</dialog>

<style>
  dialog {
    margin: auto;
    inline-size: min(520px, calc(100vw - 36px));
    max-block-size: calc(100dvh - 48px);
    border: 1px solid var(--border);
    padding: 0;
    overflow: hidden;
    background: var(--bg-elev);
    box-shadow: var(--shadow-lg);
    color: var(--text);
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: transparent;
  }
  header,
  footer {
    flex: none;
    padding: 15px 18px;
    gap: 10px;
  }
  header {
    border-block-end: 1px solid var(--border);
  }
  h2 {
    font-size: 16px;
    margin: 0 0 4px;
  }
  .shield,
  .mark {
    display: inline-grid;
    place-items: center;
    flex: none;
    background: var(--accent-soft);
    color: var(--accent-text);
    border-radius: var(--radius-sm);
  }
  .shield {
    inline-size: 36px;
    block-size: 36px;
  }
  .mark {
    inline-size: 23px;
    block-size: 23px;
  }
  .meta {
    color: var(--text-2);
    gap: 6px;
  }
  .meta span {
    flex: none;
  }
  .scroll {
    min-block-size: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 4px 18px 12px;
  }
  ol,
  li,
  dl,
  dd {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    padding: 13px 0;
    overflow-wrap: anywhere;
  }
  li + li {
    border-block-start: 1px solid var(--border);
  }
  .heading {
    flex-wrap: wrap;
    column-gap: 8px;
    row-gap: 4px;
  }
  .heading bdi {
    font-weight: 500;
    color: var(--text-2);
  }
  dl {
    display: grid;
    grid-template-columns: fit-content(35%) minmax(0, 1fr);
    gap: 5px 14px;
    padding-inline-start: 31px;
    margin-block-start: 7px;
    font-size: 13px;
  }
  dt {
    color: var(--text-2);
  }
  dd {
    display: flex;
    gap: 4px 8px;
    align-items: center;
    flex-wrap: wrap;
    min-inline-size: 0;
    white-space: pre-wrap;
    user-select: text;
  }
  dd bdi,
  .heading bdi {
    min-inline-size: 0;
  }
  .previous,
  .expand,
  dd :global(svg) {
    color: var(--text-2);
  }
  .changed {
    font-weight: 600;
    color: var(--accent-text);
  }
  .removing .mark {
    background: var(--danger-soft);
    color: var(--danger);
  }
  .removing strong,
  .warning {
    color: var(--danger);
  }
  .warning {
    margin-block-start: 8px;
    padding-inline-start: 31px;
    align-items: baseline;
  }
  .warning :global(svg) {
    flex: none;
  }
  .expand {
    margin-block-start: 4px;
  }
  .expand[aria-expanded='true'] :global(svg) {
    transform: rotate(180deg);
  }
  pre {
    max-block-size: 36vh;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--bg);
    border-radius: var(--radius-sm);
    font: 12px/1.5 var(--font-mono);
    padding: 10px;
    text-align: start;
    user-select: text;
  }
  footer {
    border-block-start: 1px solid var(--border);
    justify-content: flex-end;
  }
  @media (width < 500px) {
    dl {
      padding-inline-start: 0;
      column-gap: 9px;
    }
  }
</style>
