<script lang="ts">
  import { ChevronDown, ChevronRight, FileText, History, Tag, Tags } from '@lucide/svelte'
  import type { DocPage, Id } from '$lib/core/model'
  import { documentGroups } from '$lib/core/docFolders'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'

  let {
    documents,
    recent,
    selectedId,
    onpick
  }: {
    documents: DocPage[]
    recent: Id[]
    selectedId: Id | null
    onpick: (doc: DocPage) => void
  } = $props()

  const memo = ui.memo<{ expandedDocGroups: string[] }>('docs')
  const groups = $derived(documentGroups(documents, recent))
  let expanded = $state.raw(
    new Set<string>(Array.isArray(memo.expandedDocGroups) ? memo.expandedDocGroups : [])
  )
  function toggle(key: string): void {
    const next = new Set(expanded)
    if (!next.delete(key)) next.add(key)
    expanded = next
    memo.expandedDocGroups = [...next]
    ui.saveWorkingStateSoon()
  }
</script>

{#snippet shortcut(doc: DocPage)}
  <button
    class="shortcut"
    class:active={doc.id === selectedId}
    data-doc-shortcut={doc.id}
    title={doc.title || t('docs.untitled')}
    onclick={() => onpick(doc)}
  >
    <FileText size={14} />
    <span class="caption">{doc.title || t('docs.untitled')}</span>
    {#if doc.tags?.length}
      <span class="tiny muted labels" title={doc.tags.join(', ')}>{doc.tags.join(', ')}</span>
    {/if}
  </button>
{/snippet}

{#snippet heading(key: string, label: string, count: number)}
  <button
    class="group-toggle"
    data-doc-group={key}
    aria-expanded={expanded.has(key)}
    title={label}
    onclick={() => toggle(key)}
  >
    {#if expanded.has(key)}<ChevronDown size={13} />{:else}<ChevronRight size={13} />{/if}
    {#if key === 'recent'}
      <History size={16} />
    {:else if key === 'tags'}
      <Tags size={16} />
    {:else}
      <Tag size={14} />
    {/if}
    <span class="caption">{label}</span>
    <span class="tiny muted">{count}</span>
  </button>
{/snippet}

<div class="doc-groups">
  {@render heading('recent', t('sharedFolders.recentDocs'), groups.recent.length)}
  {#if expanded.has('recent')}
    <div class="children" data-recent-docs>
      {#each groups.recent as doc (doc.id)}
        {@render shortcut(doc)}
      {:else}
        <span class="small muted">—</span>
      {/each}
    </div>
  {/if}
  {@render heading('tags', t('common.tags'), groups.tags.length)}
  {#if expanded.has('tags')}
    <div class="children" data-tagged-docs>
      {#each groups.tags as [name, pages] (name)}
        {@const key = 'tag:' + name}
        {@render heading(key, name || t('sharedFolders.untagged'), pages.length)}
        {#if expanded.has(key)}
          <div class="children">
            {#each pages as doc (doc.id)}
              {@render shortcut(doc)}
            {/each}
          </div>
        {/if}
      {:else}
        <span class="small muted">—</span>
      {/each}
    </div>
  {/if}
</div>

<style>
  .doc-groups {
    border-block-end: 1px solid var(--border);
    padding-block-end: 5px;
    margin-block-end: 4px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    width: 100%;
    padding: 6px 8px;
    background: transparent;
    color: var(--text-2);
    border: 0;
    border-radius: var(--radius-sm);
    cursor: pointer;
    text-align: start;
  }
  button:hover {
    background: var(--bg-hover);
  }
  button.active {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  button :global(svg) {
    flex: none;
    stroke-width: 1.5;
  }
  .group-toggle {
    color: var(--text);
    font-weight: 500;
  }
  .caption {
    flex: 1;
  }
  .caption,
  .labels {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .labels {
    max-inline-size: 40%;
  }
  .children {
    padding-inline-start: 16px;
  }
</style>
