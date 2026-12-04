<script lang="ts">
  /** 整库演化：选源 / 目标语言与阶段，预览全部词条的推导结果，再写入目标语言并建词源链接。 */
  import { onDestroy } from 'svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t, pickText, i18n } from '$lib/i18n/index.svelte'
  import { evolutionPosOptions } from '$lib/core/evolutionPos'
  import HelpDot from './HelpDot.svelte'
  import type { Id, Lexeme, Morpheme, RuleSet } from '$lib/core/model'
  import type { RuleProgram } from '$lib/engine/sca'
  import { prepareEvolutionWrites, type EvolveRow } from '$lib/engine/evolve'
  import { computeParadigm } from '$lib/core/paradigmBackground'
  import { flashOn } from '$lib/ui/flash'
  import { Play, Check, X } from '@lucide/svelte'

  let {
    ruleSet,
    program,
    languageId,
    onclose
  }: { ruleSet: RuleSet; program: RuleProgram | null; languageId: Id | null; onclose: () => void } =
    $props()

  const project = $derived(projectState.project!)
  const posOptions = $derived(
    evolutionPosOptions(
      project.posList,
      [i18n.locale, i18n.custom?.base ?? '', ...project.settings.glossLanguages],
      t('evolvePosLabels.unnamed')
    )
  )
  const markers = $derived(program?.markers ?? [])
  const boundOf = (m: string): Id | null => ruleSet.stageLanguages[m] ?? null

  let sourceLang = $state<Id | ''>('')
  let targetLang = $state<Id | ''>('')
  let startAt = $state('')
  let stopAt = $state('')
  let inputKind = $state<'lemma' | string>('lemma')
  let posFilter = $state<Id | ''>('')
  let copySenses = $state(true)
  let updateExisting = $state(true)
  let createOnCollision = $state(false)
  let rows = $state<EvolveRow[] | null>(null)
  let doneFlash = $state(0)

  // 默认：第一个绑定语言的阶段是源，最后一个是目标
  $effect(() => {
    if (sourceLang || targetLang) return
    const bound = markers.filter((m) => boundOf(m))
    if (bound.length) {
      sourceLang = boundOf(bound[0])!
      startAt = bound[0]
      const last = bound[bound.length - 1]
      if (last !== bound[0]) {
        targetLang = boundOf(last)!
        stopAt = last
      }
    } else sourceLang = projectState.currentLanguageId ?? project.languages[0]?.id ?? ''
    if (!targetLang) targetLang = project.languages.find((l) => l.id !== sourceLang)?.id ?? ''
  })
  const stemNames = $derived.by(() => {
    const s = new Set<string>()
    for (const l of project.lexemes)
      if (l.languageId === sourceLang) for (const k of Object.keys(l.stems)) s.add(k)
    return [...s].sort()
  })
  const sourceCount = $derived(
    inputKind === 'morpheme'
      ? project.morphemes.filter((m) => m.languageId === sourceLang).length
      : project.lexemes.filter((l) => l.languageId === sourceLang).length
  )

  const progressLife = new AbortController()
  onDestroy(() => progressLife.abort())
  const previewScope = $derived(
    JSON.stringify([
      ruleSet.id,
      languageId,
      sourceLang,
      targetLang,
      startAt,
      stopAt,
      inputKind,
      posFilter
    ])
  )
  let completedScope = ''
  let previewRevision = ''
  async function preview(): Promise<void> {
    if (!program || !sourceLang || !targetLang) return
    const owner = project,
      revision = projectState.calculationRevision,
      scope = previewScope,
      selectedRule = ruleSet.id
    const job = await ui.withProgress(
      t('evolve.preview'),
      sourceCount,
      (signal, progress) =>
        computeParadigm(
          owner,
          {
            kind: 'evolve',
            ruleSetId: selectedRule,
            languageId,
            sourceLanguageId: sourceLang,
            targetLanguageId: targetLang,
            startAt: startAt || undefined,
            stopAt: stopAt || undefined,
            inputField:
              inputKind === 'lemma'
                ? { kind: 'lemma' }
                : inputKind === 'morpheme'
                  ? { kind: 'morpheme' }
                  : { kind: 'stem', name: inputKind },
            posIds: posFilter ? [posFilter] : undefined
          },
          (v) => projectState.serializeRecord(v),
          signal,
          progress
        ),
      progressLife.signal
    )
    if (
      job?.kind !== 'evolve' ||
      owner !== projectState.project ||
      revision !== projectState.calculationRevision ||
      scope !== previewScope
    )
      return
    const words = new Map(owner.lexemes.map((l) => [l.id, l])),
      morphs = new Map(owner.morphemes.map((m) => [m.id, m]))
    rows = job.rows.map((r) => ({
      ...r,
      source: (r.sourceKind === 'lexeme' ? words.get(r.source) : morphs.get(r.source))!,
      existing: r.existing ? (words.get(r.existing) ?? null) : null,
      collision: r.collision ? (words.get(r.collision) ?? null) : null
    }))
    previewRevision = revision
    completedScope = scope
  }
  async function apply(): Promise<void> {
    if (!rows || !program || projectState.readOnly) return
    if (previewRevision !== projectState.calculationRevision || completedScope !== previewScope) {
      await preview()
      return
    }
    const owner = project,
      revision = projectState.calculationRevision,
      pending = rows,
      scope = previewScope
    const writes = prepareEvolutionWrites(
      project,
      { ruleSet, program, sourceLanguageId: sourceLang as Id, targetLanguageId: targetLang as Id },
      { copySenses, updateExisting, createOnCollision }
    )
    const ready = await ui.withProgress(
      t('evolve.apply'),
      pending.length,
      async (signal, progress) => {
        let start = performance.now()
        for (const [i, row] of pending.entries()) {
          signal.throwIfAborted()
          writes.stage(row)
          if (performance.now() - start >= 10 || i === pending.length - 1) {
            progress(i + 1)
            await new Promise((resolve) => setTimeout(resolve, 0))
            start = performance.now()
          }
        }
        return true
      },
      progressLife.signal
    )
    if (
      !ready ||
      scope !== previewScope ||
      projectState.project !== owner ||
      projectState.calculationRevision !== revision ||
      projectState.readOnly
    )
      return
    const result = projectState.transaction(() => {
      const stats = writes.commit()
      if (stats.updated || stats.created) projectState.touch()
      return stats
    })
    doneFlash++
    ui.toast(t('evolve.done', result))
    await preview()
  }
  const summary = $derived.by(() => {
    if (!rows) return null
    const n = (a: EvolveRow['action']): number => rows!.filter((r) => r.action === a).length
    return { create: n('create'), update: n('update'), same: n('same'), skip: n('skip') }
  })
  const langName = (id: string): string => project.languages.find((l) => l.id === id)?.name ?? ''
