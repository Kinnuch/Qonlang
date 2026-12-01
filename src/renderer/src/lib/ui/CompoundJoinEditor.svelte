<script lang="ts">
  import type {
    CompoundJoinResult,
    CompoundJoinState,
    CompoundJoinStep,
    CompoundJoinIssue
  } from '$lib/core/compoundJoin'
  import { orderCompoundJoinSteps } from '$lib/core/compoundJoin'
  import type { RuleSet } from '$lib/core/model'
  import { newId } from '$lib/core/factory'
  import { moveItem } from '$lib/core/move'
  import { t } from '$lib/i18n/index.svelte'
  import { Plus, X, ChevronUp, ChevronDown, RotateCcw } from '@lucide/svelte'
  import HelpDot from './HelpDot.svelte'
  import { ruleMsg, traceLine } from './engineText'
  let {
    steps = $bindable<CompoundJoinStep[]>([]),
    result,
    readOnly = false,
    ruleSets = []
  }: {
    steps?: CompoundJoinStep[]
    result: CompoundJoinResult
    readOnly?: boolean
    ruleSets?: readonly Pick<RuleSet, 'id' | 'name'>[]
  } = $props()
  type Kind = CompoundJoinStep['kind']
  const kinds: Kind[] = ['none', 'drop-left', 'drop-right', 'insert', 'separator', 'adjust', 'sca']
  const names: Record<Exclude<Kind, 'sca'>, string> = {
    none: 'chooseType',
    'drop-left': 'dropLeft',
    'drop-right': 'dropRight',
    insert: 'insert',
    separator: 'separator',
    adjust: 'adjust'
  }
  function make(kind: Kind, previous?: CompoundJoinStep): CompoundJoinStep {
    const id = previous?.id ?? newId()
    if (kind === 'none') return { id, kind }
    if (kind === 'sca')
      return { id, kind, ruleSetId: previous?.kind === 'sca' ? previous.ruleSetId : null }
    if (kind === 'drop-left' || kind === 'drop-right')
      return {
        id,
        kind,
        count:
          previous && (previous.kind === 'drop-left' || previous.kind === 'drop-right')
            ? previous.count
            : 1,
        times:
          previous && (previous.kind === 'drop-left' || previous.kind === 'drop-right')
            ? previous.times
            : 1
      }
    if (kind === 'insert' || kind === 'adjust')
      return {
        id,
        kind,
        side: previous && 'side' in previous ? previous.side : 'left',
        text: previous && 'text' in previous ? previous.text : ''
      }
    return { id, kind, text: previous && 'text' in previous ? previous.text : '' }
  }
  function add(): void {
    if (!readOnly && steps.length < 100) steps = orderCompoundJoinSteps([...steps, make('none')])
  }
  function kindChanged(index: number, value: Kind): void {
    if (!readOnly && kinds.includes(value)) {
      const previous = steps[index],
        changed = make(value, previous),
        next = steps.map((step, i) => (i === index ? changed : step))
      // 新增空步骤显示在连接调整末尾；选为整体音变时接在已有整体阶段之后。
      steps = orderCompoundJoinSteps(
        value === 'sca' && previous?.kind !== 'sca'
          ? [...next.filter((step) => step.id !== changed.id), changed]
          : next
      )
    }
  }
  function move(index: number, delta: number): void {
    if (!readOnly) {
      moveItem(steps, index, index + delta)
      steps = orderCompoundJoinSteps(steps)
    }
  }
  function remove(index: number): void {
    if (!readOnly) steps = steps.filter((_, i) => i !== index)
  }
  const visible = (value: string): string =>
    value ? value.replace(/ /g, '␣').replace(/\t/g, '⇥').replace(/\r?\n/g, '↵') : '∅'
  const issueText = (issue: CompoundJoinIssue): string =>
    ['missingRuleSet', 'invalidSoundChange', 'wholeBeforeBoundary'].includes(issue)
      ? t(`compoundWholeRules.${issue}`)
      : t(`compoundJoin.${issue}`)
</script>

