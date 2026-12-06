<script lang="ts">
  import { onMount } from 'svelte'
  import type { Id, LexemeRelation, Project } from '$lib/core/model'
  import { availableRelationKinds } from '$lib/core/lexemeRelations'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import { glossInputLanguages } from '$lib/core/glossInputs'
  import { relationLabel } from '$lib/ui/labels'
  import ReferencePicker from '$lib/ui/ReferencePicker.svelte'
  import { Plus, X } from '@lucide/svelte'

  let {
    project,
    languageId,
    surface,
    oncreate,
    onclose
  }: {
    project: Project
    languageId: Id
    surface: string
    oncreate: (
      form: string,
      definitions: Record<string, string>,
      relations: LexemeRelation[]
    ) => void
    onclose: () => void
  } = $props()
  let form = $state('')
  let definitions = $state<Record<string, string>>({})
  let relations = $state<{ key: number; kind: string; custom: string; lexemeId: Id }[]>([])
  let nextKey = 0
  let formField: HTMLInputElement
  const kinds = $derived(availableRelationKinds(project))
  const glossLangs = $derived(project.settings.glossLanguages)
  const complete = $derived(
    form.trim() !== '' &&
      relations.every(
        (r) =>
          (r.kind === '__custom__' ? r.custom.trim() : r.kind) &&
          project.lexemes.some((lexeme) => lexeme.id === r.lexemeId)
      )
  )
  onMount(() => {
    form = surface
    formField.focus()
    formField.select()
  })
  function submit(): void {
    if (!complete) return
    oncreate(
      form.trim(),
      definitions,
      relations.map((r) => ({
        lexemeId: r.lexemeId,
        kind: r.kind === '__custom__' ? r.custom.trim() : r.kind
      }))
    )
  }
  function onKey(event: KeyboardEvent): void {
    if (event.isComposing || event.defaultPrevented) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onclose()
    }
  }
</script>

<svelte:window onkeydown={onKey} />
<div class="backdrop" role="presentation" onclick={onclose}></div>
<div
  class="card modal"
  role="dialog"
  aria-modal="true"
  aria-labelledby="corpus-create-title"
  data-corpus-lexeme-dialog
>
  <strong id="corpus-create-title">{t('corpus.newLexeme')}</strong>
  <label class="field">
    <span>{t('lexicon.lemma')}</span>
    <input class="input data" bind:this={formField} bind:value={form} data-corpus-lexeme-form />
  </label>
  {#each glossInputLanguages(project.settings, i18n.locale, i18n.custom?.base) as lang (lang)}
    <label class="field">
      <span>{t('newLexeme.definition', { lang })}</span>
      <input class="input" bind:value={definitions[lang]} data-corpus-lexeme-definition={lang} />
    </label>
  {/each}
  <div class="row">
    <span class="grow">{t('lexicon.relations')}</span>
    <button
      class="btn ghost sm"
      onclick={() => relations.push({ key: nextKey++, kind: 'related', custom: '', lexemeId: '' })}
    >
      <Plus size={14} />{t('lexicon.addRelation')}
    </button>
  </div>
  {#each relations as row (row.key)}
    <div class="row relation">
      <select class="select" aria-label={t('lexicon.relationKind')} bind:value={row.kind}>
        {#each kinds as kind (kind)}<option value={kind}>{relationLabel(kind)}</option>{/each}
        <option value="__custom__">{t('lexicon.customKind')}</option>
      </select>
      {#if row.kind === '__custom__'}<input
          class="input"
          aria-label={t('lexicon.relationKind')}
          bind:value={row.custom}
        />{/if}
      <ReferencePicker
        {project}
        {languageId}
        kind="lexeme"
        {glossLangs}
        allowCreate={false}
        allowClear
        selected={project.lexemes.find((l) => l.id === row.lexemeId)?.lemma ?? ''}
        placeholder={t('lexicon.relationTarget')}
        onpick={(id) => (row.lexemeId = id)}
      />
      <button
        class="btn ghost sm icon"
        aria-label={t('common.delete')}
        onclick={() => (relations = relations.filter((r) => r.key !== row.key))}
        ><X size={14} /></button
      >
    </div>
  {/each}
  <div class="row foot">
    <button class="btn" onclick={onclose}>{t('common.cancel')}</button>
    <button class="btn primary" data-create-corpus-lexeme disabled={!complete} onclick={submit}
      >{t('common.ok')}</button
    >
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 250;
    background: rgb(0 0 0 / 25%);
  }
  .modal {
    position: fixed;
    z-index: 251;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(520px, 92vw);
    max-height: 88vh;
    overflow: auto;
    padding: 18px;
    display: grid;
    gap: 10px;
    box-shadow: var(--shadow-lg);
  }
  .field {
    display: grid;
    gap: 3px;
  }
  .relation {
    flex-wrap: wrap;
  }
  .relation .select,
  .relation .input {
    width: auto;
    max-width: 100%;
  }
  .foot {
    justify-content: flex-end;
  }
</style>
