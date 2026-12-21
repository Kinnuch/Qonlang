<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { Check, X } from '@lucide/svelte'
  import { t, i18n, pickText } from '$lib/i18n/index.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { MORPHEME_TYPES } from '$lib/core/factory'
  import { docFoldersFor } from '$lib/core/docFolders'
  import { primaryOrthography } from '$lib/core/sourceOrthography'
  import { glossInputLanguages } from '$lib/core/glossInputs'
  import type { DocEmbedKind } from '$lib/core/docEmbeds'
  import type { Project, ScriptType } from '$lib/core/model'
  import { createEmbeddedRecord, type EmbedDraft } from '$lib/core/docEmbedCreation'
  let {
    project,
    kind,
    label,
    query,
    word,
    languageId,
    folderId,
    lexiconOnly = false,
    oncreate,
    oncancel,
    onclose
  }: {
    project: Project
    kind: DocEmbedKind
    label: string
    query: string
    word: string
    languageId?: string | null
    folderId?: string
    lexiconOnly?: boolean
    oncreate: (add: () => string) => void
    oncancel: () => void
    onclose: () => void
  } = $props()

  const owner = untrack(() => project)
  const types: ScriptType[] = [
    'alphabet',
    'abjad',
    'abugida',
    'syllabary',
    'logographic',
    'featural',
    'mixed',
    'other'
  ]
  const names: Partial<Record<DocEmbedKind, string>> = {
    lexeme: 'lexicon.lemma',
    morpheme: 'morphemes.form',
    sentence: 'corpus.text',
    phrase: 'phrasebook.text',
    phoneme: 'phonology.symbol',
    ruleSet: 'soundChanges.setName',
    doc: 'docs.pageTitle'
  }
  const hasFolder = $derived(kind === 'sentence' || kind === 'phrase' || kind === 'doc')
  const folders = $derived(hasFolder ? docFoldersFor(project) : [])
  const withLanguage = $derived(kind !== 'language' && kind !== 'ruleSet')
  const globalAllowed = $derived(kind === 'doc' || kind === 'paradigm')
  const glosses = $derived(glossInputLanguages(project.settings, i18n.locale, i18n.custom?.base))
  let localized = $state<Record<string, string>>({})
  const hasText = $derived(['lexeme', 'morpheme', 'sentence', 'phrase'].includes(kind))
  const initialId = untrack(() =>
    [
      languageId,
      projectState.currentLanguageId,
      project.settings.defaultLanguageId,
      project.languages[0]?.id
    ].find((id) => project.languages.some((lang) => lang.id === id))
  )
  let entry = $state<EmbedDraft>(
    untrack(() => ({
      kind,
      text: query.trim(),
      word: word.trim(),
      languageId: kind === 'language' ? null : (initialId ?? null),
      folderId: folders.some((folder) => folder.id === folderId) ? folderId : '',
      posId: '',
      morphType: 'root',
      scriptType: 'alphabet',
      direction: 'ltr',
      format: ui.prefs.defaultDocFormat ?? 'markdown'
    }))
  )
  const language = $derived(project.languages.find((l) => l.id === entry.languageId))
  const valid = $derived(
    !!entry.text.trim() &&
      !projectState.readOnly &&
      owner === project &&
      (!withLanguage || !!language || globalAllowed)
  )
  const duplicate = $derived(
    lexiconOnly &&
      !!entry.text.trim() &&
      project.lexemes.some(
        (x) =>
          x.languageId === entry.languageId &&
          x.lemma.trim().normalize('NFC') === entry.text.trim().normalize('NFC')
      )
  )
  let field: HTMLInputElement
  let error = $state('')
  onMount(() => {
    field.focus({ preventScroll: true })
    field.select()
  })
  function submit(): void {
    if (!valid) return
    const draft = { ...entry, localized: { ...localized } }
    let applied = false
    error = ''
    oncreate(() => {
      if (applied || !valid || projectState.project !== owner || projectState.readOnly) return ''
      const result = createEmbeddedRecord(owner, draft)
      if ('error' in result) {
        error = t(
          result.error === 'duplicate'
            ? 'docCreate.exists'
            : result.error === 'noEffect'
              ? 'docs.embedNoEffect'
              : 'docCreate.stale'
        )
        return ''
      }
      applied = true
      return result.token
    })
    if (applied) onclose()
    else if (!error) error = t('docCreate.stale')
  }
  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      oncancel()
    }
  }
</script>

<svelte:window onkeydown={key} />
<form
  data-doc-create-form={kind}
  onsubmit={(e) => {
    e.preventDefault()
    submit()
  }}
  oninput={() => (error = '')}
