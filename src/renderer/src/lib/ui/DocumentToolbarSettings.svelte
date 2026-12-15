<script lang="ts">
  import { ArrowUp, ArrowDown, GripVertical, RotateCcw } from '@lucide/svelte'
  import { documentTools, type DocumentTool } from '$lib/core/documentToolbar'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { toolIcon } from './documentToolIcons'

  const order = $derived(documentTools(ui.prefs.documentToolbar, true))
  const shown = $derived(documentTools(ui.prefs.documentToolbar))
  let dragging = $state<DocumentTool | null>(null)
  let over = $state<DocumentTool | null>(null)
  function save(tools: DocumentTool[], visible: DocumentTool[]): void {
    ui.prefs.documentToolbar = {
      order: tools,
      hidden: tools.filter((key) => !visible.includes(key))
    }
    void ui.savePrefs()
  }
  function move(tool: DocumentTool, at: number): void {
    if (at < 0 || at >= order.length || order[at] === tool) return
    const next = order.filter((key) => key !== tool)
    next.splice(at, 0, tool)
    save(next, shown)
  }
  function drop(e: DragEvent, at: number): void {
    e.preventDefault()
    if (dragging) move(dragging, at)
    dragging = over = null
  }
</script>

<div class="preview" aria-label={t('skin.preview')} role="group">
  {#each shown as tool (tool)}
    {@const Icon = toolIcon[tool]}
    <span title={t(`docs.tools.${tool}`)} data-doc-tool-preview={tool}><Icon size={16} /></span>
  {:else}
    <span class="small muted">{t('docs.tools.none')}</span>
  {/each}
</div>
<div role="list" class="items">
  {#each order as tool, i (tool)}
    {@const Icon = toolIcon[tool]}
    {@const label = t(`docs.tools.${tool}`)}
    <div
      class="tool"
      data-doc-order={tool}
      class:over={over === tool}
      role="listitem"
      draggable="true"
      ondragstart={(e) => {
        dragging = tool
        e.dataTransfer?.setData('text/plain', tool)
      }}
      ondragover={(e) => {
        if (dragging) {
          e.preventDefault()
          over = tool
        }
      }}
      ondragleave={() => {
        if (over === tool) over = null
      }}
      ondrop={(e) => drop(e, i)}
      ondragend={() => (dragging = over = null)}
    >
      <GripVertical size={14} class="muted" />
      <Icon size={16} />
      <span class="grow">{label}</span>
      <label class="row small">
        <input
          type="checkbox"
          data-doc-visible={tool}
          checked={shown.includes(tool)}
          aria-label={t('skin.cardBlockVisible', { block: label })}
          onchange={(e) =>
            save(
              order,
              e.currentTarget.checked ? [...shown, tool] : shown.filter((key) => key !== tool)
            )}
        />
        {t('skin.cardShow')}
      </label>
      <button
        type="button"
        class="btn ghost sm icon"
        data-doc-up={tool}
        title={t('docs.tools.up')}
        aria-label={label + ' · ' + t('docs.tools.up')}
        disabled={i === 0}
        onclick={() => move(tool, i - 1)}><ArrowUp size={14} /></button
      >
      <button
        type="button"
        class="btn ghost sm icon"
        data-doc-down={tool}
        title={t('docs.tools.down')}
        aria-label={label + ' · ' + t('docs.tools.down')}
        disabled={i === order.length - 1}
        onclick={() => move(tool, i + 1)}><ArrowDown size={14} /></button
      >
    </div>
  {/each}
</div>
<button
  type="button"
  class="btn ghost sm reset"
  data-doc-reset
  onclick={() => {
    delete ui.prefs.documentToolbar
    void ui.savePrefs()
  }}><RotateCcw size={13} />{t('skin.reset')}</button
>

<style>
  .preview,
  .items {
    display: flex;
    gap: 4px;
  }
  .preview {
    flex-wrap: wrap;
    align-items: center;
    padding: 6px 8px;
    background: var(--bg-sunken);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .preview span {
    display: inline-flex;
    padding: 4px;
  }
  .items {
    flex-direction: column;
  }
  .tool {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
    padding: 4px 8px;
    cursor: grab;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bg-sunken);
    font-size: 13px;
  }
  .reset {
    align-self: flex-start;
  }
  .tool .grow {
    min-width: 90px;
    flex-basis: 110px;
    overflow-wrap: anywhere;
  }
  .tool :global(svg) {
    flex: none;
  }
  .tool label {
    gap: 4px;
    cursor: pointer;
    white-space: nowrap;
  }
  .tool label input {
    margin: 0;
  }
  .tool:hover {
    border-color: var(--border-strong);
    border-style: dashed;
  }
  .tool.over {
    background: var(--accent-soft);
    border-color: var(--accent);
    border-style: dashed;
  }
</style>
