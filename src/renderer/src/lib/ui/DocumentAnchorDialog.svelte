<script lang="ts">
  import { Bookmark, Link2, X, Search, Heading, Check } from '@lucide/svelte'
  import { onMount, untrack } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { documentAnchors, validBookmark, anchorHref } from '$lib/core/documentAnchors'
  import { projectFolders } from '$lib/core/projectFolders'
  import { createFolderIndex } from '$lib/core/folderTree'
  import type { DocPage, Project } from '$lib/core/model'

  let {
    project,
    page,
    marker,
    initial,
    onapply,
    oncancel
  }: {
    project: Project
    page: DocPage
    marker: boolean
    initial: string
    onapply: (href: string, label: string) => void
    oncancel: () => void
  } = $props()
  let dialog: HTMLDialogElement
  let targetId = $state(untrack(() => page.id))
  let key = $state('')
  let filter = $state('')
  let label = $state(untrack(() => (marker ? '' : initial)))
  let name = $state('')
  const pages = $derived([page, ...project.docs.filter((d) => d.id !== page.id)])
  const index = $derived(createFolderIndex(projectFolders(project)))
  const target = $derived(project.docs.find((d) => d.id === targetId))
  const all = $derived(target ? documentAnchors(target) : [])
  const matches = $derived(
    all.filter((a) => (a.title + ' ' + a.key).toLowerCase().includes(filter.toLowerCase().trim()))
  )
  const chosen = $derived(matches.find((a) => a.key === key && !a.duplicate))
  const conflict = $derived(all.some((a) => a.key === name.trim()))
  const allowed = $derived(marker ? validBookmark(name.trim()) && !conflict : !!chosen)
  const title = $derived(t(marker ? 'docs.tools.bookmark' : 'docs.tools.anchor'))
  const titleKey = (d: DocPage): string => JSON.stringify([d.title, d.languageId, d.folderId || ''])
  const counts = $derived.by(() => {
    const result = new Map<string, number>()
    for (const d of pages) result.set(titleKey(d), (result.get(titleKey(d)) ?? 0) + 1)
    return result
  })
  function descriptor(d: DocPage): string {
    if (page.id === d.id)
      return t('docs.navigation.thisPage') + ' · ' + (d.title || t('docs.untitled'))
    const lang = project.languages.find((l) => l.id === d.languageId)?.name ?? t('docs.projectWide')
    const path =
      index
        .path(d.folderId ?? '')
        .map((f) => f.name)
        .join(' / ') || 'Default'
    const same = (counts.get(titleKey(d)) ?? 0) > 1
    return [d.title || t('docs.untitled'), path, lang, same ? d.id.slice(-7) : '']
      .filter(Boolean)
      .join(' · ')
  }
  function submit(): void {
    if (!allowed || !target) return
    if (marker) onapply('', name.trim())
    else if (chosen)
      onapply(anchorHref(page.id, target.id, chosen.key), label.trim() || chosen.title)
  }
  onMount(() => {
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true })
    return () => dialog?.close()
  })
</script>

