<script lang="ts">
  import type { Language, SyllableClusterSplit } from '$lib/core/model'
  import { newId } from '$lib/core/factory'
  import { analyzeWord, consonantSet, nucleusSet, parseTemplate, segment } from '$lib/engine/phon'
  import { createNucleusMatcher } from '$lib/engine/phon/nuclei'
  import { clusterSplitLegal } from '$lib/engine/phon/clusterSplit'
  import { generationReplacements } from '$lib/core/wordGeneration'
  import { applyReplacements, revertReplacements } from '$lib/engine/sca'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  import { Plus, X } from '@lucide/svelte'
  let {
    language,
    samples = [],
    disabled = false,
    onchange
  }: { language: Language; samples?: string[]; disabled?: boolean; onchange: () => void } = $props()
  const rows = $derived(language.syllable.clusterSplits ?? [])
  const aliases = $derived(generationReplacements(language))
  const nuclei = $derived(nucleusSet(language))
  const matcher = $derived(createNucleusMatcher(nuclei, consonantSet(language)))
  const inventory = $derived([
    ...new Set([
      ...language.phonemes.map((p) => p.symbol),
      ...nuclei,
      ...aliases.map(([, to]) => to)
    ])
  ])
  const limits = $derived(
    language.syllable.template ? parseTemplate(language.syllable.template) : {}
  )
  const options = $derived({
    ...limits,
    onsets:
      language.syllable.useOnsetWhitelist && language.phonotactics.onsets.length
        ? new Set(
            language.phonotactics.onsets.map((text) => applyReplacements(text, aliases, true))
          )
        : undefined,
    codas:
      language.syllable.useCodaWhitelist && language.phonotactics.codas.length
        ? new Set(language.phonotactics.codas.map((text) => applyReplacements(text, aliases, true)))
        : undefined
  })
  const unitsOf = (text: string): string[] =>
    segment(applyReplacements(text.replace(/\s/gu, ''), aliases, true), inventory)
  const visible = (text: string): string =>
    revertReplacements(
      text,
      aliases.filter(([, to]) => /\p{Co}/u.test(to))
    )
  function patch(id: string, value: Partial<SyllableClusterSplit>): void {
    if (disabled) return
    language.syllable.clusterSplits = rows.map((row) =>
      row.id === id ? { ...row, ...value } : row
    )
    onchange()
  }
  function add(cluster = ''): void {
    if (disabled) return
    const units = unitsOf(cluster)
    language.syllable.clusterSplits = [
      ...rows,
      { id: newId(), cluster, after: Math.floor(units.length / 2) }
    ]
    onchange()
  }
  const observed = $derived.by(() => {
    const result = new Set<string>()
    for (const text of samples) {
      const segments = analyzeWord(language, text).segments
      let hasNucleus = false,
        cluster: string[] = []
      for (const unit of segments) {
        if (matcher.isNucleus(unit)) {
          if (hasNucleus && cluster.length >= 2) result.add(cluster.join(''))
          hasNucleus = true
          cluster = []
        } else if (hasNucleus) cluster.push(unit)
      }
    }
    return [...result]
  })
</script>

