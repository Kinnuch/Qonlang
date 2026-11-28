<script lang="ts">
  import type { Language, Project } from '$lib/core/model'
  import type { ToneCondition } from '$lib/core/toneModel'
  import { createToneSystem, parseToneLevels, toneTier } from '$lib/core/toneFlow'
  import { newId } from '$lib/core/factory'
  import { t } from '$lib/i18n/index.svelte'
  import { Plus, X, ChevronUp, ChevronDown } from '@lucide/svelte'
  import HelpDot from './HelpDot.svelte'
  import ToneSequenceEditor from './ToneSequenceEditor.svelte'
  import ToneConditionEditor from './ToneConditionEditor.svelte'
  import ToneArrowEditor from './ToneArrowEditor.svelte'
  import ToneConstraintsEditor from './ToneConstraintsEditor.svelte'
  import ToneFlowPreview from './ToneFlowPreview.svelte'
  let {
    language,
    project,
    onchange,
    disabled = false
  }: { language: Language; project: Project; onchange: () => void; disabled?: boolean } = $props()
  const system = $derived(language.prosody.toneSystem),
    matches = ['@boundary', '@none', '@toned', '@H', '@L']
  function move(kind: 'phonemes' | 'patterns' | 'rules', at: number, to: number): void {
    if (!system || to < 0 || to >= system[kind].length) return
    const rows = [...system[kind]]
    ;[rows[at], rows[to]] = [rows[to], rows[at]]
    if (kind === 'phonemes') system.phonemes = rows as typeof system.phonemes
    else if (kind === 'patterns') system.patterns = rows as typeof system.patterns
    else system.rules = rows as typeof system.rules
    onchange()
  }
</script>

