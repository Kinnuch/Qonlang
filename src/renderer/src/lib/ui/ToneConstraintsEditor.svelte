<script lang="ts">
  import { ArrowUp, ArrowDown, Plus, X } from '@lucide/svelte'
  import { newId } from '$lib/core/factory'
  import type { ToneConstraint } from '$lib/core/toneModel'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'

  let {
    value,
    onchange,
    disabled = false
  }: {
    value: ToneConstraint[]
    onchange: (rows: ToneConstraint[]) => void
    disabled?: boolean
  } = $props()

  const kinds = ['initial-low', 'max-high', 'require-high', 'high-run', 'join-highs'] as const
  const triggers = [
    'always',
    'nucleus-initial',
    'nucleus-noninitial',
    'has-nucleus',
    'no-nucleus'
  ] as const
  function update(id: string, changes: Partial<ToneConstraint>): void {
    if (!disabled) onchange(value.map((row) => (row.id === id ? { ...row, ...changes } : row)))
  }
  function move(at: number, direction: number): void {
    const target = at + direction
    if (disabled || target < 0 || target >= value.length) return
    const next = [...value]
    const [row] = next.splice(at, 1)
    next.splice(target, 0, row)
    onchange(next)
  }
  function add(): void {
    if (!disabled)
      onchange([
        ...value,
        { id: newId(), name: '', enabled: true, kind: 'initial-low', trigger: 'nucleus-noninitial' }
      ])
  }
  function changeKind(row: ToneConstraint, kind: ToneConstraint['kind']): void {
    const defaultTrigger = (k: ToneConstraint['kind']): NonNullable<ToneConstraint['trigger']> =>
      k === 'initial-low' ? 'nucleus-noninitial' : 'always'
    const trigger =
      (row.trigger ?? 'always') === defaultTrigger(row.kind) ? defaultTrigger(kind) : row.trigger
    update(row.id, { kind, trigger })
  }
  function changeNumber(
    row: ToneConstraint,
    key: 'minUnits' | 'maxUnits' | 'count',
    input: HTMLInputElement
  ): void {
    if (!input.reportValidity()) return
    update(row.id, { [key]: input.value === '' ? undefined : input.valueAsNumber })
  }
</script>

<section class="constraints" data-tone-constraints>
  <div class="row">
    <h4>{t('toneConstraints.title')}</h4>
    <HelpDot tip={t('toneConstraints.help')} />
    <span class="grow"></span>
    <button class="btn sm" data-tone-constraint-add {disabled} onclick={add}
      ><Plus size={13} />{t('toneConstraints.add')}</button
    >
  </div>
  {#each value as row, i (row.id)}
    <fieldset
      class="card constraint"
      {disabled}
      data-tone-constraint={row.id}
      aria-label={row.name || t(`toneConstraints.${row.kind}`)}
    >
      <div class="row">
        <input
          type="checkbox"
          checked={row.enabled}
          aria-label={t('toneConstraints.enabled')}
          title={t('toneConstraints.enabled')}
          onchange={(e) => update(row.id, { enabled: e.currentTarget.checked })}
        />
        <input
          class="input grow name"
          aria-label={t('common.name')}
          placeholder={t('common.name')}
          value={row.name}
          oninput={(e) => update(row.id, { name: e.currentTarget.value })}
        />
        <button
          class="btn ghost sm icon"
          disabled={disabled || i === 0}
          aria-label={t('lexicon.moveUp')}
          title={t('lexicon.moveUp')}
          onclick={() => move(i, -1)}><ArrowUp size={14} /></button
        >
        <button
          class="btn ghost sm icon"
          disabled={disabled || i === value.length - 1}
          aria-label={t('lexicon.moveDown')}
          title={t('lexicon.moveDown')}
          onclick={() => move(i, 1)}><ArrowDown size={14} /></button
        >
        <button
          class="btn ghost sm icon"
          aria-label={t('common.delete')}
          title={t('common.delete')}
          onclick={() => {
            if (!disabled) onchange(value.filter((item) => item.id !== row.id))
          }}><X size={14} /></button
        >
      </div>
      <div class="fields">
        <label
          >{t('toneConstraints.rule')}<select
            class="select"
            data-tone-constraint-kind
            value={row.kind}
            onchange={(e) => changeKind(row, e.currentTarget.value as ToneConstraint['kind'])}
          >
            {#each kinds as kind (kind)}<option value={kind}>{t(`toneConstraints.${kind}`)}</option
              >{/each}
          </select></label
        >
        <label
          >{t('toneConstraints.trigger')}<select
            class="select"
            data-tone-constraint-trigger
            value={row.trigger ?? 'always'}
            onchange={(e) =>
              update(row.id, { trigger: e.currentTarget.value as ToneConstraint['trigger'] })}
          >
            {#each triggers as trigger (trigger)}<option value={trigger}
                >{t(`toneConstraints.${trigger}`)}</option
              >{/each}
          </select></label
        >
        <label
          >{t('toneConstraints.min')}<input
            class="input"
            type="number"
            min="1"
            max={row.maxUnits ?? 512}
            value={row.minUnits ?? ''}
            onchange={(e) => changeNumber(row, 'minUnits', e.currentTarget)}
          /></label
        >
        <label
          >{t('toneConstraints.max')}<input
            class="input"
            type="number"
            min={row.minUnits ?? 1}
            max="512"
            value={row.maxUnits ?? ''}
            onchange={(e) => changeNumber(row, 'maxUnits', e.currentTarget)}
          /></label
        >
        {#if row.kind === 'max-high' || row.kind === 'high-run'}
          <label
            >{t(row.kind === 'max-high' ? 'toneConstraints.limit' : 'toneConstraints.run')}<input
              class="input"
              type="number"
              min="1"
              max="512"
              value={row.count ?? 1}
              onchange={(e) => changeNumber(row, 'count', e.currentTarget)}
            /></label
          >
        {/if}
        {#if row.kind !== 'initial-low' && row.kind !== 'join-highs'}
          <label
            >{t('toneConstraints.side')}<select
              class="select"
              value={row.side ?? 'last'}
              onchange={(e) =>
                update(row.id, { side: e.currentTarget.value as ToneConstraint['side'] })}
            >
              <option value="first">{t('toneConstraints.first')}</option><option value="last"
                >{t('toneConstraints.last')}</option
              >
            </select></label
          >
        {/if}
      </div>
    </fieldset>
  {/each}
</section>

<style>
  .constraints,
  .constraint {
    display: grid;
    gap: 8px;
    min-inline-size: 0;
  }
  h4,
  fieldset {
    margin: 0;
  }
  .constraint {
    padding: 10px;
  }
  .name {
    min-inline-size: 0;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    gap: 8px;
  }
  .fields label {
    display: grid;
    gap: 3px;
    color: var(--text-2);
    font-size: 12px;
    min-inline-size: 0;
  }
  .fields :is(select, input) {
    inline-size: 100%;
    min-inline-size: 0;
  }
</style>
