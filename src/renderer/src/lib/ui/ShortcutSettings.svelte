<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte'
  import SettingItem from './SettingItem.svelte'
  import { settingsLayout } from './settingsLayout'
  import { Keyboard, Plus, X, RotateCcw } from '@lucide/svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { platform } from '$lib/platform'
  import { actionLabel, setShortcutCapture, shortcutMac } from '$lib/state/shortcuts.svelte'
  import {
    SHORTCUT_ACTIONS,
    shortcutBindings as bindings,
    eventShortcut,
    formatShortcut,
    normalizeShortcuts,
    normalizeShortcut,
    reservedShortcut,
    resolvedShortcut,
    shortcutConflicts,
    type ShortcutAction,
    type ShortcutOverrides,
    type ShortcutScope
  } from '../../../../shared/shortcuts'
  import HelpDot from './HelpDot.svelte'

  const layout = settingsLayout()
  const statuses = ['all', 'assigned', 'custom', 'unassigned'] as const
  type Status = (typeof statuses)[number]
  const memo = ui.memo<{ shortcutQuery: string; shortcutScope: string; shortcutStatus: Status }>(
    'settings'
  )
  let query = $state(layout.compact ? '' : (memo.shortcutQuery ?? '')),
    scope = $state(layout.compact ? '' : (memo.shortcutScope ?? '')),
    status = $state<Status>(layout.compact ? 'all' : (memo.shortcutStatus ?? 'all')),
    editing = $state<{ id: ShortcutAction; index: number | null } | null>(null),
    draft = $state(''),
    error = $state(''),
    saving = $state(false)
  const scopes: ShortcutScope[] = [
    'global',
    'project',
    'records',
    'list',
    'gallery',
    'glyph',
    'docs'
  ]
  const config = $derived(normalizeShortcuts(ui.prefs.shortcuts, shortcutMac()))
  const initial = untrack(() => config)
  const shortcutBindings = (id: ShortcutAction): readonly string[] => bindings(id, config)
  const formatKeys = (keys: readonly string[]): string =>
    keys.map((key) => formatShortcut(key, shortcutMac())).join(' / ')
  const scopeName = (action: (typeof SHORTCUT_ACTIONS)[number]): string =>
    t(`shortcuts.scopes.${action.scope}`) +
    (action.id === 'undo' || action.id === 'redo' ? ' / ' + t('shortcuts.scopes.glyph') : '')
  const words = $derived(query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean))
  $effect(() => {
    if (!layout.compact)
      Object.assign(memo, { shortcutQuery: query, shortcutScope: scope, shortcutStatus: status })
  })
  // 录制时只更新拟采用的按键，避免未保存的草稿改变筛选结果。
  function proposal(id: ShortcutAction, keys: readonly string[]): string {
    if (editing?.id !== id || !draft) return formatKeys(keys)
    const next = [...keys]
    next[editing.index ?? keys.length] = draft
    return formatKeys(next)
  }
  const filtered = $derived(
    SHORTCUT_ACTIONS.filter((action) => {
      const assigned = (config[action.id] ?? action.keys).length > 0
      if (status === 'unassigned' && assigned) return false
      if (status === 'assigned' && !assigned) return false
      if (status === 'custom' && (!assigned || !Object.hasOwn(config, action.id))) return false
      if (
        scope &&
        action.scope !== scope &&
        !(scope === 'glyph' && (action.id === 'undo' || action.id === 'redo'))
      )
        return false
      if (!words.length) return true
      const text = [
        actionLabel(action.id),
        scopeName(action),
        formatKeys(shortcutBindings(action.id))
      ]
        .join(' ')
        .toLocaleLowerCase()
      return words.every((word) => text.includes(word))
    })
  )
  // 换项、筛选、收起检视器时结束录制，避免下一次按键落到已经隐藏的输入框。
  $effect(() => {
    if (!editing) return
    const id = editing.id
    if (
      !filtered.some((a) => a.id === id) ||
      (!layout.compact &&
        (layout.selected !== 'shortcut-' + id || !ui.inspectorOpen || ui.syntaxOpen))
    )
      cancel()
  })
  onDestroy(() => setShortcutCapture(false))
  function cancel(): void {
    editing = null
    draft = ''
    error = ''
    setShortcutCapture(false)
  }
  async function start(id: ShortcutAction, index: number | null): Promise<void> {
    editing = { id, index }
    draft = ''
    error = ''
    setShortcutCapture(true)
    await tick()
    document.querySelector<HTMLInputElement>('[data-shortcut-recorder]')?.focus()
  }
  function record(event: KeyboardEvent): void {
    if (event.key === 'Tab') {
      setShortcutCapture(false)
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.key === 'Escape') {
      cancel()
      return
    }
    const chord = eventShortcut(event)
    if (!chord) return
    draft = !(event.ctrlKey && event.metaKey)
      ? chord.replace(shortcutMac() ? /^Meta\+/ : /^Ctrl\+/, 'Mod+')
      : chord
    error = ''
  }
  function problem(
    id: ShortcutAction,
    chord: string,
    next: ShortcutOverrides = config,
    index: number | null = null
  ): string {
    if (!normalizeShortcut(chord)) return t('shortcuts.invalid')
    if (reservedShortcut(chord, shortcutMac())) return t('shortcuts.reserved')
    const conflict = shortcutConflicts(id, chord, next, shortcutMac())
    if (conflict.length)
      return t('shortcuts.conflict', { actions: conflict.map(actionLabel).join('、') })
    const duplicate = shortcutBindings(id).some(
      (key, i) =>
        i !== index &&
        resolvedShortcut(key, shortcutMac()) === resolvedShortcut(chord, shortcutMac())
    )
    if (duplicate) return t('shortcuts.duplicate')
    return ''
  }
  const draftError = $derived(
    editing && draft ? problem(editing.id, draft, config, editing.index) : ''
  )
  async function persist(next: ShortcutOverrides): Promise<void> {
    const previous = ui.prefs.shortcuts
    saving = true
    ui.prefs.shortcuts = next
    try {
      await ui.savePrefs()
      editing = null
      draft = ''
      error = ''
      setShortcutCapture(false)
    } catch {
      ui.prefs.shortcuts = previous
      error = t('shortcuts.saveFailed')
    } finally {
      saving = false
    }
  }
  async function save(): Promise<void> {
    if (!editing || !draft || draftError) return
    const keys = [...shortcutBindings(editing.id)]
    if (editing.index === null) keys.push(draft)
    else keys[editing.index] = draft
    await persist({ ...config, [editing.id]: keys })
  }
  function clear(id: ShortcutAction): void {
    cancel()
    void persist({ ...config, [id]: [] })
  }
  function remove(id: ShortcutAction, index: number): void {
    cancel()
    void persist({ ...config, [id]: shortcutBindings(id).filter((_, i) => i !== index) })
  }
  function restore(id: ShortcutAction): void {
    cancel()
    const next = { ...config }
    delete next[id]
    const defaults = SHORTCUT_ACTIONS.find((action) => action.id === id)!.keys
    for (const key of defaults) {
      const conflict = shortcutConflicts(id, key, next, shortcutMac())
      if (conflict.length) {
        error = t('shortcuts.conflict', { actions: conflict.map(actionLabel).join('、') })
        return
      }
    }
    void persist(next)
  }
  async function restoreAll(): Promise<void> {
    cancel()
    if (await ui.confirm(t('shortcuts.restoreAll'), t('shortcuts.restoreBody'))) await persist({})
  }
