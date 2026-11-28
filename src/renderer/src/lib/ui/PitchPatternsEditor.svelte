<script lang="ts">
  import type { Language, PitchPattern } from '$lib/core/model'
  import { newId } from '$lib/core/factory'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  import ToneArrowEditor from './ToneArrowEditor.svelte'
  import { parseToneLevels, toneTier } from '$lib/core/toneFlow'
  import { Plus, X } from '@lucide/svelte'
  let {
    language,
    onchange,
    disabled = false
  }: { language: Language; onchange: () => void; disabled?: boolean } = $props()
  const kinds: PitchPattern['kind'][] = ['flat', 'head', 'medial', 'final', 'custom']
  const rows = $derived(language.prosody.pitchPatterns ?? [])
  function add(kind: PitchPattern['kind']): void {
    const p: PitchPattern = {
      id: newId(),
      name: t(`pitchAccent.kinds.${kind}`),
      kind,
      unit: 'syllable',
      fallAt: 2,
      levels: ['L', 'H', 'L'],
      after: 'L'
    }
    const first = !language.prosody.pitchPatterns?.length
    language.prosody.pitchPatterns = [...(language.prosody.pitchPatterns ?? []), p]
    if (first && language.prosody.defaultPitchPatternId === undefined)
      language.prosody.defaultPitchPatternId = p.id
    onchange()
  }
</script>

<section class="patterns" data-pitch-patterns>
  <div class="row">
    <h3 class="grow">{t('pitchAccent.title')}</h3>
    <HelpDot tip={t('pitchAccent.hint')} />
  </div>
  <div class="row wrap">
    {#each kinds as kind (kind)}<button
        class="btn sm"
        data-add-pitch={kind}
        {disabled}
        onclick={() => add(kind)}><Plus size={13} />{t(`pitchAccent.kinds.${kind}`)}</button
      >{/each}
  </div>
  <label class="field"
    ><span>{t('pitchAccent.default')}</span><select
      class="select"
      data-default-pitch
      value={language.prosody.defaultPitchPatternId ?? ''}
      {disabled}
      onchange={(e) => {
        language.prosody.defaultPitchPatternId = e.currentTarget.value || null
        onchange()
      }}
      ><option value="">{t('pitchAccent.none')}</option>{#each rows as p (p.id)}<option value={p.id}
          >{p.name}</option
        >{/each}</select
    ></label
  >
  {#each rows as p (p.id)}<div class="card pattern" data-pitch-pattern-editor={p.id}>
      <div class="row">
        <input
          class="input grow"
          aria-label={t('common.name')}
          bind:value={p.name}
          {disabled}
          oninput={onchange}
        /><button
          class="btn ghost icon sm"
          {disabled}
          aria-label={t('common.delete')}
          onclick={() => {
            language.prosody.pitchPatterns = rows.filter((x) => x.id !== p.id)
            if (language.prosody.defaultPitchPatternId === p.id)
              language.prosody.defaultPitchPatternId = null
            onchange()
          }}><X size={13} /></button
        >
      </div>
      <div class="grid2">
        <label class="field"
          ><span>{t('pitchAccent.kind')}</span><select
            class="select"
            bind:value={p.kind}
            {disabled}
            {onchange}
            >{#each kinds as kind (kind)}<option value={kind}
                >{t(`pitchAccent.kinds.${kind}`)}</option
              >{/each}</select
          ></label
        ><label class="field"
          ><span>{t('pitchAccent.unit')}</span><select
            class="select"
            bind:value={p.unit}
            {disabled}
            {onchange}
            ><option value="syllable">{t('pitchAccent.syllable')}</option><option value="mora"
              >{t('pitchAccent.mora')}</option
            ></select
          ></label
        >
      </div>
      {#if p.kind === 'medial'}<label class="field"
          ><span>{t('pitchAccent.fallAt')}</span><input
            type="number"
            min="1"
            class="input num"
            bind:value={p.fallAt}
            {disabled}
            {onchange}
          /></label
        >{/if}
      {#if p.kind === 'custom'}<div class="row">
          <label class="field grow"
            ><span class="row"
              >{t('toneFlow.contour')}<HelpDot tip={t('toneFlow.contourHint')} /></span
            ><input
              class="input mono"
              placeholder="HL | H | L"
              value={p.contours?.map((c) => toneTier([c])).join(' | ') ??
                p.levels?.join(' | ') ??
                ''}
              {disabled}
              oninput={(e) => {
                p.contours = e.currentTarget.value.trim()
                  ? e.currentTarget.value.split(/[|/]/).map(parseToneLevels)
                  : []
                onchange()
              }}
            /></label
          ><label class="field"
            ><span>{t('pitchAccent.after')}</span><select
              class="select"
              value={p.after ?? 'L'}
              {disabled}
              onchange={(e) => {
                p.after = e.currentTarget.value as 'H' | 'L'
                onchange()
              }}><option value="H">H</option><option value="L">L</option></select
            ></label
          >
        </div>{/if}
      <ToneArrowEditor
        value={p.arrow}
        {disabled}
        onchange={(arrow) => {
          p.arrow = arrow
          onchange()
        }}
      />
    </div>{/each}
  <label class="row check small"
    ><input
      type="checkbox"
      checked={language.prosody.moraicCodas === undefined}
      {disabled}
      onchange={(e) => {
        language.prosody.moraicCodas = e.currentTarget.checked ? undefined : []
        onchange()
      }}
    />{t('pitchAccent.allCodas')}<HelpDot tip={t('pitchAccent.moraHint')} /></label
  >
  {#if language.prosody.moraicCodas !== undefined}<label class="field"
      ><span>{t('pitchAccent.moraCodas')}</span><input
        class="input data"
        value={language.prosody.moraicCodas.join(' ')}
        {disabled}
        onchange={(e) => {
          language.prosody.moraicCodas = e.currentTarget.value.split(/[\s,，]+/).filter(Boolean)
          onchange()
        }}
      /></label
    >{/if}
</section>

<style>
  .patterns {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .pattern {
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  h3 {
    margin: 0;
  }
</style>
