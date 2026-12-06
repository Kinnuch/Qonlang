<script lang="ts">
  import type { Lexeme, Project } from '$lib/core/model'
  import { paradigmInLanguage } from '$lib/core/paradigmBindings'
  import { posDefaultParadigmIds } from '$lib/core/pos'
  import { preserveFormAssociations } from '$lib/core/paradigmForms'
  import {
    orderedLexemeParadigms,
    paradigmsFor,
    paradigmDisplayKey,
    type LexemeParadigm
  } from '$lib/engine/morph'
  import { projectState } from '$lib/state/project.svelte'
  import { pickText, t } from '$lib/i18n/index.svelte'
  import { sortable } from './sortable.svelte'
  import HelpDot from './HelpDot.svelte'
  import { GripVertical, ChevronUp, ChevronDown, X } from '@lucide/svelte'
  let {
    project,
    word,
    onchange,
    onbindings
  }: {
    project: Project
    word: Lexeme
    onchange: () => void
    onbindings: () => void
  } = $props()
  const writable = $derived(projectState.project === project && !projectState.readOnly)
  const rows = $derived(orderedLexemeParadigms(project, word))
  const available = $derived(
    project.paradigms.filter((p) => !p.appliesToAll && paradigmInLanguage(p, word.languageId))
  )
  const defaults = $derived(
    posDefaultParadigmIds(project, word.posId).filter((id) => available.some((p) => p.id === id))
  )
  const name = (id: string): string =>
    pickText(
      project.paradigms.find((p) => p.id === id)?.name ?? {},
      project.settings.glossLanguages
    )
  const byPos = $derived(
    defaults.length
      ? t('lexicon.paradigmByPosNamed', { name: defaults.map(name).join(' / ') })
      : t('lexicon.paradigmByPos')
  )
  const key = (lp: LexemeParadigm): string => paradigmDisplayKey(lp.paradigm.id, lp.variantId)
  function reorder(from: number, to: number): void {
    if (!writable || from < 0 || to < 0 || from >= rows.length || to >= rows.length || from === to)
      return
    const next = rows.map(key)
    next.splice(to, 0, next.splice(from, 1)[0])
    word.paradigmOrder = next
    onchange()
  }
  function materialize(): void {
    const canonical = paradigmsFor(project, word)
    word.paradigmId = canonical[0]?.paradigm.id ?? null
    word.paradigmVariantId = canonical[0]?.variantId ?? null
    word.extraParadigms = canonical
      .slice(1)
      .map((lp) => ({ paradigmId: lp.paradigm.id, variantId: lp.variantId }))
  }
  function change(lp: LexemeParadigm | null, value: string, variant = false): void {
    if (!writable) return
    const oldKey = lp ? key(lp) : ''
    preserveFormAssociations(project, [word], () => {
      if (!lp || lp.primary) {
        if (variant) word.paradigmVariantId = value || null
        else {
          word.paradigmId = value || null
          word.paradigmVariantId = null
        }
      } else {
        let extra = word.extraParadigms?.find(
          (p) => paradigmDisplayKey(p.paradigmId, p.variantId) === oldKey
        )
        if (!extra) {
          materialize()
          extra = word.extraParadigms?.find(
            (p) => paradigmDisplayKey(p.paradigmId, p.variantId) === oldKey
          )
        }
        if (!extra) return
        if (variant) extra.variantId = value || null
        else {
          extra.paradigmId = value
          extra.variantId = null
        }
      }
    })
    const canonical = paradigmsFor(project, word)
    const changed = lp?.primary
      ? canonical.find((p) => p.primary)
      : canonical.find(
          (p) =>
            p.paradigm.id === (variant ? lp?.paradigm.id : value) &&
            p.variantId === (variant ? value || null : null)
        )
    if (word.paradigmOrder && changed)
      word.paradigmOrder = word.paradigmOrder.map((id) => (id === oldKey ? key(changed) : id))
    onbindings()
  }
  function remove(lp: LexemeParadigm): void {
    if (!writable || lp.primary) return
    const id = key(lp)
    preserveFormAssociations(project, [word], () => {
      materialize()
      word.extraParadigms = word.extraParadigms?.filter(
        (p) => paradigmDisplayKey(p.paradigmId, p.variantId) !== id
      )
      if (!word.extraParadigms?.length) delete word.extraParadigms
    })
    word.paradigmOrder = word.paradigmOrder?.filter((value) => value !== id)
    onbindings()
  }
