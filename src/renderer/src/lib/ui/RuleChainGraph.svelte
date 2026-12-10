<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { ChevronLeft, ChevronRight, Plus, RotateCcw, X } from '@lucide/svelte'
  import type { Language, Project, RuleSet } from '$lib/core/model'
  import { lexemeStress, stressForWord } from '$lib/core/stressInfo'
  import type { RuleProgram } from '$lib/engine/sca'
  import { traceSoundChain, projectSoundChain } from '$lib/engine/sca/soundChain'
  import { startChainTrials } from '$lib/engine/sca/chainTrialRunner'
  import type { SoundChainSample } from '$lib/engine/sca/soundChain'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import ChainCorrespondenceTable from './ChainCorrespondenceTable.svelte'
  import HelpDot from './HelpDot.svelte'
  import {
    chainHighlight,
    chainStageMemory,
    restoreChainColumns,
    layoutChain,
    visiblePair,
    type ChainViewState,
    type ChainStage,
    type ChainEdge
  } from './chainView'

  let {
    program,
    project,
    language,
    ruleSet,
    words,
    selectedLine = $bindable(null),
    selectedWord = $bindable(null)
  }: {
    program: RuleProgram | null
    project: Project
    language: Language | null
    ruleSet: RuleSet
    words: string[]
    selectedLine?: number | null
    selectedWord?: string | null
  } = $props()
  const uid = $props.id()
  const memo = ui.memo<{ chainViews: Record<string, ChainViewState> }>('soundChanges')
  let preferences = $state<ChainViewState>(untrack(() => ({ ...memo.chainViews?.[ruleSet.id] })))
  function change(patch: Partial<ChainViewState>): void {
    const next = { ...patch }
    if (patch.included) next.included = patch.included.map(memory.key)
    if (patch.folded) next.folded = patch.folded.map(memory.key)
    if (patch.earlier) next.earlier = memory.key(patch.earlier)
    if (patch.later) next.later = memory.key(patch.later)
    preferences = { ...preferences, ...next }
    memo.chainViews = { ...memo.chainViews, [ruleSet.id]: $state.snapshot(preferences) }
    ui.saveWorkingStateSoon()
  }
  const lang = $derived(
    language ??
      project.languages.find((l) => l.id === project.settings.defaultLanguageId) ??
      project.languages[0]
  )
  const hasLexicon = $derived(
    !!lang && project.lexemes.some((w) => w.languageId === lang.id && w.lemma.trim())
  )
  const source = $derived(
    preferences.source ?? (words.length ? 'test' : hasLexicon ? 'lexicon' : 'rules')
  )
  let trialResult = $state.raw<{
    program: RuleProgram
    samples: SoundChainSample[]
    limited: boolean
  } | null>(null)
  const trials = $derived(trialResult?.program === program ? trialResult : null)
  $effect(() => {
    const p = program
    if (source !== 'rules' || !p) {
      trialResult = null
      return
    }
    trialResult = null
    return startChainTrials($state.snapshot(p), (samples, limited) => {
      trialResult = { program: p, samples, limited }
    })
  })
  let limit = $state(untrack(() => preferences.limit ?? 96)),
    examplesLimit = $state(8)
  const inputs = $derived.by(() => {
    const samples: {
      id: string
      word: string
      label?: string
      stress?: ReturnType<typeof stressForWord>
    }[] = []
    let total = 0
    if (source === 'rules')
      return { samples: trials?.samples ?? [], total: trials?.samples.length ?? 0 }
    if (source === 'test') {
      for (const word of new Set(words)) {
        if (total++ < limit)
          samples.push({
            id: 'test:' + word,
            word,
            stress: program?.hasStress ? stressForWord(project, lang?.id, word) : undefined
          })
      }
    } else if (lang) {
      for (const entry of project.lexemes) {
        if (entry.languageId !== lang.id || !entry.lemma.trim()) continue
        if (total++ < limit)
          samples.push({
            id: entry.id,
            word: entry.lemma.trim(),
            stress: program?.hasStress ? lexemeStress(project, entry) : undefined
          })
      }
    }
    return { samples, total }
  })
  let focusedSample = $state(untrack(() => preferences.sample ?? ''))
  const chosenSample = $derived(inputs.samples.find((s) => s.id === focusedSample))
  let examplesPane = $state<HTMLElement>()
  const traced = $derived.by(() => {
    if (!program) return { trace: null, error: '' }
    try {
      const units = [
        ...(lang?.phonemes.map((p) => p.symbol) ?? []),
        ...(lang?.digraphs.map((d) => d.from) ?? [])
      ]
      return {
        trace: traceSoundChain(program, chosenSample ? [chosenSample] : inputs.samples, units),
        error: ''
      }
    } catch (error) {
      return { trace: null, error: error instanceof Error ? error.message : String(error) }
    }
  })
  const trace = $derived(traced.trace)
  const all = $derived(trace?.stages ?? [])
  const memory = $derived(chainStageMemory(all, program))
  const includedIds = $derived(
    restoreChainColumns(preferences.included, memory, trace?.defaultStageIds ?? [])
  )
  const included = $derived(all.filter((s) => includedIds.includes(s.id)))
  const folded = $derived((preferences.folded ?? []).flatMap((key) => memory.id(key) ?? []))
  const visible = $derived(included.filter((s) => !folded.includes(s.id)))
  const visibleIds = $derived(visible.map((s) => s.id))
  const available = $derived(all.filter((s) => !included.some((item) => item.id === s.id)))
  let addChoice = $derived(available[0]?.id ?? '')
  const pair = $derived(
    visiblePair(visibleIds, memory.id(preferences.earlier), memory.id(preferences.later))
  )
  const graph = $derived(trace && visible.length > 1 ? projectSoundChain(trace, visibleIds) : null)
  const comparison = $derived(
    trace && pair
      ? graph?.stages.length === 2 &&
        graph.stages[0].id === pair[0] &&
        graph.stages[1].id === pair[1]
        ? graph
        : projectSoundChain(trace, pair)
      : null
  )
  const map = $derived(
    layoutChain(
      graph ?? { stages: visible, nodes: [], edges: [] },
      included,
      folded,
      preferences.retain ?? true
    )
  )
  let selection = $state<{ kind: 'node' | 'graph' | 'table'; id: string } | null>(null)
  let observedText = untrack(() => ruleSet.text)
  $effect(() => {
    const text = ruleSet.text
    if (text !== observedText) {
      observedText = text
      selection = null
    }
  })
  const node = $derived(
    selection?.kind === 'node' ? (graph?.nodes.find((n) => n.id === selection?.id) ?? null) : null
  )
  const edge = $derived(
    selection && selection.kind !== 'node'
      ? ((selection.kind === 'table' ? comparison : graph)?.edges.find(
          (e) => e.id === selection?.id
        ) ?? null)
      : null
  )
  const highlighted = $derived(graph && (node || edge) ? chainHighlight(graph, node, edge) : null)
  const details = $derived.by(() => {
    const lines = edge
      ? [edge]
      : node
        ? map.edges.filter((e) => e.source === node.id || e.target === node.id)
        : []
    const records: { key: string; edge: ChainEdge; example: ChainEdge['evidence'][number] }[] = []
    const seen = new Set<string>()
    for (const line of lines)
      for (const example of line.evidence) {
        const key = JSON.stringify([
          line.id,
          example.sampleId,
          example.fromForm,
          example.toForm,
          example.rules.map((r) => [r.ref, r.line, r.context])
        ])
        if (!seen.has(key)) {
          seen.add(key)
          records.push({ key, edge: line, example })
        }
      }
    return records
  })
  function label(s: ChainStage): string {
    if (s.kind === 'input') return t('soundChanges.input')
    if (s.kind === 'output') return t('soundChanges.output')
    return s.kind === 'rule' ? t('soundChanges.lineN', { n: s.line ?? 0 }) + ' · ' + s.name : s.name
  }
  const names = $derived(new Map(all.map((s) => [s.id, label(s)])))
  function add(): void {
    if (!available.some((s) => s.id === addChoice)) return
    change({
      included: [...included.map((s) => s.id), addChoice],
      folded: folded.filter((id) => id !== addChoice)
    })
    selection = null
  }
  function remove(id: string): void {
    change({
      included: included.filter((s) => s.id !== id).map((s) => s.id),
      folded: folded.filter((v) => v !== id)
    })
    selection = null
  }
  function fold(id: string): void {
    change({ folded: folded.includes(id) ? folded.filter((v) => v !== id) : [...folded, id] })
    selection = null
  }
  const sound = (v: string | null): string => v || '∅'
  const brief = (v: string | null): string => {
    const cps = Array.from(sound(v))
    return cps.length > 20 ? cps.slice(0, 19).join('') + '…' : cps.join('')
  }
  function choose(kind: 'graph' | 'table' | 'node', id: string): void {
    selection = selection?.id === id && selection.kind === kind ? null : { kind, id }
    examplesLimit = 8
  }
  function pickEdge(e: ChainEdge, kind: 'graph' | 'table'): void {
    choose(kind, e.id)
    const rule = e.evidence[0]?.rules[0]
    if (rule && !rule.ref) selectedLine = rule.line
    if (source === 'test' && e.evidence[0]) selectedWord = e.evidence[0].word
    if (kind === 'table' && selection)
      void tick().then(() => examplesPane?.scrollIntoView({ block: 'nearest' }))
  }
  function edgeLabel(e: ChainEdge): string {
    return e.from === null
      ? t('soundChanges.chainInserted')
      : e.to === null
        ? t('soundChanges.chainDeleted')
        : e.from === e.to
          ? t('soundChanges.chainRetention')
          : t('soundChanges.chainTransfer')
  }
