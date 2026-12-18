<script lang="ts">
  /** 文档里插入链接：先挑类型，再搜名字，选中就把 `[[…]]` 写进光标处。 */
  import { projectState } from '$lib/state/project.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { docLinkCandidates, type DocLinkKind } from '$lib/core/docLinks'
  import {
    embedCandidates,
    createDocEmbedResolver,
    formatDocEmbed,
    type EmbedCandidate,
    type DocEmbedKind
  } from '$lib/core/docEmbeds'
  import { Search, CornerDownLeft, Plus, ChevronRight } from '@lucide/svelte'
  import { tick } from 'svelte'
  import DocEmbedCreate from './DocEmbedCreate.svelte'

  let {
    onpick,
    onclose,
    embed = false,
    oncreate,
    folderId,
    languageId
  }: {
    onpick: (text: string) => void
    onclose: () => void
    embed?: boolean
    oncreate?: (add: () => string) => void
    folderId?: string
    languageId?: string | null
  } = $props()

  /** 类型按左侧模块的先后排 */
  const KINDS: DocLinkKind[] = [
    'lexeme',
    'morpheme',
    'language',
    'ruleSet',
    'paradigm',
    'script',
    'sentence',
    'phrase',
    'doc'
  ]
  /** 这几类用数据字体显示 */
  const DATA_KINDS = new Set<DocEmbedKind>(['lexeme', 'morpheme', 'sentence', 'phrase'])

  const project = $derived(projectState.project!)
  let kind = $state<DocEmbedKind>('lexeme')
  const kinds = $derived<DocEmbedKind[]>(
    embed ? [...KINDS.slice(0, 3), 'phoneme', 'orthography', ...KINDS.slice(3)] : KINDS
  )
  let creating = $state(false)
  async function cancelCreate(): Promise<void> {
    creating = false
    await tick()
    inputEl?.focus()
    inputEl?.select()
  }
  let word = $state('')
  let invalid = $state(false)
  let limit = $state(50)
  function kindLabel(k: DocEmbedKind): string {
    if (k === 'phoneme') return t('phonology.tabs.phonemes')
    if (k === 'orthography') return t('phonology.tabs.orthography')
    return t(`docs.kinds.${k}`)
  }
  function reset(): void {
    cursor = 0
    limit = 50
    invalid = false
  }
  let query = $state('')
  let cursor = $state(0)
  let inputEl = $state<HTMLInputElement | null>(null)

  $effect(() => {
    queueMicrotask(() => inputEl?.focus())
  })

  const all = $derived<EmbedCandidate[]>(
    embed
      ? embedCandidates(project, kind, languageId)
      : docLinkCandidates(project, kind as DocLinkKind).map((row) => ({
          ...row,
          option: row.sub ? { sub: row.subId ?? row.sub } : undefined
        }))
  )
  const resolveEmbed = $derived(createDocEmbedResolver(project, languageId))
  const matches = $derived.by((): EmbedCandidate[] => {
    const q = query.trim().toLowerCase()
    const rows = q
      ? all.filter((c) => `${c.name} ${c.sub} ${c.detail}`.toLowerCase().includes(q))
      : all
    return rows
  })
  const list = $derived(matches.slice(0, limit))
  const canCreate = $derived(embed && !!oncreate && !projectState.readOnly && !matches.length)
  $effect(() => {
    if (cursor >= list.length) cursor = Math.max(0, list.length - 1)
  })

  function choose(c: EmbedCandidate): void {
    if (embed) {
      const option =
        c.kind === 'ruleSet' && word.trim() ? { ...c.option, word: word.trim() } : c.option
      if (option?.word && !resolveEmbed({ kind: c.kind, id: c.id, ...option })) {
        invalid = true
        return
      }
      onpick(formatDocEmbed(c.kind, c.id, option))
    } else {
      // 记录名称和标题可以重复或修改，选择器始终保留用户点中的实际 ID。
      const option = c.kind === 'sentence' || c.kind === 'phrase' ? { linkOnly: true } : c.option
      onpick(formatDocEmbed(c.kind, c.id, option))
    }
    onclose()
  }
  function onKey(e: KeyboardEvent): void {
    if (e.isComposing) return
    if (e.key === 'Escape') onclose()
    else if (e.key === 'ArrowDown') {
      e.preventDefault()
      cursor = Math.max(0, Math.min(list.length - 1, cursor + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      cursor = Math.max(0, cursor - 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const c = list[cursor]
      if (c) choose(c)
      else if (canCreate) creating = true
    }
  }
</script>

<div class="backdrop" role="presentation" onclick={onclose}></div>
<div
  class="picker card"
  role="dialog"
  aria-modal="true"
  data-doc-picker={embed ? 'embed' : 'link'}
  aria-label={t(embed ? 'docs.embed' : 'docs.insertLink')}
>
  {#if creating && oncreate && embed}
    <DocEmbedCreate
      {project}
      {kind}
      label={kindLabel(kind)}
      {query}
      {word}
      {languageId}
      {folderId}
      {oncreate}
      oncancel={cancelCreate}
      {onclose}
    />
  {:else}
    <div class="row head">
      <Search size={16} />
      <input
        bind:this={inputEl}
        class="q"
        placeholder={t(embed ? 'docs.embedSearch' : 'docs.linkSearch')}
        bind:value={query}
        onkeydown={onKey}
        oninput={reset}
      />
      <span class="kbd">Esc</span>
    </div>
    <div class="row kinds">
      {#each kinds as k (k)}
        <button
          class="chip"
          data-doc-kind={k}
          class:active={kind === k}
          onclick={() => {
            kind = k
            reset()
            word = ''
            inputEl?.focus()
          }}>{kindLabel(k)}</button
        >
      {/each}
    </div>
    {#if embed && kind === 'ruleSet'}
      <div class="word">
        <label
          >{t('docs.embedCompare')}<input
            class="input"
            type="text"
            maxlength="256"
            data-doc-compare-word
            bind:value={word}
            onkeydown={onKey}
            oninput={() => (invalid = false)}
            placeholder={t('docs.embedWord')}
          /></label
        >
        {#if invalid}<span role="alert" class="small">{t('docs.embedNoEffect')}</span>{/if}
      </div>
    {/if}
    <ul class="list">
      {#each list as c, i (c)}
        <li>
          <button
            class="item"
            data-doc-candidate={c.id}
            data-doc-rule={c.option?.rule}
            class:active={i === cursor}
            onmouseenter={() => (cursor = i)}
            onclick={() => choose(c)}
          >
            <span class="grow ellip"
              ><span class="ttl" class:data={DATA_KINDS.has(c.kind)}
                >{c.name}{#if c.sub}<span class="sep"> › </span>{c.sub}{/if}</span
              >{#if c.detail}<span class="sub">{c.detail}</span>{/if}</span
            >
            {#if i === cursor}<CornerDownLeft size={13} />{/if}
          </button>
        </li>
      {/each}
      {#if matches.length > list.length}<li>
          <button class="btn sm ghost" onclick={() => (limit += 50)}>{t('docs.embedMore')}</button>
        </li>{/if}
      {#if canCreate}
        <li class="create-empty">
          {#if query.trim()}<span class="small muted">{t('common.noResults')}</span>{/if}
          <button
            class="create"
            data-doc-create={kind}
            type="button"
            onclick={() => (creating = true)}
          >
            <span class="plus"><Plus size={16} /></span>
            <span class="grow">
              <strong>{t('docCreate.add', { kind: kindLabel(kind) })}</strong>
              {#if query.trim()}<span class="small hint"
                  >{t('docCreate.hint', { name: query.trim() })}</span
                >{/if}
            </span>
            <ChevronRight size={15} />
          </button>
        </li>
      {:else if !list.length}<li class="none muted small">{t('common.none')}</li>{/if}
    </ul>
  {/if}
</div>

<style>
  .create-empty {
    display: grid;
    gap: 8px;
    padding: 8px;
  }
  .create-empty > .small {
    padding-inline-start: 2px;
  }
  .create {
    display: flex;
    gap: 10px;
    align-items: center;
    inline-size: 100%;
    text-align: start;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elev);
    padding: 11px 12px;
    cursor: pointer;
  }
  .create:hover,
  .create:focus-visible {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .plus {
    inline-size: 32px;
    block-size: 32px;
    display: grid;
    place-items: center;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--accent-text);
    flex: none;
  }
  .create:hover .plus,
  .create:focus-visible .plus {
    background: var(--bg-elev);
  }
  .create .hint {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--text-2);
    margin-block-start: 3px;
    overflow-wrap: anywhere;
  }
  .create > :global(svg) {
    color: var(--text-3);
    flex: none;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(0, 0, 0, 0.18);
  }
  .picker {
    position: fixed;
    z-index: 81;
    left: 50%;
    top: 14vh;
    transform: translateX(-50%);
    width: min(560px, 90vw);
    max-height: 66vh;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }
  .head {
    padding: 10px 14px;
    gap: 10px;
    border-bottom: 1px solid var(--border);
    color: var(--text-3);
  }
  .q {
    flex: 1;
    border: 0;
    background: none;
    font: inherit;
    font-size: 15px;
    color: var(--text);
    outline: none;
  }
  .kbd {
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0 5px;
  }
  .kinds {
    gap: 4px;
    flex-wrap: wrap;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
  }
  .chip {
    border: 1px solid var(--border);
    background: none;
    color: var(--text-2);
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 12px;
    cursor: pointer;
  }
  .chip:hover {
    background: var(--bg-hover);
  }
  .chip.active {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .word {
    display: grid;
    gap: 6px;
    padding: 10px 14px;
    border-block-end: 1px solid var(--border);
  }
  .word label {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 12px;
  }
  .word input {
    flex: 1;
    min-inline-size: 0;
  }
  .word [role='alert'] {
    color: var(--danger);
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 6px;
    overflow: auto;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: start;
    border: 0;
    background: none;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    color: var(--text);
    font: inherit;
  }
  .item.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .ellip {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .ttl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ttl.data {
    font-family: var(--font-data);
  }
  .sep {
    color: var(--text-3);
  }
  .sub {
    font-size: 11px;
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    padding: 10px;
  }
</style>