</script>

{#snippet options()}
  {#each available as p (p.id)}<option value={p.id}>{name(p.id)}</option>{/each}
{/snippet}
<div class="assignments" data-lexeme-paradigms>
  <div class="row small muted">
    {t('paradigmTools.assignments')}<HelpDot tip={t('paradigmTools.orderHint')} />
  </div>
  {#if !rows.some((lp) => lp.primary)}
    <select
      class="select"
      data-paradigm-mode
      value={word.paradigmId ?? ''}
      disabled={!writable}
      onchange={(e) => change(null, e.currentTarget.value)}
    >
      <option value="">{byPos}</option>{@render options()}
    </select>
  {/if}
  {#each rows as lp, i (key(lp))}
    {@const extra = word.extraParadigms?.some(
      (p) => paradigmDisplayKey(p.paradigmId, p.variantId) === key(lp)
    )}
    <div
      class="row assignment"
      data-paradigm-row={key(lp)}
      data-paradigm-id={lp.paradigm.id}
      data-variant-id={lp.variantId ?? ''}
      {...sortable('lexeme-paradigms:' + word.id, i, reorder)}
    >
      <span class="grip" title={t('paradigmTools.orderHint')}><GripVertical size={14} /></span>
      <select
        class="select"
        data-paradigm-choice
        title={name(lp.paradigm.id)}
        disabled={!writable}
        value={lp.primary
          ? available.some((p) => p.id === word.paradigmId)
            ? word.paradigmId
            : ''
          : lp.paradigm.id}
        onchange={(e) => change(lp, e.currentTarget.value)}
      >
        {#if lp.primary}<option value="">{byPos}</option>{/if}{@render options()}
      </select>
      {#if lp.paradigm.variants.length}
        <select
          class="select variant"
          data-paradigm-variant
          disabled={!writable}
          value={lp.variantId ?? ''}
          title={lp.paradigm.variants.find((v) => v.id === lp.variantId)?.name ??
            lp.paradigm.baseVariantName ??
            t('paradigms.variantBase')}
          onchange={(e) => change(lp, e.currentTarget.value, true)}
        >
          <option value=""
            >{lp.paradigm.baseVariantName?.trim() || t('paradigms.variantBase')}</option
          >
          {#each lp.paradigm.variants as v (v.id)}<option value={v.id}>{v.name}</option>{/each}
        </select>
      {/if}
      {#if !lp.primary && !extra}<span class="inherited small" title={t('paradigmTools.inherited')}
          >↳</span
        >{/if}
      <button
        type="button"
        class="btn ghost icon sm"
        data-paradigm-up
        disabled={!writable || i === 0}
        aria-label={t('lexicon.moveUp')}
        title={t('lexicon.moveUp')}
        onclick={() => reorder(i, i - 1)}><ChevronUp size={12} /></button
      >
      <button
        type="button"
        class="btn ghost icon sm"
        data-paradigm-down
        disabled={!writable || i === rows.length - 1}
        aria-label={t('lexicon.moveDown')}
        title={t('lexicon.moveDown')}
        onclick={() => reorder(i, i + 1)}><ChevronDown size={12} /></button
      >
      {#if !lp.primary}<button
          type="button"
          class="btn ghost icon sm"
          data-paradigm-remove
          disabled={!writable}
          aria-label={t('lexicon.removeParadigm')}
          title={t('lexicon.removeParadigm')}
          onclick={() => remove(lp)}><X size={13} /></button
        >{/if}
    </div>
  {/each}
</div>

<style>
  .assignments {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .assignment {
    min-width: 0;
    gap: 3px;
  }
  .assignment .select {
    min-width: 0;
    flex: 1;
    width: 0;
  }
  .assignment .variant {
    flex: 0.8;
  }
  .assignment button,
  .grip,
  .inherited {
    flex: none;
  }
  .grip,
  .inherited {
    color: var(--text-3);
  }
</style>
