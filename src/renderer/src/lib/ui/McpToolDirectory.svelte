<script lang="ts">
  import { BookOpen, ChevronDown, Eye, Pencil, ShieldCheck, Search } from '@lucide/svelte'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import { mcpTools } from '$lib/mcp/tools'
  import { actionLabel } from '$lib/mcp/confirmationLabels'
  import { ui } from '$lib/state/ui.svelte'

  const tools = mcpTools()
  const memo = ui.memo<{ mcpSearch: string; mcpFilter: string; mcpOpen: boolean }>('settings')
  let open = $state(memo.mcpOpen ?? false)
  let search = $state(memo.mcpSearch ?? '')
  let filter = $state(memo.mcpFilter ?? '')
  $effect(() => {
    Object.assign(memo, { mcpOpen: open, mcpSearch: search, mcpFilter: filter })
  })
  const matches = $derived(
    tools.filter((tool) => {
      if (
        (filter === 'read' && tool.write) ||
        (filter === 'edit' && !tool.write) ||
        (filter === 'ask' && !tool.destructive)
      )
        return false
      const q = search.trim().toLowerCase()
      return (
        !q ||
        (tool.name + ' ' + tool.description + ' ' + (actionLabel(tool.name, i18n.locale) ?? ''))
          .toLowerCase()
          .includes(q)
      )
    })
  )
  const fieldId = $props.id()
</script>

<div class="catalog">
  <button
    data-mcp-catalog
    class="btn sm"
    type="button"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <BookOpen size={14} />{t('mcp.lookup')} · {t('mcp.tools', { n: tools.length })}<ChevronDown
      size={14}
    />
  </button>
  {#if open}
    <div class="sheet">
      <div class="row tools">
        <label class="query grow" for={fieldId}>
          <Search size={14} />
          <input
            class="input"
            data-mcp-find
            id={fieldId}
            type="search"
            placeholder={t('mcp.search')}
            aria-label={t('mcp.search')}
            bind:value={search}
          />
        </label>
        <select class="select" bind:value={filter} aria-label={t('mcp.lookup')}>
          <option value="">{t('mcp.tools', { n: tools.length })}</option>
          <option value="read">{t('mcp.read')}</option>
          <option value="edit">{t('mcp.edit')}</option>
          <option value="ask">{t('mcp.ask')}</option>
        </select>
      </div>
      <ul>
        {#each matches as tool (tool.name)}
          <li data-tool-summary={tool.name}>
            <div class="row">
              <code class="grow">{tool.name}</code>
              <span class="row small" class:protected={tool.destructive}>
                {#if tool.destructive}<ShieldCheck size={13} />{t(
                    'mcp.ask'
                  )}{:else if tool.write}<Pencil size={12} />{t('mcp.edit')}{:else}<Eye
                    size={13}
                  />{t('mcp.read')}{/if}
              </span>
            </div>
            {#if i18n.locale.startsWith('zh')}
              <div class="small desc">{tool.description}</div>
            {:else if actionLabel(tool.name, i18n.locale)}
              <div class="small desc">{actionLabel(tool.name, i18n.locale)}</div>
            {/if}
          </li>
        {:else}<li class="small muted">{t('common.noResults')}</li>{/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .catalog {
    margin-block: 10px;
    min-inline-size: 0;
  }
  button[aria-expanded='true'] :global(svg:last-child) {
    transform: rotate(180deg);
  }
  .sheet {
    margin-block-start: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .tools {
    padding: 9px;
    flex-wrap: wrap;
    border-block-end: 1px solid var(--border);
  }
  .query {
    position: relative;
    min-inline-size: min(100%, 144px);
  }
  .query :global(svg) {
    position: absolute;
    inset-inline-start: 9px;
    inset-block-start: 50%;
    transform: translateY(-50%);
    color: var(--text-2);
  }
  input {
    padding-inline-start: 30px;
    min-inline-size: 0;
  }
  select {
    inline-size: auto;
    max-inline-size: 100%;
  }
  ul {
    padding: 0;
    margin: 0;
    list-style: none;
    max-block-size: min(360px, 48vh);
    overflow: auto;
    overscroll-behavior: contain;
  }
  li {
    padding: 10px 12px;
    overflow-wrap: anywhere;
  }
  li + li {
    border-block-start: 1px solid var(--border);
  }
  li .row {
    flex-wrap: wrap;
    gap: 5px;
  }
  li span {
    color: var(--text-2);
  }
  li .protected {
    color: var(--accent-text);
  }
  code {
    font-size: 13px;
    font-weight: 600;
    user-select: text;
  }
  .desc {
    margin-block-start: 3px;
    color: var(--text-2);
    line-height: 1.55;
  }
</style>
