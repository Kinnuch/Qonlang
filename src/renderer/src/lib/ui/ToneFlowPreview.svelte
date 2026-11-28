<script lang="ts">
  import type { Language, Project } from '$lib/core/model'
  import { resolveToneFlow, toneTier } from '$lib/core/toneFlow'
  import { lexemePitchIpa } from '$lib/core/pitchAccent'
  import { t } from '$lib/i18n/index.svelte'
  import ReferencePicker from './ReferencePicker.svelte'
  import PitchContour from './PitchContour.svelte'
  let { language, project }: { language: Language; project: Project } = $props()
  let ipa = $state(''),
    wordId = $state(''),
    before = $state(''),
    after = $state(''),
    step = $state<number | null>(null)
  const word = $derived(
      project.lexemes.find((l) => l.id === wordId && l.languageId === language.id)
    ),
    system = $derived(language.prosody.toneSystem)
  const result = $derived(
    resolveToneFlow(project, language, ipa, word, {
      before: before || undefined,
      after: after || undefined
    })
  )
  const displayed = $derived(
    result && step !== null && result.trace[step]
      ? { ...result, surface: result.trace[step].after }
      : result
  )
</script>

<section class="preview" data-tone-preview>
  <h3>{t('toneFlow.preview')}</h3>
  <label class="field"
    ><span>{t('toneFlow.previewWord')}</span><ReferencePicker
      {project}
      languageId={language.id}
      kind="lexeme"
      localOnly
      allowCreate={false}
      allowClear
      selected={word?.lemma ?? ''}
      placeholder={t('toneFlow.chooseWord')}
      glossLangs={project.settings.glossLanguages}
      onpick={(id) => {
        wordId = id
        const chosen = project.lexemes.find((l) => l.id === id)
        if (chosen) ipa = lexemePitchIpa(language, chosen, project)
        step = null
      }}
    /></label
  >
  <label class="field"
    ><span>{t('toneFlow.previewIpa')}</span><input
      class="input data"
      data-tone-preview-ipa
      bind:value={ipa}
      oninput={() => (step = null)}
    /></label
  >
  <div class="grid2">
    {#each ['before', 'after'] as side (side)}<label class="field"
        ><span>{t(side === 'before' ? 'toneFlow.contextBefore' : 'toneFlow.contextAfter')}</span
        ><select
          class="select"
          value={side === 'before' ? before : after}
          onchange={(e) => {
            if (side === 'before') before = e.currentTarget.value
            else after = e.currentTarget.value
            step = null
          }}
          ><option value="">{t('toneFlow.matches.boundary')}</option
          >{#each system?.phonemes ?? [] as p (p.id)}<option value={p.id}>{p.name}</option
            >{/each}</select
        ></label
      >{/each}
  </div>
  <PitchContour {language} {ipa} {project} realization={displayed} />
  {#if result}<div class="small">
      <span
        >{t('toneFlow.underlying')}:
        <code data-tone-underlying>{toneTier(result.underlying)}</code></span
      ><span>
        → {t('toneFlow.surface')}: <code data-tone-surface>{toneTier(result.surface)}</code></span
      >
    </div>
    <div class="row wrap">
      <button class="btn sm" class:primary={step === null} onclick={() => (step = null)}
        >{t('toneFlow.showFinal')}</button
      >{#each result.trace as stage, i (i)}<button
          class="btn sm"
          data-tone-preview-step={i}
          class:primary={step === i}
          onclick={() => (step = i)}
          >{i + 1}. {t(`toneFlow.phases.${stage.phase}`)} {stage.name ?? ''}</button
        >{/each}
    </div>
    <div class="trace">
      {#each result.trace as stage, i (i)}<div class:chosen={step === i}>
          <strong>{i + 1}. {t(`toneFlow.phases.${stage.phase}`)} {stage.name ?? ''}</strong><code
            >{toneTier(stage.before)} → {toneTier(stage.after)}</code
          >
        </div>{/each}
    </div>
    {#each result.diagnostics as d, i (i)}<p class="small warn" data-tone-diagnostic={d.code}>
        {t(`toneFlow.diagnostics.${d.code}`)}
        {d.name ?? d.id ?? ''}
      </p>{/each}{/if}
</section>

<style>
  .preview {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .trace {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .trace > div {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 11px;
    padding: 5px;
  }
  .chosen {
    background: var(--accent-soft);
  }
  .warn {
    color: var(--warn);
  }
  h3 {
    margin: 0;
  }
</style>