<dialog class="card" bind:this={dialog} data-doc-anchor-dialog aria-label={title} {oncancel}>
  <form
    onsubmit={(event) => {
      event.preventDefault()
      submit()
    }}
  >
    <div class="row head">
      {#if marker}<Bookmark size={17} />{:else}<Link2 size={17} />{/if}
      <h2 class="grow">{title}</h2>
      <button
        type="button"
        class="btn icon ghost sm"
        aria-label={t('common.close')}
        onclick={oncancel}><X size={16} /></button
      >
    </div>
    {#if marker}
      <label class="field"
        >{t('docs.navigation.name')}
        <input
          class="input"
          data-first
          data-doc-mark-name
          bind:value={name}
          maxlength="96"
          placeholder={t('docs.navigation.nameHint')}
        />
      </label>
      {#if name && !allowed}<span role="alert" class="warn small"
          >{t(conflict ? 'docs.navigation.duplicate' : 'docs.navigation.nameHint')}</span
        >{/if}
    {:else}
      <label class="field"
        >{t('docs.navigation.destination')}
        <select
          class="select"
          data-doc-target-page
          data-first
          bind:value={targetId}
          onchange={() => {
            key = ''
            filter = ''
          }}
        >
          {#each pages as d (d.id)}<option value={d.id}>{descriptor(d)}</option>{/each}
        </select>
      </label>
      <div class="row search">
        <Search size={15} /><input
          class="input grow"
          type="search"
          data-doc-target-search
          placeholder={t('docs.navigation.search')}
          aria-label={t('docs.navigation.search')}
          bind:value={filter}
        />
      </div>
      <div class="targets" role="group" aria-label={t('docs.navigation.search')}>
        {#each matches as entry (entry)}
          <button
            type="button"
            data-doc-target={entry.key}
            aria-pressed={key === entry.key}
            class:chosen={key === entry.key}
            class="target"
            disabled={entry.duplicate}
            title={entry.duplicate ? t('docs.navigation.duplicate') : entry.title}
            style:padding-inline-start={10 + Math.max(0, entry.level - 1) * 12 + 'px'}
            onclick={() => (key = entry.key)}
          >
            {#if entry.kind === 'heading'}<Heading size={14} />{entry.level}{:else}<Bookmark
                size={14}
              />{/if}
            <span class="grow">{entry.title}</span>
            {#if entry.duplicate}<span class="small warn">{t('docs.navigation.duplicate')}</span>
            {:else if entry.kind === 'heading'}<span class="small muted key">#{entry.key}</span
              >{/if}
            {#if key === entry.key}<Check size={15} />{/if}
          </button>
        {:else}
          <p class="small muted">{t(all.length ? 'common.noResults' : 'docs.navigation.empty')}</p>
        {/each}
      </div>
      <label class="field"
        >{t('docs.tools.linkText')}
        <input
          class="input"
          data-doc-target-label
          bind:value={label}
          placeholder={chosen?.title ?? ''}
          maxlength="512"
        />
      </label>
    {/if}
    <div class="row foot">
      <span class="grow"></span>
      <button type="button" class="btn" onclick={oncancel}>{t('common.cancel')}</button>
      <button class="btn primary" type="submit" data-doc-anchor-apply disabled={!allowed}
        >{t('common.ok')}</button
      >
    </div>
  </form>
</dialog>

<style>
  dialog {
    inline-size: min(510px, 94vw);
    max-block-size: 90vh;
    padding: 0;
    color: var(--text);
    background: var(--bg-elev);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-lg);
    margin: auto;
    overflow: auto;
  }
  dialog::backdrop {
    background: color-mix(in srgb, black 27%, transparent);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px;
  }
  .head {
    gap: 8px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  .field {
    margin: 0;
    font-size: 13px;
    color: var(--text-2);
    min-inline-size: 0;
  }
  .field :is(input, select) {
    inline-size: 100%;
    min-inline-size: 0;
  }
  .search {
    position: relative;
    color: var(--text-2);
  }
  .search :global(svg) {
    position: absolute;
    inset-inline-start: 10px;
  }
  .search input {
    padding-inline-start: 32px;
    min-inline-size: 0;
  }
  .targets {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    max-block-size: min(34vh, 295px);
    overflow: auto;
    padding: 4px;
  }
  .targets p {
    padding: 10px;
    margin: 0;
  }
  .target {
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: start;
    inline-size: 100%;
    padding: 7px 10px;
    color: inherit;
    font: inherit;
    cursor: pointer;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
  }
  .target:disabled {
    cursor: default;
    opacity: 0.7;
  }
  .target:hover {
    background: var(--bg-hover);
  }
  .target.chosen {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .target span {
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  .key {
    max-inline-size: 36%;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .target :global(svg) {
    flex: none;
  }
  .foot {
    gap: 8px;
    padding-block-start: 4px;
  }
</style>
