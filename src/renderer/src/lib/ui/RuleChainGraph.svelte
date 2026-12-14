<script lang="ts">
  import { tick, untrack } from 'svelte'
  import {
    ChevronDown,
    ChevronRight,
    Plus,
    RotateCcw,
    X,
    ArrowRight,
    ArrowRightLeft
  } from '@lucide/svelte'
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
  let plotWidth = $state(0)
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
      preferences.retain ?? true,
      // clientWidth 在非整数缩放下会四舍五入，留一像素避免无意义的横向滚动条。
      Math.max(0, plotWidth - 1)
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
  function roleLabel(inCount: number, outCount: number, counts = false): string {
    return [
      inCount > 1 ? t('soundChanges.chainMerge') + (counts ? ' ' + inCount + '→1' : '') : '',
      outCount > 1 ? t('soundChanges.chainSplit') + (counts ? ' 1→' + outCount : '') : ''
    ]
      .filter(Boolean)
      .join(' · ')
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
  <div class="tools">
    <div class="toolbar samples">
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
          {#each inputs.samples as sample (sample.id)}<option value={sample.id}
              >{sample.word}</option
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
      <div class="toolbar stage-actions">
        <div class="add-stage">
          <select
            aria-label={t('soundChanges.chainStages')}
            class="select stage-choice"
            data-chain-stage-choice
            bind:value={addChoice}
            disabled={!available.length}
          >
            {#if !available.length}<option value="">—</option>{/if}
            {#each available as stage (stage.id)}<option value={stage.id}>{label(stage)}</option
              >{/each}
          </select>
          <button class="btn sm" data-chain-add-stage disabled={!available.length} onclick={add}
            ><Plus size={14} />{t('soundChanges.chainAddStage')}</button
          >
        </div>
        {#if preferences.included !== undefined || folded.length}<button
            class="btn ghost sm"
            data-chain-reset-stages
            aria-label={t('soundChanges.chainReset')}
            title={t('soundChanges.chainReset')}
            onclick={() => {
              change({
                included: undefined,
                folded: undefined,
                earlier: undefined,
                later: undefined
              })
              selection = null
            }}><RotateCcw size={14} /></button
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
    {/if}
  </div>
  {#if trace}
    {#if included.length}
      <div class="plot" data-chain-plot bind:clientWidth={plotWidth}>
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
                  {#if col.folded}<ChevronRight size={14} />{:else}<ChevronDown size={14} />{/if}
                </button>
                <strong title={label(col.stage)}>{label(col.stage)}</strong>
                <button
                  class="btn sm ghost icon remove"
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
            {#each map.stages as column (column.stage.id)}
              {@const center = map.centers.get(column.stage.id)}
              {#if center != null}
                <line
                  class="guide"
                  class:folded={column.folded}
                  x1={center}
                  x2={center}
                  y1="0"
                  y2={map.height - 4}
                />
              {/if}
            {/each}
            {#each map.edges as e (e.id)}
              {@const a = map.nodes.get(e.source)}{@const b = map.nodes.get(e.target)}
              {#if a && b}
                {@const x1 = a.x + a.width / 2}{@const x2 = b.x - b.width / 2}{@const mid =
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
                  class:independent={!a.changing}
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
                  <path d={path} class="hit" /><path d={path} class="stroke" />
                </g>
              {/if}
            {/each}
            {#each [...map.nodes.values()] as n (n.node.id)}
              {@const description = [
                names.get(n.node.stageId),
                sound(n.node.sound),
                roleLabel(n.inCount, n.outCount, true)
              ]
                .filter(Boolean)
                .join(' · ')}
              <g
                transform={'translate(' + n.x + ' ' + n.y + ')'}
                class="sound"
                class:chosen={node?.id === n.node.id}
                class:independent={!n.changing}
                class:junction={n.inCount > 1 || n.outCount > 1}
                class:lit={highlighted?.has(n.node.id)}
                class:dim={highlighted && !highlighted.has(n.node.id)}
                data-chain-node={sound(n.node.sound)}
                data-chain-at={n.node.stageId}
                role="button"
                tabindex="0"
                aria-label={description}
                aria-pressed={node?.id === n.node.id}
                onclick={() => choose('node', n.node.id)}
                onkeydown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    choose('node', n.node.id)
                  }
                }}
              >
                <title>{description}</title>
                <rect x={-n.width / 2} y="-12" width={n.width} height="24" rx="12" />
                <text class="symbol" y="5">{brief(n.node.sound)}</text>
                {#if n.inCount > 1 || n.outCount > 1}
                  <text class="role-label" y="26">{roleLabel(n.inCount, n.outCount)}</text>
                {/if}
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
          {#if node && map.nodes.get(node.id)}
            {@const position = map.nodes.get(node.id)!}
            <span class="muted small">{roleLabel(position.inCount, position.outCount, true)}</span>
          {/if}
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
                  ? ' · ' +
                    (r.branch === 'otherwise'
                      ? t('soundChanges.lookupElse', { env: r.context })
                      : r.context)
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
        <ArrowRightLeft size={16} aria-hidden="true" />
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
        <ArrowRight size={15} aria-hidden="true" />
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
        selected={edge?.id}
        classes={program?.classes}
        replacements={program?.replacements}
        onselectedge={(e) => pickEdge(e, 'table')}
      />
    {/if}
  {:else if traced.error}<p class="small muted" role="status">{traced.error}</p>{/if}
</div>

<style>
  .chain-view {
    min-inline-size: 0;
    min-block-size: 0;
    flex: 1;
    overflow: auto;
    padding: 2px 2px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    container-type: inline-size;
  }
  .tools,
  .toolbar,
  .toolbar label,
  .add-stage {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-inline-size: 0;
  }
  .tools {
    justify-content: space-between;
    padding-block: 1px;
  }
  .toolbar label,
  .toolbar .select,
  .toolbar .btn {
    font-size: 12px;
  }
  .toolbar label {
    color: var(--text-2);
    gap: 6px;
  }
  .toolbar .select {
    max-inline-size: min(174px, 42cqi);
    min-inline-size: 0;
    inline-size: auto;
    block-size: 29px;
    padding-block: 3px;
  }
  .add-stage {
    gap: 0;
    max-inline-size: 100%;
  }
  .add-stage .select {
    border-start-end-radius: 0;
    border-end-end-radius: 0;
    max-inline-size: min(145px, 45cqi);
    min-inline-size: 68px;
  }
  .add-stage .btn {
    color: var(--accent-text);
    background: var(--bg-elev);
    block-size: 29px;
    margin-inline-start: -1px;
    border-start-start-radius: 0;
    border-end-start-radius: 0;
    white-space: nowrap;
  }
  .add-stage .btn:hover {
    background: var(--accent-soft);
  }
  .plot {
    overflow: auto;
    max-block-size: max(230px, 51vh);
    flex: none;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  .heads {
    display: grid;
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    background: var(--bg-elev);
  }
  .head {
    display: flex;
    justify-content: center;
    align-items: center;
    min-inline-size: 0;
    padding: 8px 3px 3px;
    color: var(--accent-text);
  }
  .head strong {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 13px;
    font-weight: 600;
  }
  .head.folded {
    color: var(--text-2);
  }
  .actions {
    display: flex;
    align-items: center;
    min-inline-size: 0;
    gap: 2px;
  }
  .actions .btn {
    min-inline-size: 22px;
    min-block-size: 22px;
    padding: 2px;
    color: inherit;
  }
  .actions .remove {
    color: var(--text-2);
    opacity: 0.42;
  }
  .actions:hover .remove,
  .actions:focus-within .remove {
    opacity: 1;
  }
  .diagram {
    display: block;
  }
  .guide {
    stroke: var(--border);
    stroke-dasharray: 2 4;
    pointer-events: none;
  }
  .guide.folded {
    opacity: 0.4;
  }
  .edge {
    cursor: pointer;
    stroke: color-mix(in srgb, var(--accent-text) 55%, var(--border-strong));
  }
  .edge .hit {
    stroke: transparent;
    stroke-width: 12;
    fill: none;
  }
  .edge .stroke {
    stroke: inherit;
    stroke-width: 1.65;
    stroke-linecap: round;
    fill: none;
    pointer-events: none;
  }
  .edge.stable {
    stroke: color-mix(in srgb, var(--text-2) 45%, var(--border-strong));
  }
  .edge.stable .stroke {
    stroke-dasharray: 4 4;
    stroke-width: 1.2;
  }
  .edge.independent {
    stroke: var(--border-strong);
  }
  .edge:hover,
  .edge:focus-visible,
  .edge.lit {
    stroke: var(--accent-text);
    opacity: 1;
  }
  .edge.lit .stroke,
  .edge:focus-visible .stroke,
  .edge:hover .stroke {
    stroke-width: 2.5;
  }
  .edge:focus,
  .sound:focus {
    outline: none;
  }
  .sound {
    cursor: pointer;
  }
  .sound rect {
    fill: var(--bg-elev);
    stroke: color-mix(in srgb, var(--accent-text) 45%, var(--border-strong));
    stroke-width: 1;
  }
  .sound text {
    text-anchor: middle;
    fill: var(--text);
    pointer-events: none;
  }
  .sound.independent rect {
    stroke: var(--border-strong);
    fill: var(--bg);
  }
  .sound.independent text {
    fill: var(--text-2);
  }
  .sound.junction rect {
    fill: var(--accent-soft);
    stroke: var(--accent-text);
  }
  .sound .symbol {
    font-family: var(--font-data);
    font-size: 15px;
  }
  .sound .role-label {
    font-family: var(--font-ui);
    font-size: 10.5px;
    fill: var(--accent-text);
    stroke: var(--bg-elev);
    stroke-width: 4px;
    paint-order: stroke;
  }
  .sound:hover rect,
  .sound:focus-visible rect,
  .sound.lit rect {
    stroke: var(--accent-text);
    stroke-width: 1.7;
    fill: var(--accent-soft);
  }
  .sound.chosen rect {
    stroke-width: 2.5;
  }
  .dim {
    opacity: 0.32;
  }
  .examples {
    padding: 8px 12px;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-inline-start: 3px solid var(--accent);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
  }
  .examples .row {
    font-size: 13px;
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
    border: 0;
    border-radius: 4px;
    background: var(--accent-soft);
    color: var(--accent-text);
    cursor: pointer;
    text-align: start;
    padding: 2px 6px;
    font-size: 12px;
  }
  .rule:hover {
    text-decoration: underline;
  }
  .lookup-pair {
    padding-block-start: 5px;
    color: var(--text-2);
  }
  @container (max-width: 525px) {
    .toolbar {
      gap: 6px;
    }
    .toolbar label {
      flex-wrap: nowrap;
    }
    .toolbar .select {
      max-inline-size: 38cqi;
    }
    .lookup-pair label {
      flex-direction: column;
      align-items: start;
      gap: 2px;
    }
    .lookup-pair {
      align-items: end;
    }
    .lookup-pair :global(svg) {
      margin-block-end: 7px;
    }
  }
</style>