</script>

<div class="evolve card" use:flashOn={doneFlash}>
  <div class="row head">
    <strong>{t('evolve.title')}</strong>
    <HelpDot tip={t('evolve.hint')} />
    <span class="grow"></span>
    <button class="btn ghost icon sm" onclick={onclose}><X size={14} /></button>
  </div>
  <div class="grid">
    <label class="f"
      ><span>{t('evolve.source')}</span>
      <select class="select" bind:value={sourceLang} onchange={() => (rows = null)}
        >{#each project.languages as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select
      >
      <span class="tiny muted">{t('evolve.sourceCount', { n: sourceCount })}</span></label
    >
    <label class="f"
      ><span>{t('evolve.startAt')}</span>
      <select class="select" bind:value={startAt} onchange={() => (rows = null)}
        ><option value="">{t('evolve.fromStart')}</option>{#each markers as m (m)}<option value={m}
            >{m}{boundOf(m) ? ` · ${langName(boundOf(m)!)}` : ''}</option
          >{/each}</select
      ></label
    >
    <label class="f"
      ><span>{t('evolve.stopAt')}</span>
      <select class="select" bind:value={stopAt} onchange={() => (rows = null)}
        ><option value="">{t('evolve.toEnd')}</option>{#each markers as m (m)}<option value={m}
            >{m}{boundOf(m) ? ` · ${langName(boundOf(m)!)}` : ''}</option
          >{/each}</select
      ></label
    >
    <label class="f"
      ><span>{t('evolve.target')}</span>
      <select class="select" bind:value={targetLang} onchange={() => (rows = null)}
        >{#each project.languages as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select
      ></label
    >
    <label class="f"
      ><span>{t('evolve.input')}</span>
      <select class="select" bind:value={inputKind} onchange={() => (rows = null)}
        ><option value="lemma">{t('lexicon.lemma')}</option><option value="morpheme"
          >{t('evolve.morphemes')}</option
        >{#each stemNames as s (s)}<option value={s}>{t('lexicon.colStem')}: {s}</option
          >{/each}</select
      ></label
    >
    <label class="f"
      ><span>{t('evolve.pos')}</span>
      <select
        class="select"
        data-evolve-pos-filter
        bind:value={posFilter}
        onchange={() => (rows = null)}
        ><option value="">{t('lexicon.allPos')}</option>{#each posOptions as p (p.id)}<option
            value={p.id}>{p.label}</option
          >{/each}</select
      ></label
    >
  </div>
  <div class="row wrap opts">
    <label class="row small"
      ><input type="checkbox" bind:checked={copySenses} />{t('evolve.copySenses')}</label
    >
    <label class="row small"
      ><input type="checkbox" bind:checked={updateExisting} />{t('evolve.updateExisting')}</label
    >
    <label class="row small"
      ><input type="checkbox" bind:checked={createOnCollision} />{t(
        'evolve.createOnCollision'
      )}</label
    >
    <span class="grow"></span>
    <button
      class="btn sm"
      disabled={!program || !sourceLang || !targetLang || sourceLang === targetLang}
      onclick={preview}><Play size={14} />{t('evolve.preview')}</button
    >
    <button
      class="btn primary sm"
      disabled={projectState.readOnly ||
        !rows ||
        !summary ||
        !(
          summary.create ||
          summary.update ||
          (createOnCollision && rows.some((r) => r.collision && r.output))
        )}
      onclick={apply}><Check size={14} />{t('evolve.apply')}</button
    >
  </div>
  {#if rows && summary}
    <p class="small muted">{t('evolve.summary', summary)}</p>
    <div class="tbl-wrap">
      <table class="tbl">
        <thead
          ><tr
            ><th>{t('evolve.colInput')}</th><th>{t('evolve.colOutput')}</th><th
              >{t('evolve.colExisting')}</th
            ><th>{t('evolve.colAction')}</th></tr
          ></thead
        >
        <tbody>
          {#each rows as r (r.sourceKind + r.source.id)}
            <tr class={r.action}>
              <td class="data"
                >{r.input}<span class="tiny muted">
                  · {r.sourceKind === 'morpheme'
                    ? pickText((r.source as Morpheme).meaning, project.settings.glossLanguages)
                    : (r.source as Lexeme).senses
                        .map((s) => pickText(s.definition, project.settings.glossLanguages))
                        .filter(Boolean)
                        .join('; ')}</span
                ></td
              >
              <td class="data">{r.output || '—'}</td>
              <td class="data muted">{r.existing?.lemma ?? r.collision?.lemma ?? ''}</td>
              <td
                ><span class="badge" class:accent={r.action === 'create' || r.action === 'update'}
                  >{t(`evolve.actions.${r.action}`)}</span
                ></td
              >
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .evolve {
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .head {
    gap: 10px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px 14px;
  }
  .f {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    color: var(--text-2);
  }
  .opts {
    gap: 12px;
  }
  .tbl-wrap {
    max-height: 360px;
    overflow: auto;
  }
  .tbl {
    border-collapse: collapse;
    font-size: 13px;
    width: 100%;
  }
  .tbl th,
  .tbl td {
    padding: 3px 8px;
    border-bottom: 1px solid var(--border);
    text-align: start;
  }
  tr.skip td {
    opacity: 0.55;
  }
  .tiny {
    font-size: 11px;
  }
</style>
