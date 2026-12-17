<script lang="ts">
  import { untrack } from 'svelte'
  import SettingItem from './SettingItem.svelte'
  import { ArrowUp, ArrowDown } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import type { AffixSearchKind } from '$lib/core/model'
  import { AFFIX_SEARCH_KINDS, affixPriority } from '$lib/engine/gloss/affixPriority'
  import { projectState } from '$lib/state/project.svelte'
  import HelpDot from './HelpDot.svelte'

  const uid = $props.id()
  const project = $derived(projectState.project)
  let languageId = $derived(
    projectState.currentLanguageId ??
      project?.settings.defaultLanguageId ??
      project?.languages[0]?.id
  )
  const language = $derived(project?.languages.find((item) => item.id === languageId))
  // 切换语言时，比较的始终是同一个语言在进入设置时和现在的顺序。
  const initial = untrack(
    () =>
      new Map(project?.languages.map((item) => [item.id, affixPriority(item).join(',')] as const))
  )
  function summary(value: string | number | boolean): string {
    return value
      ? String(value)
          .split(',')
          .map((kind) => t(`morphemes.types.${kind}`))
          .join(' → ')
      : t('analysisBudget.automatic')
  }
  const entryOrder = $derived(affixPriority(language))
  const displayed = $derived([
    ...entryOrder,
    ...AFFIX_SEARCH_KINDS.filter((kind) => !entryOrder.includes(kind))
  ])
  function save(order: AffixSearchKind[]): void {
    if (!language || projectState.readOnly) return
    if (order.length) language.analysisAffixPriority = order
    else delete language.analysisAffixPriority
    projectState.touch()
  }
  function move(index: number, by: number): void {
    const next = [...entryOrder]
    const [kind] = next.splice(index, 1)
    next.splice(index + by, 0, kind)
    save(next)
  }
</script>

{#if project && language}
  <SettingItem
    id="analysis-affixes"
    label={t('analysisBudget.affixPriority')}
    value={entryOrder.join(',')}
    before={initial.get(language.id) ?? ''}
    format={summary}
    keywords={AFFIX_SEARCH_KINDS.map((kind) => t(`morphemes.types.${kind}`)).join(' ')}
  >
    <fieldset class="affixes" data-affix-priority>
      <legend
        >{t('analysisBudget.affixPriority')}
        <HelpDot tip={t('analysisBudget.affixPriorityHint')} /></legend
      >
      <label class="language" for={uid}
        >{t('languages.title')}
        <select id={uid} class="select" bind:value={languageId}>
          {#each project.languages as item (item.id)}<option value={item.id}>{item.name}</option
            >{/each}
        </select>
      </label>
      {#each displayed as kind (kind)}
        {@const index = entryOrder.indexOf(kind)}
        <div class="priority-row" data-affix-priority-row={kind}>
          <label>
            <input
              type="checkbox"
              checked={index >= 0}
              disabled={projectState.readOnly}
              onchange={(event) =>
                save(
                  event.currentTarget.checked
                    ? [...entryOrder, kind]
                    : entryOrder.filter((x) => x !== kind)
                )}
            />
            {t(`morphemes.types.${kind}`)}
          </label>
          {#if index >= 0}
            <button
              class="btn sm ghost icon"
              disabled={projectState.readOnly || index === 0}
              title={t('analysisBudget.affixEarlier')}
              aria-label={t('analysisBudget.affixEarlier') + ' · ' + t(`morphemes.types.${kind}`)}
              onclick={() => move(index, -1)}><ArrowUp size={14} /></button
            >
            <button
              class="btn sm ghost icon"
              disabled={projectState.readOnly || index === entryOrder.length - 1}
              title={t('analysisBudget.affixLater')}
              aria-label={t('analysisBudget.affixLater') + ' · ' + t(`morphemes.types.${kind}`)}
              onclick={() => move(index, 1)}><ArrowDown size={14} /></button
            >
          {/if}
        </div>
      {/each}
    </fieldset>
  </SettingItem>
{/if}

<style>
  .affixes {
    border: 0;
    border-block-start: 1px solid var(--border);
    margin: 0;
    min-inline-size: 0;
    padding: 8px 0;
  }
  legend {
    color: var(--text);
    font-weight: 600;
  }
  .language,
  .priority-row,
  .priority-row label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .language {
    margin-block-end: 5px;
  }
  .language select {
    max-width: 220px;
    min-inline-size: 0;
    flex: 1;
  }
  .priority-row {
    min-height: 29px;
  }
  .priority-row label {
    flex: 1;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
</style>