>
  <div class="row bar">
    <strong class="grow">{t('docCreate.add', { kind: label })}</strong>
    <button type="button" class="btn ghost sm icon" aria-label={t('common.close')} onclick={onclose}
      ><X size={15} /></button
    >
  </div>
  <div class="fields">
    <label class="field" class:wide={kind === 'sentence' || kind === 'phrase'}>
      <span>{t(names[kind] ?? 'common.name')}</span>
      <input
        bind:this={field}
        type="text"
        class="input"
        class:data={hasText || kind === 'phoneme'}
        data-doc-create-text
        bind:value={entry.text}
        required
      />
    </label>
    {#if withLanguage}
      <label class="field"
        ><span>{t('docs.language')}</span>
        <select class="select" bind:value={entry.languageId} data-doc-create-language>
          {#if globalAllowed}<option value={null}>{t('docs.projectWide')}</option>{/if}
          {#each project.languages as lang (lang.id)}<option value={lang.id}>{lang.name}</option
            >{/each}
        </select>
      </label>
    {/if}
    {#if kind === 'lexeme'}
      <label class="field">
        <span>{t('lexicon.pos')}</span>
        <select class="select" data-doc-create-pos bind:value={entry.posId}>
          <option value="">{t('common.none')}</option>
          {#each project.posList as pos (pos.id)}<option value={pos.id}
              >{pickText(pos.name, project.settings.glossLanguages) || pos.abbr}</option
            >{/each}
        </select>
      </label>
      {#if language && primaryOrthography(language)}
        <label class="field"
          ><span>{t('docCreate.ipa')}</span><input
            class="input data"
            bind:value={entry.ipa}
            data-doc-create-ipa
          /></label
        >
      {/if}
    {:else if kind === 'morpheme'}
      <label class="field"
        ><span>{t('morphemes.type')}</span>
        <select class="select" bind:value={entry.morphType} data-doc-create-type>
          {#each MORPHEME_TYPES as type (type)}<option value={type}
              >{t(`morphemes.types.${type}`)}</option
            >{/each}
        </select>
      </label>
      <label class="field"
        ><span>{t('morphemes.gloss')}</span><input
          class="input"
          bind:value={entry.gloss}
          data-doc-create-gloss
        /></label
      >
      {#if entry.morphType === 'circumfix' || entry.morphType === 'infix' || entry.morphType === 'pattern'}
        <label class="field wide"
          ><span>{t('morphemes.form2')}</span><input
            class="input data"
            bind:value={entry.form2}
          /></label
        >
      {/if}
    {:else if kind === 'language'}
      <label class="field"
        ><span>{t('common.abbr')}</span><input class="input" bind:value={entry.abbr} /></label
      >
    {:else if kind === 'phoneme'}
      <label class="field wide"
        ><span>{t('phonology.customName')}</span><input
          class="input"
          bind:value={entry.customName}
        /></label
      >
    {:else if kind === 'script' || kind === 'orthography'}
      {#if kind === 'script'}<label class="field"
          ><span>{t('script.type')}</span>
          <select class="select" bind:value={entry.scriptType}>
            {#each types as type (type)}<option value={type}>{t(`script.types.${type}`)}</option
              >{/each}
          </select>
        </label>{/if}
      <label class="field"
        ><span>{t('phonology.direction')}</span>
        <select class="select" bind:value={entry.direction}>
          {#each ['ltr', 'rtl', 'ttb'] as dir (dir)}<option value={dir}
              >{t(`phonology.dir.${dir}`)}</option
            >{/each}
        </select>
      </label>
    {:else if kind === 'doc'}
      <label class="field"
        ><span>{t('docs.format')}</span>
        <select class="select" bind:value={entry.format}
          ><option value="markdown">Markdown</option><option value="html">HTML</option><option
            value="latex">LaTeX</option
          ></select
        >
      </label>
    {:else if kind === 'ruleSet'}
      <label class="field"
        ><span>{t('docs.embedCompare')}</span><input
          class="input data"
          bind:value={entry.word}
          maxlength="256"
          placeholder={t('docs.embedWord')}
        /></label
      >
      <label class="field wide"
        ><span>{t('docCreate.rules')}</span><textarea
          class="textarea mono"
          data-doc-create-rules
          rows="3"
          bind:value={entry.rules}
        ></textarea></label
      >
    {/if}
    {#if hasFolder}
      <label class="field"
        ><span>{t('docFolders.title')}</span>
        <select class="select" data-doc-create-folder bind:value={entry.folderId}
          >{#each folders as f (f.id)}<option value={f.id}>{f.path}</option>{/each}</select
        >
      </label>
    {/if}
    {#if hasText}
      {#each glosses as code (code)}
        <label class="field wide"
          ><span
            >{kind === 'lexeme'
              ? t('newLexeme.definition', { lang: code })
              : t(kind === 'morpheme' ? 'morphemes.meaning' : 'corpus.translation') +
                ' · ' +
                code}</span
          >
          <input
            class="input"
            bind:value={localized[code]}
            data-doc-create-localized={code}
          /></label
        >
      {/each}
    {/if}
    {#if kind === 'sentence'}
      <label class="field wide"
        ><span>{t('corpus.source')}</span><input class="input" bind:value={entry.source} /></label
      >
    {:else if kind === 'phrase'}
      <label class="field wide"
        ><span>{t('phrasebook.category')}</span><input
          class="input"
          bind:value={entry.category}
        /></label
      >
    {/if}
    {#if duplicate}<p class="small muted wide">
        {t('newLexeme.exists', { lemma: entry.text.trim() })}
      </p>{/if}
    {#if error}<div class="small wide" role="alert">{error}</div>{/if}
  </div>
  <div class="row actions">
    <button type="button" data-doc-create-cancel class="btn" onclick={oncancel}
      >{t('common.cancel')}</button
    >
    <button type="submit" data-doc-create-submit class="btn primary" disabled={!valid}
      ><Check size={15} />{t(lexiconOnly ? 'hoverCreate.submit' : 'docCreate.submit')}</button
    >
  </div>
</form>

<style>
  form {
    display: flex;
    flex-direction: column;
    min-block-size: 0;
  }
  .bar,
  .actions {
    padding: 12px 16px;
    flex-wrap: wrap;
  }
  .bar {
    border-block-end: 1px solid var(--border);
  }
  .actions {
    border-block-start: 1px solid var(--border);
    justify-content: flex-end;
  }
  .fields {
    padding: 16px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    overflow: auto;
    min-block-size: 0;
  }
  .field {
    margin: 0;
    min-inline-size: 0;
  }
  .field > span {
    color: var(--text-2);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .field input,
  .field select {
    min-inline-size: 0;
  }
  .wide {
    grid-column: 1 / -1;
  }
  [role='alert'] {
    color: var(--danger);
  }
  @media (max-width: 540px) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
