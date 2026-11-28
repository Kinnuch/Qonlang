<script lang="ts">
  import type { Language, PitchAccent } from '$lib/core/model'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  let {
    language,
    value,
    onchange,
    disabled = false
  }: {
    language: Language
    value: PitchAccent | undefined
    onchange: (v: PitchAccent | undefined) => void
    disabled?: boolean
  } = $props()
  const rows = $derived(language.prosody.pitchPatterns ?? []),
    selected = $derived(rows.find((r) => r.id === value?.patternId))
</script>

{#if language.prosody.type === 'pitch' && (rows.length || value)}<div
    class="field"
    data-lexeme-pitch
  >
    <span class="row small"
      >{t('pitchAccent.wordPattern')}<HelpDot tip={t('pitchAccent.wordHint')} /></span
    >
    <select
      class="select"
      data-lexeme-pitch-choice
      value={value === undefined ? '@inherit' : value.patternId || '@none'}
      {disabled}
      onchange={(e) => {
        const id = e.currentTarget.value
        onchange(id === '@inherit' ? undefined : { patternId: id === '@none' ? '' : id })
      }}
      ><option value="@inherit">{t('pitchAccent.inherit')}</option><option value="@none"
        >{t('pitchAccent.none')}</option
      >{#each rows as row (row.id)}<option value={row.id}>{row.name}</option
        >{/each}{#if value?.patternId && !selected}<option value={value.patternId}
          >{t('pitchAccent.missing')}</option
        >{/if}</select
    >
    {#if selected?.kind === 'medial'}<label class="row small"
        >{t('pitchAccent.fallAt')}<input
          type="number"
          min="1"
          class="input num"
          value={value?.fallAt ?? selected.fallAt ?? 2}
          {disabled}
          oninput={(e) =>
            onchange({
              patternId: selected!.id,
              fallAt: Math.max(1, Math.trunc(Number(e.currentTarget.value) || 1))
            })}
        /></label
      >{/if}
  </div>{/if}

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
</style>