{#snippet statePreview(state: CompoundJoinState)}<span class="data piece">{state.left || '∅'}</span
  ><span class="join-symbol" title={state.separator}>{visible(state.separator)}</span><span
    class="data piece">{state.right || '∅'}</span
  ><span aria-hidden="true">→</span><strong class="data piece">{state.surface || '∅'}</strong
  >{/snippet}
<section class="join-editor" data-compound-join aria-label={t('compoundJoin.title')}>
  {#if steps.length}
    <div class="row join-heading">
      <strong>{t('compoundJoin.title')}</strong><HelpDot
        tip={t('compoundJoin.hint') + '\n' + t('compoundJoin.boundaryHint')}
      /><span class="grow"></span><button
        type="button"
        class="btn ghost sm"
        data-join-reset
        disabled={readOnly || !steps.length}
        title={t('compoundJoin.resetHint')}
        onclick={() => {
          if (!readOnly) steps = []
        }}><RotateCcw size={12} />{t('compoundJoin.reset')}</button
      >
    </div>
    <span class="small muted unit-counts" data-join-unit-counts
      >{t('compoundJoin.units', {
        left: result.initialUnits.left.length,
        right: result.initialUnits.right.length
      })}</span
    >
    <div class="join-steps">
      {#each steps as step, i (step.id)}
        {@const trace = result.trace[i]}
        {#if step.kind === 'sca' && steps[i - 1]?.kind !== 'sca'}<div
            class="row join-heading"
            data-join-whole-phase
          >
            <strong>{t('compoundWholeRules.phase')}</strong><HelpDot
              tip={t('compoundWholeRules.hint')}
            />
          </div>{/if}
        <article class="join-step" data-join-step={step.id}>
          <div class="step-controls">
            <span class="badge number">{i + 1}</span>
            <select
              class="select operation"
              data-join-kind
              value={step.kind}
              aria-label={t('compoundJoin.operation')}
              disabled={readOnly}
              onchange={(event) => kindChanged(i, event.currentTarget.value as Kind)}
              >{#each kinds as kind (kind)}<option value={kind} disabled={kind === 'none'}
                  >{kind === 'sca'
                    ? t('compoundWholeRules.operation')
                    : t(`compoundJoin.${names[kind]}`)}</option
                >{/each}</select
            >
            {#if step.kind === 'drop-left' || step.kind === 'drop-right'}
              <label class="number-field"
                ><span>{t('compoundJoin.count')}</span><input
                  class="input"
                  type="number"
                  min="1"
                  step="1"
                  data-join-count
                  disabled={readOnly}
                  bind:value={step.count}
                /></label
              >
              <label class="number-field"
                ><span>{t('compoundJoin.times')}</span><input
                  class="input"
                  type="number"
                  min="1"
                  step="1"
                  data-join-times
                  disabled={readOnly}
                  bind:value={step.times}
                /></label
              >
            {:else if step.kind === 'insert'}
              <select
                class="select side"
                data-join-side
                aria-label={t('compoundJoin.location')}
                disabled={readOnly}
                bind:value={step.side}
                ><option value="left">{t('compoundJoin.left')}</option><option value="right"
                  >{t('compoundJoin.right')}</option
                ></select
              >
              <input
                class="input data step-text"
                data-join-text
                aria-label={t('compoundJoin.text')}
                placeholder={t('compoundJoin.text')}
                disabled={readOnly}
                bind:value={step.text}
              />
            {:else if step.kind === 'separator'}
              <input
                class="input data step-text"
                data-join-text
                aria-label={t('compoundJoin.separatorText')}
                placeholder={t('compoundJoin.separatorText')}
                disabled={readOnly}
                bind:value={step.text}
              />
              <button
                type="button"
                class="btn ghost sm"
                data-join-none
                disabled={readOnly}
                onclick={() => {
                  if (!readOnly && step.kind === 'separator') step.text = ''
                }}>{t('compoundJoin.none')}</button
              >
            {:else if step.kind === 'adjust'}
              <select
                class="select side"
                data-join-scope
                aria-label={t('compoundJoin.scope')}
                disabled={readOnly}
                bind:value={step.side}
                ><option value="left">{t('compoundJoin.targetLeft')}</option><option value="right"
                  >{t('compoundJoin.targetRight')}</option
                ></select
              >
            {:else if step.kind === 'sca'}
              <select
                class="select step-text"
                data-join-rules
                aria-label={t('compoundWholeRules.ruleSet')}
                disabled={readOnly}
                bind:value={step.ruleSetId}
              >
                <option value={null}>{t('compoundWholeRules.none')}</option>
                {#each ruleSets as ruleSet (ruleSet.id)}<option value={ruleSet.id}
                    >{ruleSet.name}</option
                  >{/each}
              </select>
            {/if}
            <span class="grow"></span>
            <div class="step-buttons">
              <button
                type="button"
                class="btn ghost icon sm"
                data-join-up
                title={t('lexicon.moveUp')}
                aria-label={t('lexicon.moveUp')}
                disabled={readOnly ||
                  i === 0 ||
                  (step.kind === 'sca') !== (steps[i - 1]?.kind === 'sca')}
                onclick={() => move(i, -1)}><ChevronUp size={13} /></button
              >
              <button
                type="button"
                class="btn ghost icon sm"
                data-join-down
                title={t('lexicon.moveDown')}
                aria-label={t('lexicon.moveDown')}
                disabled={readOnly ||
                  i === steps.length - 1 ||
                  (step.kind === 'sca') !== (steps[i + 1]?.kind === 'sca')}
                onclick={() => move(i, 1)}><ChevronDown size={13} /></button
              >
              <button
                type="button"
                class="btn ghost icon sm danger"
                data-join-remove
                title={t('common.delete')}
                aria-label={t('common.delete')}
                disabled={readOnly}
                onclick={() => remove(i)}><X size={13} /></button
              >
            </div>
          </div>
          {#if step.kind === 'adjust'}
            <label class="adjust-editor">
              <span class="small"
                >{t('compoundJoin.adjustRules')}<HelpDot tip={t('compoundJoin.adjustHint')} /></span
              >
              <textarea
                class="input data"
                data-join-adjust
                rows="3"
                spellcheck="false"
                placeholder={t('compoundJoin.adjustPlaceholder')}
                disabled={readOnly}
                bind:value={step.text}
              ></textarea>
            </label>
          {/if}
          {#if trace}<div class="step-preview small" data-join-preview>
              <span class="muted">{t('compoundJoin.preview')}</span>{#if step.kind === 'sca'}<span
                  class="data piece">{trace.before.surface || '∅'}</span
                ><span>→</span><strong class="data piece" data-whole-rules-preview
                  >{trace.after.surface || '∅'}</strong
                >{:else}{@render statePreview(trace.after)}{/if}
            </div>
            {#if trace.removed.length}<span class="small muted removed"
                >{t('compoundJoin.removed', {
                  units: trace.removed.map(visible).join(' · ')
                })}</span
              >{/if}{#if trace.issue}<span class="small error" role="alert"
                >{issueText(trace.issue)}</span
              >{/if}
            {#each trace.diagnostics ?? [] as diagnostic, d (d)}
              <div class="small error adjustment-line" data-join-diagnostic role="alert">
                <code>{diagnostic.line}</code>
                <span
                  >{diagnostic.kind === 'rule'
                    ? ruleMsg(diagnostic.message ?? '')
                    : t('compoundJoin.unknownAdjust')}</span
                >
              </div>
            {/each}
            {#if !trace.issue}
              {#each trace.adjustments ?? [] as line, n (n)}<span
                  class="small muted adjustment-line"
                  data-join-adjustment>{traceLine(line)}</span
                >{/each}
            {/if}
          {/if}
        </article>
      {/each}
    </div>
  {/if}
  <div class="row add-row">
    <button
      type="button"
      class="btn sm"
      data-join-add
      disabled={readOnly || steps.length >= 100}
      onclick={add}><Plus size={13} />{t('compoundJoin.addStep')}</button
    >
  </div>
  {#if result.issue && !result.trace.some((trace) => trace.issue === result.issue)}<span
      class="small error"
      role="alert">{t(`compoundJoin.${result.issue}`)}</span
    >{/if}
  {#if steps.length}<div class="join-result small" data-join-result>
      <span class="muted">{t('compoundJoin.result')}</span>{@render statePreview(result)}
    </div>{/if}
</section>

<style>
  .join-editor {
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-inline-size: 0;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px;
  }
  .join-heading {
    gap: 5px;
    font-size: 12px;
  }
  .unit-counts {
    font-size: 11px;
  }
  .join-steps {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .join-step {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 7px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-inline-size: 0;
  }
  .step-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
  }
  .operation {
    inline-size: 158px;
    min-inline-size: 0;
  }
  .side {
    inline-size: 120px;
    min-inline-size: 0;
  }
  .step-text {
    flex: 1 1 110px;
    min-inline-size: 80px;
  }
  .number-field {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 11px;
    color: var(--text-2);
  }
  .number-field input {
    inline-size: 62px;
    min-inline-size: 0;
    padding-inline: 5px;
  }
  .step-buttons {
    display: inline-flex;
    gap: 1px;
    flex: none;
  }
  .step-preview,
  .join-result {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  .join-result {
    padding: 7px;
    background: var(--bg-sunken);
    border-radius: 5px;
  }
  .piece {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-inline-size: 100%;
  }
  .join-symbol {
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0 4px;
    min-inline-size: 15px;
    text-align: center;
    white-space: pre-wrap;
  }
  .error {
    color: var(--danger);
  }
  .removed {
    overflow-wrap: anywhere;
  }
  .adjust-editor {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .adjust-editor textarea {
    resize: vertical;
    min-block-size: 68px;
    inline-size: 100%;
  }
  .adjustment-line {
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-wrap: anywhere;
  }
  .add-row {
    gap: 6px;
    flex-wrap: wrap;
  }
  @media (max-width: 600px) {
    .operation {
      flex: 1 1 150px;
    }
    .join-editor {
      padding: 8px;
    }
    .step-buttons {
      margin-inline-start: auto;
    }
    .side {
      flex: 1 1 110px;
    }
  }
</style>
