<script lang="ts">
  import { untrack, tick } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import { FileSpreadsheet, Quote, RotateCcw, Check, Search } from '@lucide/svelte'
  import type { Project, Id } from '$lib/core/model'
  import { collectFieldSheet, fieldExample, fieldWorkbook } from '$lib/export/fieldSheet'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { platform } from '$lib/platform'
  import { projectState } from '$lib/state/project.svelte'
  import HelpDot from './HelpDot.svelte'

  let { project }: { project: Project } = $props()
  type State = {
    id: string
    selected: string
    query: string
    missing: boolean
    choices: [Id, Id | null][]
  }
  const memo = ui.memo<{ fieldSheet: State }>('settings')
  const initial = untrack(() =>
    memo.fieldSheet?.id === project.meta.id ? memo.fieldSheet : undefined
  )
  const choices = new SvelteMap<Id, Id | null>(initial?.choices)
  let selected = $state(initial?.selected ?? '')
  let query = $state(initial?.query ?? '')
  let missing = $state(initial?.missing ?? false)
  let sentenceQuery = $state('')
  let showWords = $state(30),
    showSentences = $state(15)
  let busy = $state(false)
  const sheet = $derived(collectFieldSheet(project))
  const rows = $derived.by(() => {
    const q = query.trim().normalize('NFC').toLowerCase()
    const matches = sheet.words.filter(
      (w) =>
        (!missing || !fieldExample(sheet, w, choices)) &&
        (!q ||
          [w.spelling, w.ipa, w.meaning, w.language].some((v) =>
            v.normalize('NFC').toLowerCase().includes(q)
          ))
    )
    if (!q) return matches
    // 先列完整词头，避免前面一个较长的词恰好包含搜索词、抢先显示了别的例句。
    const exact = (w: (typeof matches)[number]): boolean =>
      w.spelling.normalize('NFC').toLowerCase() === q
    return [...matches.filter(exact), ...matches.filter((w) => !exact(w))]
  })
  const word = $derived(rows.find((w) => w.id === selected) ?? rows[0])
  const current = $derived(word ? fieldExample(sheet, word, choices) : null)
  const corpus = $derived(word ? (sheet.byLanguage.get(word.languageId) ?? []) : [])
  const results = $derived.by(() => {
    const q = sentenceQuery.trim().normalize('NFC').toLowerCase()
    const hits = q
      ? corpus.filter((s) =>
          [s.text, s.translation, s.source].some((v) =>
            v.normalize('NFC').toLowerCase().includes(q)
          )
        )
      : corpus
    if (!word?.suggested || !hits.includes(word.suggested)) return hits
    return [word.suggested, ...hits.filter((s) => s !== word.suggested)]
  })
  $effect(() => {
    memo.fieldSheet = { id: project.meta.id, selected, query, missing, choices: [...choices] }
  })
  $effect(() => {
    void word?.id
    sentenceQuery = ''
    showSentences = 15
  })
  async function save(): Promise<void> {
    if (busy || project !== projectState.project) return
    if (projectState.readOnly) {
      ui.toast(t('readonly.exportBlocked'))
      return
    }
    busy = true
    try {
      await tick()
      if (project !== projectState.project || projectState.readOnly) return
      const data = fieldWorkbook(sheet, choices, {
        lexicon: t('nav.lexicon'),
        corpus: t('nav.corpus'),
        language: t('fieldSheet.language'),
        word: t('fieldSheet.word'),
        meaning: t('fieldSheet.meaning'),
        sentence: t('fieldSheet.sentence'),
        translation: t('fieldSheet.translation'),
        source: t('fieldSheet.source')
      })
      const title = (project.meta.name + '-' + t('fieldSheet.title'))
        .replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')
        .slice(0, 138)
        .replace(/[\ud800-\udbff]$/, '')
      if (await platform.saveBinaryFile(title + '.xlsx', data)) ui.toast(t('fieldSheet.done'))
    } catch (error) {
      ui.error(
        error instanceof RangeError && error.message === 'XLSX'
          ? t('fieldSheet.tooLong')
          : String(error)
      )
    } finally {
      busy = false
    }
  }
</script>