<section class="tone-flow" data-tone-flow-editor>
  <div class="row">
    <h3>{t('toneFlow.title')}</h3>
    <HelpDot tip={t('toneFlow.hint') + '\n' + t('toneFlow.orderHint')} />
  </div>
  <label class="row check"
    ><input
      type="checkbox"
      data-tone-flow-enable
      checked={!!system?.enabled}
      {disabled}
      onchange={(e) => {
        if (!system) language.prosody.toneSystem = createToneSystem(language)
        else system.enabled = e.currentTarget.checked
        onchange()
      }}
    />{t('toneFlow.enabled')}</label
  >
  {#if system?.enabled}
    <div class="grid2">
      <label class="field"
        ><span>{t('pitchAccent.unit')}</span><select
          class="select"
          data-tone-flow-unit
          bind:value={system.unit}
          {disabled}
          {onchange}
          ><option value="syllable">{t('pitchAccent.syllable')}</option><option value="mora"
            >{t('pitchAccent.mora')}</option
          ></select
        ></label
      >
    </div>
    <details open>
      <summary>{t('toneFlow.phonemes')}</summary>{#each system.phonemes as p (p.id)}<div
          class="card item"
          data-tone-phoneme={p.id}
        >
          <div class="row">
            <input
              class="input grow"
              aria-label={t('common.name')}
              placeholder={t('common.name')}
              bind:value={p.name}
              {disabled}
              oninput={onchange}
            /><button
              class="btn ghost icon sm"
              {disabled}
              aria-label={t('common.delete')}
              onclick={() => {
                system.phonemes = system.phonemes.filter((x) => x.id !== p.id)
                onchange()
              }}><X size={13} /></button
            >
          </div>
          <label class="field"
            ><span class="row"
              >{t('toneFlow.contour')}<HelpDot tip={t('toneFlow.contourHint')} /></span
            ><input
              class="input mono"
              data-tone-phoneme-contour
              value={toneTier([p.levels])}
              {disabled}
              oninput={(e) => {
                p.levels = parseToneLevels(e.currentTarget.value)
                onchange()
              }}
            /></label
          >
          <details>
            <summary>{t('toneFlow.variants')} ({p.variants?.length ?? 0})</summary
            >{#each p.variants ?? [] as v, j (v.id)}<div class="variant">
                <div class="row">
                  <input
                    class="input grow"
                    aria-label={t('common.name')}
                    bind:value={v.name}
                    {disabled}
                    oninput={onchange}
                  /><button
                    class="btn ghost icon sm"
                    {disabled}
                    aria-label={t('common.delete')}
                    onclick={() => {
                      p.variants = p.variants!.filter((x) => x.id !== v.id)
                      onchange()
                    }}><X size={12} /></button
                  >
                </div>
                <ToneConditionEditor
                  value={v.when}
                  phonemes={system.phonemes}
                  {disabled}
                  onchange={(when) => {
                    v.when = when
                    onchange()
                  }}
                /><input
                  class="input mono"
                  aria-label={t('toneFlow.contour')}
                  value={toneTier([v.levels])}
                  {disabled}
                  oninput={(e) => {
                    v.levels = parseToneLevels(e.currentTarget.value)
                    onchange()
                  }}
                />
                <div class="row">
                  <button
                    class="btn ghost icon sm"
                    disabled={disabled || j === 0}
                    aria-label="↑"
                    onclick={() => {
                      const rows = [...p.variants!]
                      ;[rows[j - 1], rows[j]] = [rows[j], rows[j - 1]]
                      p.variants = rows
                      onchange()
                    }}><ChevronUp size={12} /></button
                  ><button
                    class="btn ghost icon sm"
                    disabled={disabled || j === p.variants!.length - 1}
                    aria-label="↓"
                    onclick={() => {
                      const rows = [...p.variants!]
                      ;[rows[j + 1], rows[j]] = [rows[j], rows[j + 1]]
                      p.variants = rows
                      onchange()
                    }}><ChevronDown size={12} /></button
                  >
                </div>
              </div>{/each}<button
              class="btn sm"
              data-add-tone-variant
              {disabled}
              onclick={() => {
                p.variants = [
                  ...(p.variants ?? []),
                  { id: newId(), name: '', when: {}, levels: [5] }
                ]
                onchange()
              }}><Plus size={12} />{t('toneFlow.addVariant')}</button
            >
          </details>
        </div>{/each}<button
        class="btn sm"
        data-add-tone-phoneme
        {disabled}
        onclick={() => {
          system.phonemes = [...system.phonemes, { id: newId(), name: '', levels: [5] }]
          onchange()
        }}><Plus size={12} />{t('toneFlow.addPhoneme')}</button
      >
    </details>
    <details open>
      <summary>{t('toneFlow.patterns')}</summary><label class="field"
        ><span>{t('toneFlow.defaultPattern')}</span><select
          class="select"
          data-tone-default-pattern
          value={system.defaultPatternId ?? '@none'}
          {disabled}
          onchange={(e) => {
            system.defaultPatternId =
              e.currentTarget.value === '@none' ? null : e.currentTarget.value
            onchange()
          }}
          ><option value="@none">{t('toneFlow.noPattern')}</option
          >{#each system.patterns as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select
        ></label
      ><label class="row check small"
        ><input
          type="checkbox"
          checked={!!system.readWrittenTones}
          {disabled}
          onchange={(e) => {
            system.readWrittenTones = e.currentTarget.checked
            onchange()
          }}
        />{t('toneConstraints.readWritten')}</label
      >
      {#each system.patterns as p, i (p.id)}<div
          class="card item"
          data-word-tone-pattern-editor={p.id}
        >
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
              aria-label="↑"
              onclick={() => move('patterns', i, i - 1)}><ChevronUp size={12} /></button
            ><button
              class="btn ghost icon sm"
              {disabled}
              aria-label="↓"
              onclick={() => move('patterns', i, i + 1)}><ChevronDown size={12} /></button
            ><button
              class="btn ghost icon sm"
              {disabled}
              aria-label={t('common.delete')}
              onclick={() => {
                system.patterns = system.patterns.filter((x) => x.id !== p.id)
                onchange()
              }}><X size={12} /></button
            >
          </div>
          <ToneSequenceEditor
            value={p.tones}
            phonemes={system.phonemes}
            {disabled}
            onchange={(tones) => {
              p.tones = tones
              onchange()
            }}
          /><label class="row small"
            >{t('toneFlow.repeat')}<select
              class="select"
              bind:value={p.repeat}
              {disabled}
              {onchange}
              >{#each ['none', 'last', 'cycle'] as r (r)}<option value={r}
                  >{t(`toneFlow.repeats.${r}`)}</option
                >{/each}</select
            ></label
          ><label class="row small"
            >{t('toneFlow.nucleus')}<input
              type="number"
              min="0"
              class="input num"
              value={p.nucleus === null ? 0 : (p.nucleus ?? '')}
              {disabled}
              placeholder={t('toneFlow.auto')}
              onchange={(e) => {
                p.nucleus =
                  e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) || null
                onchange()
              }}
            /></label
          ><ToneArrowEditor
            value={p.arrow}
            {disabled}
            onchange={(arrow) => {
              p.arrow = arrow
              onchange()
            }}
          />
        </div>{/each}<button
        class="btn sm"
        data-add-word-tone-pattern
        {disabled}
        onclick={() => {
          system.patterns = [
            ...system.patterns,
            { id: newId(), name: '', tones: [], repeat: 'none' }
          ]
          onchange()
        }}><Plus size={12} />{t('toneFlow.addPattern')}</button
      >
    </details>
    <label class="field"
      ><span>{t('toneFlow.defaultFill')}</span><select
        class="select"
        data-tone-default-fill
        value={system.defaultToneId ??
          (system.defaultLevel !== null && system.defaultLevel !== undefined ? '@levels' : '@none')}
        {disabled}
        onchange={(e) => {
          system.defaultToneId = e.currentTarget.value.startsWith('@')
            ? null
            : e.currentTarget.value
          system.defaultLevel = e.currentTarget.value === '@levels' ? 3 : null
          onchange()
        }}
        ><option value="@none">{t('toneFlow.noTone')}</option><option value="@levels"
          >{t('toneFlow.levels')}</option
        >{#each system.phonemes as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select
      ></label
    >{#if !system.defaultToneId && system.defaultLevel !== null && system.defaultLevel !== undefined}<input
        class="input num"
        type="number"
        min="1"
        max="5"
        bind:value={system.defaultLevel}
        {disabled}
        {onchange}
      />{/if}
    <details open>
      <summary>{t('toneFlow.rules')}</summary>{#each system.rules as rule, i (rule.id)}<div
          class="card item"
          data-tone-rule={rule.id}
        >
          <div class="row">
            <input
              class="input grow"
              aria-label={t('common.name')}
              bind:value={rule.name}
              {disabled}
              oninput={onchange}
            /><label class="row check small"
              ><input type="checkbox" bind:checked={rule.enabled} {disabled} {onchange} />{t(
                'toneFlow.active'
              )}</label
            ><button
              class="btn ghost icon sm"
              {disabled}
              aria-label="↑"
              onclick={() => move('rules', i, i - 1)}><ChevronUp size={12} /></button
            ><button
              class="btn ghost icon sm"
              {disabled}
              aria-label="↓"
              onclick={() => move('rules', i, i + 1)}><ChevronDown size={12} /></button
            ><button
              class="btn ghost icon sm"
              {disabled}
              aria-label={t('common.delete')}
              onclick={() => {
                system.rules = system.rules.filter((r) => r.id !== rule.id)
                onchange()
              }}><X size={12} /></button
            >
          </div>
          <label class="field"
            ><span>{t('toneFlow.target')}</span><select
              class="select"
              value={rule.target ?? ''}
              {disabled}
              onchange={(e) => {
                rule.target = e.currentTarget.value || undefined
                onchange()
              }}
              ><option value="">{t('toneFlow.any')}</option
              >{#each matches.filter((m) => m !== '@boundary') as m (m)}<option value={m}
                  >{t(`toneFlow.matches.${m.slice(1)}`)}</option
                >{/each}{#each system.phonemes as p (p.id)}<option value={p.id}>{p.name}</option
                >{/each}</select
            ></label
          ><ToneConditionEditor
            value={rule.when}
            phonemes={system.phonemes}
            {disabled}
            onchange={(when: ToneCondition) => {
              rule.when = when
              onchange()
            }}
          />
          <label class="field"
            ><span>{t('toneFlow.output')}</span><select
              class="select"
              value={rule.outputToneId === undefined ? '@levels' : (rule.outputToneId ?? '@none')}
              {disabled}
              onchange={(e) => {
                rule.outputToneId =
                  e.currentTarget.value === '@levels'
                    ? undefined
                    : e.currentTarget.value === '@none'
                      ? null
                      : e.currentTarget.value
                onchange()
              }}
              ><option value="@levels">{t('toneFlow.levels')}</option><option value="@none"
                >{t('toneFlow.untoned')}</option
              >{#each system.phonemes as p (p.id)}<option value={p.id}>{p.name}</option
                >{/each}</select
            ></label
          >{#if rule.outputToneId === undefined}<input
              class="input mono"
              aria-label={t('toneFlow.contour')}
              value={toneTier([rule.levels ?? [null]])}
              {disabled}
              oninput={(e) => {
                rule.levels = parseToneLevels(e.currentTarget.value)
                onchange()
              }}
            />{/if}<label class="row check small"
            ><input
              type="checkbox"
              checked={rule.simultaneous !== false}
              {disabled}
              onchange={(e) => {
                rule.simultaneous = e.currentTarget.checked
                onchange()
              }}
            />{t('toneFlow.simultaneous')}</label
          >
        </div>{/each}<button
        class="btn sm"
        data-add-tone-rule
        {disabled}
        onclick={() => {
          system.rules = [
            ...system.rules,
            { id: newId(), name: '', enabled: false, when: {}, levels: [null], simultaneous: true }
          ]
          onchange()
        }}><Plus size={12} />{t('toneFlow.addRule')}</button
      >
    </details>
    <ToneConstraintsEditor
      value={system.constraints}
      {disabled}
      onchange={(rows) => {
        system.constraints = rows
        onchange()
      }}
    />
    <ToneArrowEditor
      value={system.arrow}
      {disabled}
      onchange={(arrow) => {
        system.arrow = arrow
        onchange()
      }}
    />
    <ToneFlowPreview {language} {project} />
  {/if}
</section>

<style>
  .tone-flow {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .item {
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-block: 8px;
  }
  .variant {
    border-inline-start: 2px solid var(--border);
    padding-inline-start: 8px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-block: 6px;
  }
  summary {
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
  }
  h3 {
    margin: 0;
  }
</style>
