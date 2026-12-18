<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { TABLE_ACTIONS, validSize } from '$lib/core/documentTable'
  import type { DocumentCommand } from '$lib/core/documentToolbar'
  import { tableIcon } from './documentToolIcons'
  import { Table2, TableProperties } from '@lucide/svelte'

  let {
    latex = false,
    inTable,
    oncommand
  }: { latex?: boolean; inTable: boolean; oncommand: (command: DocumentCommand) => void } = $props()
  let selecting = false
  let rows = $state(3),
    columns = $state(3),
    header = $state(true),
    border = $state(true)
  const quickRows = 8,
    quickColumns = 10
  let hover = $state<{ r: number; c: number } | null>(null)
  function insert(r = rows, c = columns): void {
    if (validSize(r, c)) oncommand({ kind: 'table', rows: r, columns: c, header, border })
  }
  // 打开浮层时锁定单元格上下文，避免数字框获得焦点以后把表格命令收起。
  const hasCells = untrack(() => inTable)
  let editing = $state(hasCells)
</script>

{#if hasCells}
  <div class="seg table-tabs">
    <button type="button" class:active={editing} onclick={() => (editing = true)}>
      <TableProperties size={14} />{t('docs.tools.editTable')}
    </button>
    <button type="button" class:active={!editing} onclick={() => (editing = false)}>
      <Table2 size={14} />{t('docs.tools.newTable')}
    </button>
  </div>
{/if}
{#if editing}
  <div class="actions">
    {#each TABLE_ACTIONS.filter((a) => !latex || !/^(merge|split)/.test(a)) as action (action)}
      {@const Icon = tableIcon[action]}
      <button
        type="button"
        class="btn ghost sm"
        class:danger={action === 'removeRow' || action === 'removeColumn'}
        data-doc-table-action={action}
        title={t(`docs.tools.actions.${action}`)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => oncommand({ kind: 'tableEdit', action })}
      >
        <Icon size={15} />{t(`docs.tools.actions.${action}`)}
      </button>
    {/each}
  </div>
{:else}
  <form
    onsubmit={(e) => {
      e.preventDefault()
      insert()
    }}
  >
    <div class="row measure">
      <label class="small"
        >{t('docs.tools.rows')}<input
          data-doc-table-rows
          class="input"
          type="number"
          required
          min="1"
          max="500"
          step="1"
          bind:value={rows}
        /></label
      >
      <label class="small"
        >{t('docs.tools.columns')}<input
          data-doc-table-columns
          class="input"
          type="number"
          required
          min="1"
          max="100"
          step="1"
          bind:value={columns}
        /></label
      >
    </div>
    <div class="small muted" aria-live="polite">
      {t('docs.tools.sizeHint', { rows: hover?.r ?? rows ?? 0, cols: hover?.c ?? columns ?? 0 })}
    </div>
    <div
      class="quick"
      role="group"
      aria-label={t('docs.tools.table')}
      style:grid-template-columns={'repeat(' + quickColumns + ', minmax(0, 1fr))'}
      onpointerleave={() => {
        hover = null
        selecting = false
      }}
    >
      {#each Array(quickColumns * quickRows) as _, i (i)}
        {@const r = Math.floor(i / quickColumns) + 1}
        {@const c = (i % quickColumns) + 1}
        <button
          type="button"
          aria-label={t('docs.tools.sizeHint', { rows: r, cols: c })}
          tabindex="-1"
          data-doc-table-size={r + 'x' + c}
          class:lit={r <= (hover?.r ?? rows) && c <= (hover?.c ?? columns)}
          onpointerenter={() => (hover = { r, c })}
          onpointerdown={(e) => {
            selecting = e.pointerType === 'mouse' && e.button === 0
            if (selecting) e.preventDefault()
          }}
          onpointerup={(e) => {
            if (selecting && e.button === 0) {
              selecting = false
              insert(r, c)
            }
          }}
          onclick={(e) => {
            if (e.detail === 0 || !(e instanceof PointerEvent) || e.pointerType !== 'mouse')
              insert(r, c)
          }}
        >
        </button>
      {/each}
    </div>
    <div class="row wrap">
      <label class="row small"
        ><input data-doc-table-header type="checkbox" bind:checked={header} />{t(
          'docs.tools.header'
        )}</label
      >
      <label class="row small"
        ><input data-doc-table-border type="checkbox" bind:checked={border} />{t(
          'docs.tools.borders'
        )}</label
      >
    </div>
    {#if !validSize(rows, columns)}
      <span class="small warn" role="alert">{t('docs.tools.limit')}</span>
    {/if}
    <button
      class="btn sm primary"
      type="submit"
      disabled={!validSize(rows, columns)}
      data-doc-table-insert
    >
      <Table2 size={14} />{t('docs.tools.newTable')}
    </button>
  </form>
{/if}

<style>
  .warn {
    color: var(--danger);
  }
  form {
    display: grid;
    gap: 10px;
  }
  .table-tabs {
    margin-block-end: 8px;
  }
  .measure label {
    display: flex;
    gap: 6px;
    align-items: center;
    flex: 1;
    min-width: 0;
  }
  .measure input {
    min-width: 0;
    width: auto;
    flex: 1;
  }
  .quick {
    display: grid;
    min-inline-size: 0;
    user-select: none;
    touch-action: manipulation;
  }
  .quick button {
    display: grid;
    aspect-ratio: 1;
    min-height: 0;
    min-width: 0;
    padding: 2px;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .quick button::before {
    content: '';
    background: var(--bg-sunken);
    border: 1px solid var(--border-strong);
    border-radius: 3px;
  }
  .quick button.lit::before {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 3px;
  }
  .actions .btn,
  .table-tabs button {
    text-align: start;
    white-space: normal;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .actions .btn:nth-child(5),
  .actions .btn:nth-child(6),
  .actions .btn:nth-child(11),
  .actions .btn:nth-child(12) {
    margin-block-start: 5px;
  }
  .actions .btn :global(svg) {
    flex: none;
  }
  form .primary {
    justify-content: center;
  }
</style>
