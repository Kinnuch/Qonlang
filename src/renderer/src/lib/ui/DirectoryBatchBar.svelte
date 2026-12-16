<script module lang="ts">
  export type DirectoryAction =
    'copy' | 'cut' | 'paste' | 'move' | 'export' | 'delete' | 'all' | 'clear'
</script>

<script lang="ts">
  import {
    Copy,
    Scissors,
    ClipboardPaste,
    FolderInput,
    Upload,
    Trash2,
    SquareCheck,
    Square,
    MinusSquare,
    X
  } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { shortcutAccelerator, shortcutLabel } from '$lib/state/shortcuts.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import { completeContextActions, type ContextAction } from './contextActions'
  import HelpDot from './HelpDot.svelte'

  let {
    count,
    total,
    menu = $bindable(null),
    run,
    busy
  }: {
    count: number
    total: number
    menu?: { x: number; y: number } | null
    run: (action: DirectoryAction) => unknown
    busy: boolean
  } = $props()

  const controls = [
    ['copy', Copy, 'clipboard.copy', 'recordCopy'],
    ['cut', Scissors, 'clipboard.cut', 'recordCut'],
    ['paste', ClipboardPaste, 'clipboard.paste', 'recordPaste'],
    ['move', FolderInput, 'sharedFolders.move', null],
    ['export', Upload, 'sharedFolders.batchExport', null],
    ['delete', Trash2, 'common.delete', 'recordDelete']
  ] as const
  const all = $derived(count > 0 && count === total)
  const label = $derived(t('sharedFolders.batchCount', { n: count }))
  function enabled(action: DirectoryAction): boolean {
    return !busy && !projectState.readOnly && (count > 0 || action === 'paste')
  }
  function actions(): ContextAction[] {
    const items = controls.map(([id, , key, shortcut]) => ({
      id,
      label: t(key),
      enabled: enabled(id),
      shortcut: shortcut ? shortcutAccelerator(shortcut) : undefined,
      run: () => run(id),
      danger: id === 'delete'
    }))
    const remove = items.pop()
    return completeContextActions(
      [
        ...items,
        { id: 'selection-divider', type: 'separator', label: '' },
        {
          id: 'all',
          label: t('table.selectAll'),
          shortcut: 'CmdOrCtrl+A',
          enabled: !all,
          run: () => run('all')
        },
        { id: 'clear', label: t('corpus.clearSelection'), run: () => run('clear') }
      ],
      remove
    )
  }
</script>

<div class="row bulk" class:chosen={count > 0} data-directory-bulk data-directory-count={count}>
  <button
    type="button"
    class="btn icon sm check-all"
    class:ghost={!projectState.readOnly}
    data-directory-action="all"
    role="checkbox"
    aria-checked={all ? true : count ? 'mixed' : false}
    title={all ? t('corpus.clearSelection') : t('table.selectAll')}
    aria-label={all ? t('corpus.clearSelection') : t('table.selectAll')}
    disabled={!total || busy}
    onclick={() => run(all ? 'clear' : 'all')}
  >
    {#if all}<SquareCheck size={16} />{:else if count}<MinusSquare size={16} />{:else}<Square
        size={16}
      />{/if}
  </button>
  <span class="small summary" aria-live="polite" title={label}>
    <span class="wide">{label}</span><span class="narrow">{count}</span>
  </span>
  <span class="hint"><HelpDot tip={t('sharedFolders.selectionHelp')} /></span>
  <span class="grow"></span>
  {#each controls as [action, Icon, key, shortcut] (action)}
    <button
      type="button"
      class="btn ghost icon sm"
      class:danger={action === 'delete'}
      data-directory-action={action}
      title={t(key) + (shortcut ? ' · ' + shortcutLabel(shortcut) : '')}
      aria-label={t(key)}
      disabled={!enabled(action)}
      onclick={() => run(action)}
    >
      <Icon size={15} />
      {#if action === 'export'}<span class="export-label">{t(key)}</span>{/if}
    </button>
  {/each}
  <button
    type="button"
    class="btn sm icon"
    class:ghost={!projectState.readOnly}
    data-directory-action="clear"
    title={t('corpus.clearSelection')}
    aria-label={t('corpus.clearSelection')}
    disabled={!count || busy}
    onclick={() => run('clear')}
  >
    <X size={15} />
  </button>
</div>

{#if menu && count}
  {#key menu}
    <ContextMenu
      mark="file"
      x={menu.x}
      y={menu.y}
      items={actions()}
      onclose={() => (menu = null)}
    />
  {/key}
{/if}

<style>
  .bulk {
    position: sticky;
    z-index: 3;
    inset-block-start: 0;
    /* 非整数显示缩放时也遮住吸顶边界的亚像素。 */
    box-shadow: 0 -1px 0 var(--bg-elev);
    padding-block: 5px;
    margin-block-end: 6px;
    border-block-end: 1px solid var(--border);
    background: var(--bg-elev);
    gap: 2px;
    flex-wrap: wrap;
  }
  .bulk .btn.icon {
    flex: none;
    padding: 4px 5px;
    gap: 4px;
    min-height: 26px;
  }
  .summary {
    white-space: nowrap;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
    max-inline-size: calc(100% - 260px);
  }
  .chosen .summary,
  .chosen .check-all {
    color: var(--accent-text);
  }
  .narrow,
  .export-label {
    display: none;
  }
  .hint {
    display: flex;
  }
  @container (width >= 445px) {
    .export-label {
      display: inline;
    }
    .summary {
      max-inline-size: calc(100% - 365px);
    }
  }
  @container (width < 345px) {
    .wide,
    .hint {
      display: none;
    }
    .narrow {
      display: inline;
    }
    .summary {
      max-inline-size: calc(100% - 204px);
    }
    .bulk .btn.icon {
      padding-inline: 3px;
    }
    .bulk {
      gap: 1px;
    }
  }
</style>