<section data-field-sheet class="sheet">
  <div class="heading">
    <strong>{t('fieldSheet.title')}</strong>
    <HelpDot tip={t('fieldSheet.hint')} />
  </div>
  <div class="counts small">
    {t('fieldSheet.counts', { words: sheet.words.length, sentences: sheet.corpus.length })}
  </div>
  <button
    class="btn primary"
    type="button"
    data-field-save
    disabled={busy || !(sheet.words.length || sheet.corpus.length)}
    onclick={save}
  >
    <FileSpreadsheet size={16} />{busy ? t('common.saving') : t('fieldSheet.save')}<span>.xlsx</span
    >
  </button>
  <label class="search">
    <Search size={14} />
    <input
      data-field-search
      class="input"
      type="search"
      aria-label={t('fieldSheet.findWord')}
      placeholder={t('fieldSheet.findWord')}
      bind:value={query}
      oninput={() => {
        showWords = 30
        selected = ''
      }}
    />
  </label>
  <label class="check small"
    ><input
      type="checkbox"
      data-field-missing
      bind:checked={missing}
      onchange={() => (showWords = 30)}
    />{t('fieldSheet.missing')}</label
  >
  <div class="list words">
    {#each rows.slice(0, showWords) as w (w.id)}
      <button
        type="button"
        data-field-word={w.id}
        class:active={word?.id === w.id}
        aria-pressed={word?.id === w.id}
        onclick={() => (selected = w.id)}
      >
        <span class="line"
          ><strong class="data">{w.spelling || '—'}</strong><small>{w.language}</small></span
        >
        <span class="line small"
          ><span>{w.meaning || '—'}</span>{#if fieldExample(sheet, w, choices)}<Quote
              size={13}
            />{/if}</span
        >
      </button>
    {:else}
      <p class="small muted">{t('common.noResults')}</p>
    {/each}
    {#if rows.length > showWords}<button
        class="more"
        type="button"
        onclick={() => (showWords += 30)}>{t('fieldSheet.more')}</button
      >{/if}
  </div>
  {#if word}
    <div class="preview" data-field-preview>
      <div class="line">
        <strong class="data">{word.spelling || '—'}</strong><span class="data"
          >{word.ipa || '—'}</span
        >
      </div>
      <span class="small">{word.meaning || '—'}</span>
      <div class="example" data-field-selected={current?.id ?? ''}>
        {#if current}
          <span class="data">{current.text}</span>
          {#if current.translation}<span class="small">{current.translation}</span>{/if}
          {#if current.source}<small>{current.source}</small>{/if}
        {:else}<span class="small muted"
            >{t('fieldSheet.sentence')} · {t('fieldSheet.unspecified')}</span
          >{/if}
      </div>
      <div class="actions">
        {#if choices.has(word.id)}
          <button
            type="button"
            class="btn ghost sm"
            data-field-reset
            onclick={() => choices.delete(word!.id)}
            ><RotateCcw size={13} />{t('fieldSheet.reset')}</button
          >
        {:else}<small>{t('fieldSheet.automatic')}</small>{/if}
        {#if current}<button
            type="button"
            class="btn ghost sm"
            data-field-clear
            onclick={() => choices.set(word!.id, null)}>{t('fieldSheet.unspecified')}</button
          >{/if}
      </div>
    </div>
    {#if corpus.length}
      <label class="search">
        <Search size={14} />
        <input
          class="input"
          type="search"
          data-field-sentence-search
          aria-label={t('fieldSheet.findSentence')}
          placeholder={t('fieldSheet.findSentence')}
          bind:value={sentenceQuery}
          oninput={() => (showSentences = 15)}
        />
      </label>
      {#key word.id}
        <div class="list sentences">
          {#each results.slice(0, showSentences) as s (s.id)}
            <button
              type="button"
              class:active={current?.id === s.id}
              data-field-sentence={s.id}
              aria-pressed={current?.id === s.id}
              onclick={() => choices.set(word!.id, s.id)}
            >
              <span class="line"
                ><span class="data">{s.text}</span>{#if current?.id === s.id}<Check
                    size={14}
                  />{/if}</span
              >
              {#if s.translation}<span class="small">{s.translation}</span>{/if}
              {#if s.source}<small>{s.source}</small>{/if}
            </button>
          {:else}<p class="small muted">{t('common.noResults')}</p>
          {/each}
          {#if results.length > showSentences}<button
              type="button"
              class="more"
              onclick={() => (showSentences += 15)}>{t('fieldSheet.more')}</button
            >{/if}
        </div>
      {/key}
    {:else}<span class="small muted">{t('fieldSheet.empty')}</span>{/if}
  {/if}
</section>

<style>
  .sheet {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }
  .heading,
  .line,
  .actions,
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .line,
  .actions {
    justify-content: space-between;
  }
  .actions {
    flex-wrap: wrap;
  }
  .counts,
  small,
  .small {
    color: var(--text-2);
  }
  .counts {
    margin-block-start: -6px;
  }
  .btn.primary {
    justify-content: center;
  }
  .btn.primary span {
    font-size: 12px;
  }
  .search {
    display: flex;
    align-items: center;
    position: relative;
  }
  .search :global(svg) {
    position: absolute;
    inset-inline-start: 10px;
    color: var(--text-3);
    pointer-events: none;
  }
  .search input {
    padding-inline-start: 30px;
    font-size: 13px;
    min-inline-size: 0;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-block-size: 175px;
    overflow: auto;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    border-radius: var(--radius-sm);
    padding: 3px;
  }
  .list button {
    display: flex;
    flex-direction: column;
    text-align: start;
    flex: none;
    gap: 2px;
    background: transparent;
    border: 1px solid transparent;
    outline-offset: -2px;
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .list button:hover {
    background: var(--bg-hover);
  }
  .list button.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .list .line {
    inline-size: 100%;
  }
  .list .line :global(svg) {
    flex: none;
    color: var(--accent-text);
  }
  .list .more {
    align-items: center;
    color: var(--accent-text);
    font-size: 13px;
  }
  .list p {
    padding: 6px 8px;
  }
  .words {
    max-block-size: 144px;
  }
  .words .line > * {
    min-inline-size: 0;
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .words small {
    max-inline-size: 40%;
  }
  .preview {
    background: var(--bg-sunken);
    padding: 12px;
    border-radius: var(--radius-sm);
    display: grid;
    gap: 4px;
    overflow-wrap: anywhere;
  }
  .preview .data {
    font-size: 16px;
  }
  .preview .example {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-block-start: 1px solid var(--border);
    padding-block-start: 7px;
    margin-block-start: 3px;
  }
  .preview .example .data {
    white-space: pre-wrap;
  }
  .actions .btn {
    padding: 3px;
  }
</style>