</script>

{#snippet resetButton()}
  <button
    type="button"
    class="btn ghost sm"
    data-shortcut-restore-all
    disabled={saving}
    onclick={restoreAll}><RotateCcw size={14} />{t('shortcuts.restoreAll')}</button
  >
{/snippet}

<section class="card shortcut-settings" data-shortcut-settings>
  <div class="row heading">
    <h3 class="grow">
      <Keyboard size={16} />{t('shortcuts.title')}<HelpDot tip={t('shortcuts.hint')} />
    </h3>
    {#if layout.compact}{@render resetButton()}{/if}
  </div>
  <div class="row filters">
    <input
      class="input grow"
      data-shortcuts-search
      placeholder={t('shortcuts.search')}
      aria-label={t('shortcuts.search')}
      bind:value={query}
    />
    <select class="select" data-shortcut-scope aria-label={t('shortcuts.scope')} bind:value={scope}
      ><option value="">{t('shortcuts.allScopes')}</option>{#each scopes as value (value)}<option
          {value}>{t(`shortcuts.scopes.${value}`)}</option
        >{/each}</select
    >
  </div>
  <div class="row wrap" data-shortcut-filters>
    {#each statuses as item (item)}
      <button
        class="btn sm filter-chip"
        class:active={status === item}
        aria-pressed={status === item}
        data-shortcut-filter={item}
        onclick={() => {
          if (!saving) {
            cancel()
            status = item
          }
        }}
        disabled={saving}>{t(`shortcutStatus.${item}`)}</button
      >
    {/each}
  </div>
  {#if error}<p class="small warn" role="status">{error}</p>{/if}
  <div class="shortcut-rows" class:settings-grid={!layout.compact}>
    {#each filtered as action (action.id)}
      {@const keys = shortcutBindings(action.id)}
      {@const unavailable = 'desktop' in action && action.desktop && platform.kind !== 'electron'}
      <SettingItem
        id={'shortcut-' + action.id}
        label={actionLabel(action.id) + ' · ' + scopeName(action)}
        keywords={formatKeys(keys)}
        before={formatKeys(bindings(action.id, initial))}
        value={proposal(action.id, keys)}
        format={(value) => String(value) || t('shortcuts.unbound')}
      >
        {#snippet preview(value)}
          {#if value}
            <div class="preview-keys">
              {#each String(value).split(' / ') as key, index (index)}
                <kbd>{key}</kbd>
              {/each}
            </div>
          {:else}<span class="small muted">{t('shortcuts.unbound')}</span>{/if}
        {/snippet}
        <div
          class="shortcut-row"
          class:in-detail={!layout.compact}
          data-shortcut-action={action.id}
        >
          <div class="label" data-shortcut-label>
            <strong>{actionLabel(action.id)}</strong>
            <span class="small muted">{layout.compact ? '' : '· '}{scopeName(action)}</span>
          </div>
          {#if unavailable}<span class="small muted">{t('shortcuts.desktopOnly')}</span>{/if}
          <div class="bindings">
            {#each keys as key, index (index)}<span
                class="key"
                class:conflicting={shortcutConflicts(action.id, key, config, shortcutMac()).length >
                  0}
              >
                <button
                  type="button"
                  class="key-label"
                  data-shortcut-change={index}
                  title={t('shortcuts.change')}
                  disabled={saving || unavailable}
                  onclick={() => start(action.id, index)}
                  ><kbd>{formatShortcut(key, shortcutMac())}</kbd></button
                >
                <button
                  type="button"
                  class="key-remove"
                  data-shortcut-remove={index}
                  aria-label={t('shortcuts.remove')}
                  disabled={saving || unavailable}
                  onclick={() => remove(action.id, index)}><X size={12} /></button
                >
              </span>{:else}<span class="small muted">{t('shortcuts.unbound')}</span>{/each}
            <button
              type="button"
              class="btn ghost icon sm"
              data-shortcut-add
              aria-label={t('shortcuts.add')}
              title={t('shortcuts.add')}
              disabled={saving || unavailable || keys.length >= 8}
              onclick={() => start(action.id, null)}><Plus size={14} /></button
            >
          </div>
          <div class="row row-tools">
            <button
              type="button"
              class="btn ghost sm"
              data-shortcut-clear
              disabled={saving || unavailable}
              onclick={() => clear(action.id)}>{t('shortcuts.clear')}</button
            ><button
              type="button"
              class="btn ghost sm"
              data-shortcut-restore
              disabled={saving}
              onclick={() => restore(action.id)}>{t('shortcuts.restore')}</button
            >
          </div>
          {#if editing?.id === action.id}<div class="recording">
              <input
                class="input recorder"
                data-shortcut-recorder
                readonly
                value={draft ? formatShortcut(draft, shortcutMac()) : t('shortcuts.press')}
                aria-label={t('shortcuts.press')}
                onkeydown={record}
                onfocus={() => setShortcutCapture(true)}
                onblur={() => setShortcutCapture(false)}
              />
              <button
                type="button"
                class="btn primary sm"
                data-shortcut-apply
                disabled={!draft || !!draftError || saving}
                onclick={save}>{t('common.save')}</button
              ><button type="button" class="btn sm" data-shortcut-cancel onclick={cancel}
                >{t('common.cancel')}</button
              >
              {#if draftError}<span class="small warn" role="status" data-shortcut-error
                  >{draftError}</span
                >{/if}
            </div>{/if}
        </div>
      </SettingItem>
    {:else}<p class="small muted">{t('shortcuts.empty')}</p>{/each}
    {#if !layout.compact}
      <SettingItem id="shortcut-reset-all" label={t('shortcuts.restoreAll')}>
        <p class="small muted">{t('shortcuts.restoreBody')}</p>
        {@render resetButton()}
      </SettingItem>
    {/if}
  </div>
</section>

<style>
  .preview-keys {
    max-inline-size: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    min-inline-size: 0;
  }
  .preview-keys kbd {
    display: block;
    font: 12px var(--font-mono);
    padding: 3px 5px;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
    color: var(--text);
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .shortcut-rows.settings-grid {
    margin-block-start: 10px;
  }
  .filters select {
    min-inline-size: 0;
    inline-size: auto;
    max-inline-size: 100%;
  }
  [data-shortcut-filters] {
    flex-wrap: wrap;
  }
  .filter-chip {
    border-radius: 999px;
  }
  .filter-chip.active {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }
  .shortcut-settings {
    padding: 14px 16px;
    min-width: 0;
  }
  .heading,
  .filters {
    flex-wrap: wrap;
    gap: 8px;
  }
  .heading h3 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
  }
  .filters {
    margin-block: 12px;
  }
  .filters .input {
    min-width: 160px;
  }
  .shortcut-row {
    display: grid;
    grid-template-columns: minmax(150px, 1fr) minmax(180px, 1.5fr) auto;
    gap: 8px 12px;
    padding-block: 10px;
    border-block-start: 1px solid var(--border);
    align-items: center;
  }
  .label {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .bindings {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .key {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--border-strong);
    border-radius: 5px;
    background: var(--bg-sunken);
  }
  .key button {
    background: transparent;
    color: var(--text);
    border: 0;
    cursor: pointer;
  }
  .key-label {
    padding: 4px 6px;
  }
  .key-remove {
    display: flex;
    padding: 5px;
  }
  .conflicting {
    border-color: var(--warn);
  }
  .recording {
    grid-column: 1/-1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .recorder {
    flex: 1;
    min-width: 180px;
    caret-color: transparent;
  }
  .warn {
    color: var(--warn);
  }
  .row-tools {
    gap: 4px;
    justify-content: flex-end;
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (max-width: 1100px) {
    .shortcut-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .bindings {
      grid-row: 2;
      grid-column: 1/-1;
    }
    .recording {
      grid-row: 3;
    }
    .row-tools {
      grid-column: 2;
      grid-row: 1;
    }
  }
  .shortcut-row.in-detail {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    min-inline-size: 0;
    gap: 12px;
    padding: 0;
    border: none;
  }
  .in-detail .label {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 5px;
  }
  .in-detail .row-tools {
    flex-wrap: wrap;
    justify-content: flex-start;
  }
  .in-detail .key,
  .in-detail .key-label {
    min-inline-size: 0;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }
  .in-detail .recorder {
    flex: 1 0 100%;
    min-inline-size: 0;
    max-inline-size: 100%;
  }
</style>
