<script lang="ts">
  import type { Language, Lexeme, Project } from '$lib/core/model'
  import type { WordToneAssignment } from '$lib/core/toneModel'
  import { newId } from '$lib/core/factory'
  import { resolveToneFlow, toneTier } from '$lib/core/toneFlow'
  import { pitchUnits } from '$lib/core/pitchAccent'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  import ReferencePicker from './ReferencePicker.svelte'
  import { Plus, X } from '@lucide/svelte'
  let {
    project,
    language,
    word,
    ipa,
    onchange,
    disabled = false
  }: {
    project: Project
    language: Language
    word: Lexeme
    ipa: string
    onchange: () => void
    disabled?: boolean
  } = $props()
  const system = $derived(language.prosody.toneSystem),
    units = $derived(system ? pitchUnits(language, ipa, system.unit, project).slice(0, 512) : [])
  const result = $derived(system?.enabled ? resolveToneFlow(project, language, ipa, word) : null)
  function set(patch: Partial<WordToneAssignment>): void {
    word.wordTone = { ...word.wordTone, ...patch }
    onchange()
  }
  function unit(index: number, id: string): void {
    const next = { ...word.wordTone?.units }
    if (id === '@inherit') delete next[index]
    else next[index] = id === '@none' ? null : id
    set({ units: next })
  }
</script>

{#if system?.enabled && ['pitch', 'tone'].includes(language.prosody.type)}<section
    class="word-tone"
    data-word-tone
  >
    <div class="row small">
      <strong>{t('toneFlow.wordTone')}</strong><HelpDot tip={t('toneFlow.wordHint')} />
    </div>
    <label class="row check small"
      ><input
        type="checkbox"
        checked={!word.wordTone?.disabled}
        {disabled}
        onchange={(e) => set({ disabled: !e.currentTarget.checked })}
      />{t('toneFlow.wordEnabled')}</label
    >
    {#if !word.wordTone?.disabled}<label class="field"
        ><span>{t('toneFlow.wordPattern')}</span><select
          class="select"
          data-word-tone-pattern
          value={word.wordTone?.patternId === undefined
            ? '@inherit'
            : (word.wordTone.patternId ?? '@none')}
          {disabled}
          onchange={(e) =>
            set({
              patternId:
                e.currentTarget.value === '@inherit'
                  ? undefined
                  : e.currentTarget.value === '@none'
                    ? null
                    : e.currentTarget.value
            })}
          ><option value="@inherit">{t('pitchAccent.inherit')}</option><option value="@none"
            >{t('toneFlow.noPattern')}</option
          >{#each system.patterns as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select
        ></label
      >
      <label class="field"
        ><span>{t('toneFlow.nucleus')}</span><select
          class="select"
          value={word.wordTone?.nucleus === undefined
            ? '@auto'
            : word.wordTone.nucleus === null
              ? '@none'
              : String(word.wordTone.nucleus)}
          {disabled}
          onchange={(e) =>
            set({
              nucleus:
                e.currentTarget.value === '@auto'
                  ? undefined
                  : e.currentTarget.value === '@none'
                    ? null
                    : Number(e.currentTarget.value)
            })}
          ><option value="@auto">{t('toneFlow.autoNucleus')}</option><option value="@none"
            >{t('toneFlow.noNucleus')}</option
          >{#each units as u, i (i)}<option value={i + 1}>{i + 1} · {u}</option>{/each}</select
        ></label
      >
      <details>
        <summary>{t('toneFlow.unitAssignments')}</summary>
        <div class="unit-assignments">
          {#each units as u, i (i)}<label class="row small"
              ><span class="data">{i + 1} · {u}</span><select
                class="select grow"
                data-word-tone-unit={i + 1}
                value={word.wordTone?.units && Object.hasOwn(word.wordTone.units, String(i + 1))
                  ? (word.wordTone.units[i + 1] ?? '@none')
                  : '@inherit'}
                {disabled}
                onchange={(e) => unit(i + 1, e.currentTarget.value)}
                ><option value="@inherit">{t('toneFlow.keepAssignment')}</option><option
                  value="@none">{t('toneFlow.untoned')}</option
                >{#each system.phonemes as p (p.id)}<option value={p.id}>{p.name}</option
                  >{/each}</select
              ></label
            >{/each}
        </div>
      </details>
      <details>
        <summary>{t('toneFlow.morphemeAssignments')}</summary
        >{#each word.wordTone?.morphemes ?? [] as binding (binding.id)}<div class="binding card">
            <ReferencePicker
              placeholder={t('toneFlow.morphemeAssignments')}
              {project}
              languageId={language.id}
              kind="morpheme"
              localOnly
              allowCreate={false}
              glossLangs={project.settings.glossLanguages}
              selected={project.morphemes.find((m) => m.id === binding.morphemeId)?.form ?? ''}
              onpick={(id) => {
                binding.morphemeId = id
                onchange()
              }}
            />
            <div class="row small">
              <label
                >{t('toneFlow.start')}<input
                  class="input num"
                  type="number"
                  min="1"
                  bind:value={binding.start}
                  {disabled}
                  oninput={onchange}
                /></label
              ><label
                >{t('toneFlow.count')}<input
                  class="input num"
                  type="number"
                  min="1"
                  bind:value={binding.count}
                  {disabled}
                  oninput={onchange}
                /></label
              ><button
                class="btn ghost icon sm"
                {disabled}
                aria-label={t('common.delete')}
                onclick={() =>
                  set({ morphemes: word.wordTone!.morphemes!.filter((b) => b.id !== binding.id) })}
                ><X size={12} /></button
              >
            </div>
          </div>{/each}<button
          class="btn sm"
          data-add-tone-morpheme
          {disabled}
          onclick={() =>
            set({
              morphemes: [
                ...(word.wordTone?.morphemes ?? []),
                { id: newId(), morphemeId: '', start: 1, count: 1 }
              ]
            })}><Plus size={12} />{t('common.add')}</button
        >
      </details>
      {#if result}<details data-word-tone-trace>
          <summary>{t('toneFlow.trace')}</summary>
          <div class="small">
            <p>{t('toneFlow.underlying')}: <code>{toneTier(result.underlying)}</code></p>
            {#each result.trace as stage, i (i)}<p>
                {i + 1}. {t(`toneFlow.phases.${stage.phase}`)}
                {stage.name ?? ''}<br /><code
                  >{toneTier(stage.before)} → {toneTier(stage.after)}</code
                >
              </p>{/each}{#each result.diagnostics as d, i (i)}<p class="warn">
                {t(`toneFlow.diagnostics.${d.code}`)}
                {d.name ?? d.id ?? ''}
              </p>{/each}
          </div>
        </details>{/if}
    {/if}
  </section>{/if}

<style>
  .word-tone {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .unit-assignments {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-top: 6px;
  }
  .unit-assignments label > span {
    min-inline-size: 70px;
  }
  .binding {
    padding: 8px;
    margin: 5px 0;
  }
  .warn {
    color: var(--warn);
  }
  summary {
    cursor: pointer;
    font-size: 12px;
  }
</style>