<div class="clusters" data-syllable-clusters>
  <div class="row">
    <strong class="small">{t('syllableClusters.title')}</strong><HelpDot
      tip={t('syllableClusters.hint')}
    /><span class="grow"></span><button
      type="button"
      class="btn sm"
      data-cluster-add
      {disabled}
      onclick={() => add()}><Plus size={13} />{t('common.add')}</button
    >
  </div>
  <p class="small muted">{t('syllableClusters.default')}</p>
  {#each rows as rule (rule.id)}
    {@const units = unitsOf(rule.cluster)}
    {@const nonConsonant =
      !units.length || units.some((unit) => matcher.isNucleus(unit) || /[\s.·‧=|‖]/u.test(unit))}
    {@const legal = !nonConsonant && clusterSplitLegal(units, rule.after, options)}
    <div class="rule" data-cluster-rule={rule.id}>
      <div class="row">
        <input
          class="input data grow"
          value={rule.cluster}
          data-cluster-sequence
          aria-label={t('syllableClusters.sequence')}
          placeholder="str"
          {disabled}
          oninput={(event) => {
            const cluster = event.currentTarget.value
            const length = unitsOf(cluster).length
            patch(rule.id, {
              cluster,
              after:
                rule.after === Math.floor(units.length / 2)
                  ? Math.floor(length / 2)
                  : Math.min(rule.after, length)
            })
          }}
          onchange={() => {
            if (!nonConsonant) patch(rule.id, { cluster: units.join('') })
          }}
        /><button
          type="button"
          class="btn ghost icon sm"
          aria-label={t('common.delete')}
          {disabled}
          onclick={() => {
            if (!disabled) {
              language.syllable.clusterSplits = rows.filter((row) => row.id !== rule.id)
              onchange()
            }
          }}><X size={14} /></button
        >
      </div>
      {#if units.length && !nonConsonant}
        {#if units.length <= 64}
          <div class="boundaries" data-cluster-boundaries>
            {#each Array.from({ length: units.length + 1 }, (_, i) => i) as after (after)}<button
                type="button"
                class="boundary"
                class:selected={rule.after === after}
                aria-pressed={rule.after === after}
                aria-label={t('syllableClusters.after', { n: after })}
                data-cluster-boundary={after}
                {disabled}
                onclick={() => patch(rule.id, { after })}>·</button
              >{#if after < units.length}<span class="data unit">{visible(units[after])}</span
                >{/if}{/each}
          </div>
        {:else}<label class="row small"
            >{t('syllableClusters.longCluster', { n: units.length })}<input
              type="number"
              class="input count"
              min="0"
              max={units.length}
              value={rule.after}
              data-cluster-after
              {disabled}
              onchange={(event) =>
                patch(rule.id, {
                  after: Math.max(
                    0,
                    Math.min(units.length, Math.trunc(Number(event.currentTarget.value) || 0))
                  )
                })}
            /></label
          >{/if}
        <output class="small data preview" data-cluster-preview
          >{visible(units.slice(0, rule.after).join(''))}.{visible(
            units.slice(rule.after).join('')
          )}</output
        >
        <span class="small muted">{t('syllableClusters.sides')}</span>
      {/if}
      {#if rule.cluster && !legal}<span class="small warn" data-cluster-invalid
          >{t(nonConsonant ? 'syllableClusters.consonantsOnly' : 'syllableClusters.illegal')}</span
        >{/if}
    </div>
  {/each}
  {#if observed.length}<div class="row wrap observed">
      <span class="small muted">{t('syllableClusters.observed')}</span
      >{#each observed as cluster (cluster)}<button
          type="button"
          class="btn ghost sm data"
          disabled={disabled || rows.some((row) => unitsOf(row.cluster).join('') === cluster)}
          onclick={() => add(cluster)}>{visible(cluster)} <Plus size={11} /></button
        >{/each}
    </div>{/if}
</div>

<style>
  .clusters {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-block-start: 8px;
    min-inline-size: 0;
  }
  p {
    margin: 0;
  }
  .rule {
    display: flex;
    flex-direction: column;
    gap: 5px;
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 9px;
    min-inline-size: 0;
  }
  .boundaries {
    display: flex;
    align-items: center;
    gap: 3px;
    overflow-x: auto;
    max-inline-size: 100%;
    padding-block: 3px;
  }
  .boundary {
    color: var(--text-3);
    background: var(--bg-sunken);
    border: 1px solid var(--border);
    border-radius: 5px;
    min-inline-size: 24px;
    block-size: 27px;
    cursor: pointer;
    flex: none;
  }
  .boundary.selected {
    color: var(--accent);
    border-color: var(--accent);
    background: var(--accent-tint, var(--bg-sunken));
    font-weight: 700;
  }
  .boundary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .unit {
    white-space: nowrap;
    flex: none;
  }
  output {
    font-weight: 600;
  }
  .preview {
    max-block-size: 80px;
    overflow: auto;
    overflow-wrap: anywhere;
  }
  .count {
    inline-size: 80px;
    flex: none;
  }
  .warn {
    color: var(--warn);
  }
</style>