</script>

<div class="chain-view" data-sound-chain>
  <div class="toolbar">
    <label
      >{t('soundChanges.chainSource')}
      <select
        class="select"
        data-chain-source
        value={source}
        onchange={(e) => {
          change({ source: e.currentTarget.value as 'test' | 'lexicon' | 'rules' })
          limit = 96
          change({ limit, sample: '' })
          selection = null
          focusedSample = ''
        }}
      >
        <option value="test">{t('soundChanges.chainTestWords')}</option>
        <option value="lexicon"
          >{t('soundChanges.chainLexicon', { name: lang?.name ?? '—' })}</option
        >
        <option value="rules">{t('soundChanges.chainTrials')}</option>
      </select>
    </label>
    {#if inputs.samples.length}<select
        class="select word-select"
        data-chain-word-choice
        aria-label={t('soundChanges.chainExamples')}
        value={chosenSample?.id ?? ''}
        onchange={(e) => {
          focusedSample = e.currentTarget.value
          change({ sample: focusedSample })
          selection = null
          if (source === 'test')
            selectedWord = inputs.samples.find((s) => s.id === focusedSample)?.word ?? null
        }}
      >
        <option value="">{t('soundChanges.chainAllWords')}</option>
        {#each inputs.samples as sample (sample.id)}<option value={sample.id}>{sample.word}</option
          >{/each}
      </select>{/if}
    <span class="muted small"
      >{t('soundChanges.chainSampleCount', {
        n: Math.max(0, (chosenSample ? 1 : inputs.samples.length) - (trace?.skippedSamples ?? 0)),
        total: inputs.total
      })}</span
    >
    {#if trace?.skippedSamples}<span class="small muted"
        >{t('soundChanges.chainSkipped', { n: trace.skippedSamples })}</span
      >{/if}
    <HelpDot tip={t('soundChanges.chainHint')} />
    {#if source === 'rules'}
      <span class="small muted" role="status" data-chain-trial-status>
        {trials
          ? trials.limited
            ? t('soundChanges.chainTrialLimit')
            : t('soundChanges.chainTrialNote')
          : t('soundChanges.chainTrialBusy')}
      </span>
    {/if}
    {#if inputs.samples.length < inputs.total}<button
        class="btn sm"
        onclick={() => {
          limit += 96
          change({ limit })
        }}>{t('soundChanges.chainMoreSamples')}</button
      >{/if}
  </div>
  {#if trace}
    <div class="toolbar">
      <label
        >{t('soundChanges.chainStages')}
        <select
          class="select stage-choice"
          data-chain-stage-choice
          bind:value={addChoice}
          disabled={!available.length}
        >
          {#if !available.length}<option value="">—</option>{/if}
          {#each available as stage (stage.id)}<option value={stage.id}>{label(stage)}</option
            >{/each}
        </select>
      </label>
      <button class="btn sm" data-chain-add-stage disabled={!available.length} onclick={add}
        ><Plus size={14} />{t('soundChanges.chainAddStage')}</button
      >
      {#if preferences.included !== undefined || folded.length}<button
          class="btn ghost sm"
          data-chain-reset-stages
          title={t('soundChanges.chainReset')}
          onclick={() => {
            change({ included: undefined, folded: undefined, earlier: undefined, later: undefined })
            selection = null
          }}><RotateCcw size={13} />{t('soundChanges.chainReset')}</button
        >{/if}
      <label class="check"
        ><input
          type="checkbox"
          checked={preferences.retain ?? true}
          onchange={(e) => {
            change({ retain: e.currentTarget.checked })
            selection = null
          }}
        />{t('soundChanges.chainRetain')}</label
      >
    </div>
    {#if included.length}
      <div class="plot" data-chain-plot>
        <div
          class="heads"
          style:width={map.width + 'px'}
          style:grid-template-columns={map.stages.map((s) => s.width + 'px').join(' ')}
        >
          {#each map.stages as col (col.stage.id)}
            <div
              class="head"
              class:folded={col.folded}
              data-chain-stage={col.stage.id}
              data-chain-stage-label={label(col.stage)}
              data-chain-folded={col.folded}
            >
              <strong title={label(col.stage)}>{label(col.stage)}</strong>
              <div class="actions">
                <button
                  class="btn sm ghost icon"
                  data-chain-toggle-stage={col.stage.id}
                  aria-expanded={!col.folded}
                  title={t(
                    col.folded ? 'soundChanges.chainUnfoldStage' : 'soundChanges.chainFoldStage'
                  )}
                  aria-label={t(
                    col.folded ? 'soundChanges.chainUnfoldStage' : 'soundChanges.chainFoldStage'
                  ) +
                    ' · ' +
                    label(col.stage)}
                  onclick={() => fold(col.stage.id)}
                >
                  {#if col.folded}<ChevronRight size={14} />{:else}<ChevronLeft size={14} />{/if}
                </button>
                <button
                  class="btn sm ghost icon"
                  data-chain-remove-stage={col.stage.id}
                  title={t('soundChanges.chainRemoveStage')}
                  aria-label={t('soundChanges.chainRemoveStage') + ' · ' + label(col.stage)}
                  onclick={() => remove(col.stage.id)}><X size={13} /></button
                >
              </div>
            </div>
          {/each}
        </div>
        {#if graph && map.edges.length}
          <svg
            width={map.width}
            height={map.height}
            class="diagram"
            aria-label={t('soundChanges.viewChain')}
          >
            <defs
              ><marker
                id={uid + '-head'}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                orient="auto"
                markerWidth="6"
                markerHeight="6"><path d="M0,0 L8,4 L0,8 Z" fill="context-stroke" /></marker
              ></defs
            >
            {#each map.edges as e (e.id)}
              {@const a = map.nodes.get(e.source)}{@const b = map.nodes.get(e.target)}
              {#if a && b}
                {@const x1 = a.x + a.width / 2}{@const x2 = b.x - b.width / 2 - 2}{@const mid =
                  (x1 + x2) / 2}
                {@const path =
                  'M' +
                  x1 +
                  ' ' +
                  a.y +
                  ' C' +
                  mid +
                  ' ' +
                  a.y +
                  ' ' +
                  mid +
                  ' ' +
                  b.y +
                  ' ' +
                  x2 +
                  ' ' +
                  b.y}
                <g
                  class="edge"
                  class:stable={e.from === e.to}
                  class:lit={highlighted?.has(e.id)}
                  class:dim={highlighted && !highlighted.has(e.id)}
                  data-chain-edge-from={sound(e.from)}
                  data-chain-edge-to={sound(e.to)}
                  data-chain-left={e.fromStageId}
                  data-chain-right={e.toStageId}
                  data-chain-lit={highlighted?.has(e.id) ?? false}
                  role="button"
                  tabindex="0"
                  aria-label={sound(e.from) + ' → ' + sound(e.to) + ' · ' + edgeLabel(e)}
                  onclick={() => pickEdge(e, 'graph')}
                  onkeydown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      pickEdge(e, 'graph')
                    }
                  }}
                >
                  <title>{sound(e.from)} → {sound(e.to)} · {edgeLabel(e)} ({e.count})</title>
                  <path d={path} class="hit" /><path
                    d={path}
                    class="stroke"
                    marker-end={'url(#' + uid + '-head)'}
                  />
                </g>
              {/if}
            {/each}
            {#each [...map.nodes.values()] as n (n.node.id)}
              <g
                transform={'translate(' + n.x + ' ' + n.y + ')'}
                class="sound"
                class:chosen={node?.id === n.node.id}
                class:lit={highlighted?.has(n.node.id)}
                class:dim={highlighted && !highlighted.has(n.node.id)}
                data-chain-node={sound(n.node.sound)}
                data-chain-at={n.node.stageId}
                role="button"
                tabindex="0"
                aria-label={names.get(n.node.stageId) + ' · ' + sound(n.node.sound)}
                aria-pressed={node?.id === n.node.id}
                onclick={() => choose('node', n.node.id)}
                onkeydown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    choose('node', n.node.id)
                  }
                }}
              >
                <title>{names.get(n.node.stageId)} · {sound(n.node.sound)}</title>
                <rect x={-n.width / 2} y="-16" width={n.width} height="32" rx="6" />
                <text class="symbol" y={n.inCount > 1 || n.outCount > 1 ? -1 : 5}
                  >{brief(n.node.sound)}</text
                >
                {#if n.inCount > 1 || n.outCount > 1}<text class="role-label" y={11}
                    >{[
                      n.inCount > 1 ? t('soundChanges.chainMerge') + ' ' + n.inCount + '→1' : '',
                      n.outCount > 1 ? t('soundChanges.chainSplit') + ' 1→' + n.outCount : ''
                    ]
                      .filter(Boolean)
                      .join(' · ')}</text
                  >{/if}
              </g>
            {/each}
          </svg>
        {/if}
      </div>
    {/if}
    {#if visible.length < 2}<p class="muted small">{t('soundChanges.chainNeedStages')}</p>
    {:else if !inputs.samples.length}
      {#if source !== 'rules' || trials}<p class="muted small">
          {t(source === 'rules' ? 'soundChanges.chainTrialEmpty' : 'soundChanges.chainNoSamples')}
        </p>{/if}
    {:else if !map.edges.length}<p class="muted small">{t('soundChanges.chainNoChanges')}</p>{/if}
    {#if (edge || node) && details.length}
      <section class="examples" data-chain-examples bind:this={examplesPane}>
        <div class="row">
          <strong
            >{t(
              source === 'rules' ? 'soundChanges.chainTrials' : 'soundChanges.chainExamples'
            )}</strong
          >
          <span class="data"
            >{edge ? sound(edge.from) + ' → ' + sound(edge.to) : sound(node?.sound ?? null)}</span
          >
          <span class="grow"></span><button
            class="btn sm ghost icon"
            title={t('common.close')}
            aria-label={t('common.close')}
            onclick={() => (selection = null)}><X size={14} /></button
          >
        </div>
        {#each details.slice(0, examplesLimit) as item (item.key)}
          <div class="example" data-chain-word={item.example.word}>
            <button
              class="btn sm ghost example-word"
              onclick={() => {
                focusedSample = item.example.sampleId
                change({ sample: focusedSample })
                if (source === 'test') selectedWord = item.example.word
              }}
              title={item.example.label ?? item.example.word}>{item.example.word}</button
            >
            <span class="data">{item.example.fromForm} → {item.example.toForm}</span>
            <span class="muted small">{sound(item.edge.from)} → {sound(item.edge.to)}</span>
            {#each item.example.rules as r, index (index)}<button
                class="link rule"
                title={r.raw}
                onclick={() => {
                  if (!r.ref) selectedLine = r.line
                  selectedWord = item.example.word
                }}
                >{r.ref ? r.ref + ' · ' : ''}{t('soundChanges.lineN', { n: r.line })}{r.context
                  ? ' · ' + r.context
                  : ''}</button
              >{/each}
          </div>
        {/each}
        {#if details.length > examplesLimit}<button
            class="btn ghost sm"
            onclick={() => (examplesLimit += 16)}>{t('soundChanges.chainMoreSamples')}</button
          >{/if}
      </section>
    {/if}
    {#if pair && comparison}
      <div class="toolbar lookup-pair">
        <label
          >{t('soundChanges.chainEarlier')}
          <select
            class="select"
            data-chain-compare-from
            value={pair[0]}
            onchange={(e) => {
              change({ earlier: e.currentTarget.value })
              selection = null
            }}
          >
            {#each visible.slice(0, -1) as s (s.id)}<option value={s.id}>{label(s)}</option>{/each}
          </select>
        </label>
        <span aria-hidden="true">→</span>
        <label
          >{t('soundChanges.chainLater')}
          <select
            class="select"
            data-chain-compare-to
            value={pair[1]}
            onchange={(e) => {
              change({ later: e.currentTarget.value })
              selection = null
            }}
          >
            {#each visible.slice(visibleIds.indexOf(pair[0]) + 1) as s (s.id)}<option value={s.id}
                >{label(s)}</option
              >{/each}
          </select>
        </label>
      </div>
      <ChainCorrespondenceTable
        {comparison}
        classes={program?.classes}
        replacements={program?.replacements}
        onselectedge={(e) => pickEdge(e, 'table')}
      />
    {/if}
  {:else if traced.error}<p class="small muted" role="status">{traced.error}</p>{/if}
</div>

<style>
  .chain-view {
    min-width: 0;
    min-height: 0;
    flex: 1;
    overflow: auto;
    padding: 2px 5px 18px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 8px 12px;
    flex-wrap: wrap;
  }
  .toolbar label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-2);
    font-size: 12px;
  }
  .toolbar .select {
    max-width: min(230px, 48vw);
    width: auto;
  }
  .plot {
    overflow: auto;
    max-height: 43vh;
    min-height: 66px;
    flex: none;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  .heads {
    display: grid;
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--bg-elev);
    border-bottom: 1px solid var(--border);
  }
  .head {
    padding: 5px 7px;
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 3px;
    min-width: 0;
    border-inline-end: 1px solid var(--border);
  }
  .head strong {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 13px;
  }
  .head.folded {
    flex-direction: column;
    background: var(--bg-sunken);
  }
  .actions {
    display: flex;
    align-items: center;
  }
  .actions .btn {
    min-width: 22px;
    padding: 2px;
  }
  .diagram {
    display: block;
  }
  .edge {
    cursor: pointer;
    stroke: var(--text-2);
    opacity: 0.77;
  }
  .edge .hit {
    stroke: transparent;
    stroke-width: 12;
    fill: none;
  }
  .edge .stroke {
    stroke: inherit;
    stroke-width: 1.5;
    fill: none;
    pointer-events: none;
  }
  .edge.stable .stroke {
    stroke-dasharray: 4 3;
  }
  .edge:hover,
  .edge:focus,
  .edge.lit {
    stroke: var(--accent-text);
    opacity: 1;
  }
  .edge.lit .stroke,
  .edge:focus .stroke {
    stroke-width: 2.75;
  }
  .sound {
    cursor: pointer;
  }
  .sound rect {
    fill: var(--bg);
    stroke: var(--border-strong);
    stroke-width: 1;
  }
  .sound text {
    text-anchor: middle;
    fill: var(--text);
    pointer-events: none;
  }
  .sound .symbol {
    font-family: var(--font-data);
    font-size: 14px;
  }
  .role-label {
    font-family: var(--font-ui);
    font-size: 9px;
  }
  .sound:hover rect,
  .sound:focus rect,
  .sound.lit rect {
    stroke: var(--accent-text);
    stroke-width: 2;
  }
  .sound.chosen rect {
    fill: var(--accent-soft);
  }
  .dim {
    opacity: 0.22;
  }
  .examples {
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .example {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    margin-block-start: 3px;
  }
  .example-word {
    font: inherit;
  }
  .rule {
    font-size: 11px;
  }
  .lookup-pair {
    padding-block-start: 4px;
  }
</style>
