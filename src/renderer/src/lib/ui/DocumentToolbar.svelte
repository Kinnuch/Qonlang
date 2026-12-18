<script lang="ts">
  import { latexHeadings } from './documentLatexSource'
  import { FileCode2 } from '@lucide/svelte'
  import { tick } from 'svelte'
  import { Check, ChevronDown, Link, X } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { fontLibrary } from '$lib/state/fonts.svelte'
  import { documentScriptFamily } from '$lib/core/documentScripts'
  import { COMMON_SYSTEM_FONTS } from '$lib/skin/presets'
  import {
    documentTools,
    documentWebUrl,
    documentFontName,
    type DocumentCommand,
    type DocumentTool
  } from '$lib/core/documentToolbar'
  import { renderFormula } from '$lib/core/documentMedia'
  import { toolIcon } from './documentToolIcons'
  import { anchoredFloating } from './anchoredFloating'
  import DocumentTableMenu from './DocumentTableMenu.svelte'

  let {
    latex = false,
    ontemplate,
    hasTemplate = false,
    inTable = false,
    activeScript = null,
    active = [],
    onprepare,
    oncommand
  }: {
    latex?: boolean
    ontemplate?: () => void
    hasTemplate?: boolean
    inTable?: boolean
    activeScript?: 'sup' | 'sub' | null
    active?: DocumentTool[]
    onprepare?: () => void
    oncommand: (command: DocumentCommand) => void
  } = $props()

  const tools = $derived(documentTools(ui.prefs.documentToolbar))
  const scripts = $derived(
    latex
      ? []
      : (projectState.project?.languages ?? []).flatMap((l) =>
          l.scripts.map((script) => ({ script, language: l.name }))
        )
  )
  const fonts = $derived(
    [
      ...new Set([
        ...(projectState.project?.settings.documentFonts ?? []).map((f) => f.family),
        ...fontLibrary.fonts.map((f) => f.family),
        ...COMMON_SYSTEM_FONTS
      ])
    ].filter(documentFontName)
  )
  const uid = $props.id()
  type Panel = 'heading' | 'color' | 'background' | 'font' | 'size' | 'table' | 'link' | 'formula'
  const menus = new Set<DocumentTool>([
    'heading',
    'color',
    'background',
    'font',
    'size',
    'table',
    'link',
    'formula'
  ])
  const swatches = [
    '#161616',
    '#6b7280',
    '#ffffff',
    '#a83331',
    '#bd5b18',
    '#916608',
    '#347147',
    '#087d74',
    '#3066bd',
    '#6351b8',
    '#ffe5e1',
    '#ffe7c2',
    '#fff2a8',
    '#d9f2cf',
    '#c9f1eb',
    '#d4e8ff',
    '#e6ddff',
    '#f7d6ec'
  ]
  const sizes = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64]
  let popup = $state<HTMLElement>()
  let anchor = $state<HTMLButtonElement>()
  let fileInput = $state<HTMLInputElement>()
  let menu = $state<Panel | null>(null)
  let wasInTable = $state(false)
  let font = $state('')
  let size = $state(16)
  let color = $state('#161616')
  let background = $state('#fff2a8')
  let tex = $state('')
  let href = $state('')
  let linkText = $state('')
  const formula = $derived(menu === 'formula' && tex.trim() ? renderFormula(tex.trim()) : '')
  const url = $derived(documentWebUrl(href))

  function apply(command: DocumentCommand): void {
    menu = null
    if (!projectState.readOnly) oncommand(command)
  }
  function choose(tool: DocumentTool, button: HTMLButtonElement): void {
    if (projectState.readOnly) return
    if (menu === tool) {
      menu = null
      return
    }
    // 打开系统选图框或浮层前，先把选中的正文和表格单元格交给编辑器保存。
    onprepare?.()
    wasInTable = inTable
    anchor = button
    switch (tool) {
      case 'image':
        menu = null
        fileInput?.click()
        break
      case 'bold':
      case 'italic':
      case 'sup':
      case 'sub':
      case 'ul':
      case 'ol':
      case 'code':
      case 'anchor':
      case 'bookmark':
      case 'footnote':
      case 'sidenote':
      case 'embed':
        apply({ kind: tool })
        break
      default:
        tex = href = linkText = ''
        menu = tool
    }
  }
  function chooseImage(event: Event & { currentTarget: HTMLInputElement }): void {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
      ui.toast(t('docs.tools.imageError'), { kind: 'error' })
      return
    }
    apply({ kind: 'image', file })
  }
  function paint(value: string): void {
    if (menu === 'color') color = value
    else if (menu === 'background') background = value
    else return
    apply({ kind: menu, value })
  }
  function close(focus = false): void {
    menu = null
    if (focus) anchor?.focus({ preventScroll: true })
  }
  $effect(() => {
    if (!menu) return
    if (!tools.includes(menu) || projectState.readOnly) {
      close()
      return
    }
    let open = true
    void tick().then(() => {
      if (!open) return
      const first = popup?.querySelector<HTMLElement>(
        '[data-focus],input:not(:disabled),textarea,button:not([data-dismiss]):not(:disabled)'
      )
      first?.focus({ preventScroll: true })
    })
    function outside(event: Event): void {
      const target = event.target
      if (target instanceof Node && !anchor?.contains(target) && !popup?.contains(target)) close()
    }
    function key(event: KeyboardEvent): void {
      if (event.isComposing || event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      close(true)
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    window.addEventListener('keydown', key, true)
    return () => {
      open = false
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
      window.removeEventListener('keydown', key, true)
    }
  })
</script>

{#if tools.length}
  <div
    class="row toolbar"
    data-tour="docs-toolbar"
    role="group"
    aria-label={t('docs.tools.layout')}
  >
    {#if latex && !hasTemplate}
      <button
        type="button"
        class="btn ghost sm"
        disabled={projectState.readOnly}
        data-doc-template
        title={t('texDocs.template')}
        aria-label={t('texDocs.template')}
        onmousedown={(e) => e.preventDefault()}
        onclick={ontemplate}><FileCode2 size={16} />{t('texDocs.template')}</button
      >
    {/if}
    {#each tools as tool (tool)}
      {@const Icon = toolIcon[tool]}
      {@const label = t(`docs.tools.${tool}`)}
      {@const hasMenu = menus.has(tool)}
      <button
        type="button"
        class="btn ghost sm icon"
        class:active={menu === tool || active.includes(tool)}
        data-doc-tool={tool}
        data-doc-script={tool === 'sup' || tool === 'sub' ? tool : undefined}
        data-doc-embed={tool === 'embed' ? '' : undefined}
        title={label}
        aria-label={label}
        aria-pressed={tool === 'sup' || tool === 'sub'
          ? activeScript === tool || active.includes(tool)
          : ['bold', 'italic', 'ul', 'ol', 'code'].includes(tool)
            ? active.includes(tool)
            : undefined}
        aria-haspopup={hasMenu ||
        ['anchor', 'bookmark', 'footnote', 'sidenote', 'embed'].includes(tool)
          ? 'dialog'
          : undefined}
        aria-expanded={hasMenu ? menu === tool : undefined}
        aria-controls={menu === tool ? uid : undefined}
        disabled={projectState.readOnly}
        onmousedown={(event) => event.preventDefault()}
        onclick={(event) => choose(tool, event.currentTarget)}
      >
        <Icon size={16} />
        {#if hasMenu && tool !== 'link'}<ChevronDown size={10} />{/if}
      </button>
    {/each}
    <input
      hidden
      type="file"
      bind:this={fileInput}
      accept={latex ? 'image/jpeg,image/png' : 'image/jpeg,image/png,image/gif,image/webp'}
      onchange={chooseImage}
      data-doc-image
    />
  </div>
{/if}

{#if menu && anchor}
  {@const TitleIcon = toolIcon[menu]}
  <div
    class="card tool-menu"
    role="dialog"
    aria-label={t(`docs.tools.${menu}`)}
    data-doc-menu={menu}
    id={uid}
    bind:this={popup}
    use:anchoredFloating={{
      anchor,
      width:
        menu === 'heading'
          ? latex
            ? 250
            : 192
          : menu === 'table'
            ? 318
            : menu === 'size'
              ? 238
              : 296,
      gap: 5,
      onAnchorHidden: () => close()
    }}
  >
    <div class="row title">
      <TitleIcon size={15} />
      <strong class="grow">{t(`docs.tools.${menu}`)}</strong>
      <button
        class="btn ghost icon sm"
        data-dismiss
        aria-label={t('common.close')}
        title={t('common.close')}
        onclick={() => close(true)}><X size={15} /></button
      >
    </div>
    {#if menu === 'table'}
      <DocumentTableMenu {latex} inTable={wasInTable} oncommand={apply} />
    {:else if menu === 'heading'}
      <div class="choices">
        {#each latex ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6] as level (level)}
          <button
            class="btn ghost sm"
            data-doc-heading={level}
            onclick={() => apply({ kind: 'heading', level })}
          >
            <span class="muted small">H{level}</span>
            <strong style:font-size={21 - level * 1.35 + 'px'}
              >{latex
                ? '\\' + latexHeadings[level - 1]
                : t('docs.tools.level', { n: level })}</strong
            >
          </button>
        {/each}
      </div>
    {:else if menu === 'font'}
      <form
        onsubmit={(e) => {
          e.preventDefault()
          if (documentFontName(font)) apply({ kind: 'font', value: font.trim() })
        }}
      >
        <div class="row">
          <input
            data-doc-font
            class="input grow"
            bind:value={font}
            placeholder={t('docs.tools.fontHint')}
            aria-label={t('docs.tools.font')}
            maxlength="128"
          />
          <button class="btn primary sm" type="submit" disabled={!documentFontName(font)}
            ><Check size={14} />{t('common.ok')}</button
          >
        </div>
        <div class="choices fonts">
          {#each scripts as entry (entry.script.id)}
            <button
              type="button"
              class="btn ghost sm"
              data-doc-script-font={entry.script.id}
              onclick={() => apply({ kind: 'font', value: documentScriptFamily(entry.script) })}
            >
              {entry.script.name} <span class="small muted">{entry.language}</span>
            </button>
          {/each}
          {#each fonts as family (family)}
            <button
              type="button"
              class="btn ghost sm"
              style:font-family={'"' + family + '"'}
              onclick={() => {
                font = family
                apply({ kind: 'font', value: family })
              }}>{family}</button
            >
          {/each}
        </div>
      </form>
    {:else if menu === 'size'}
      <form
        onsubmit={(e) => {
          e.preventDefault()
          apply({ kind: 'size', value: size })
        }}
      >
        <div class="row">
          <input
            class="input grow"
            data-doc-size
            type="number"
            min="6"
            max="256"
            step="1"
            required
            bind:value={size}
            aria-label={t('docs.tools.size')}
          />
          <span class="muted small">px</span>
          <button class="btn primary sm" type="submit"><Check size={14} />{t('common.ok')}</button>
        </div>
        <div class="sizes">
          {#each sizes as value (value)}
            <button
              type="button"
              class="btn ghost sm"
              class:active={size === value}
              onclick={() => {
                size = value
                apply({ kind: 'size', value })
              }}>{value}</button
            >
          {/each}
        </div>
      </form>
    {:else if menu === 'color' || menu === 'background'}
      {@const selected = menu === 'color' ? color : background}
      <div class="swatches">
        {#each swatches as value (value)}
          <button
            type="button"
            class="btn swatch"
            class:active={value === selected}
            title={value}
            aria-label={value}
            style:background={value}
            onclick={() => paint(value)}
          ></button>
        {/each}
      </div>
      <div class="row">
        <input
          type="color"
          data-doc-color
          aria-label={t(`docs.tools.${menu}`)}
          value={selected}
          oninput={(e) => {
            if (menu === 'color') color = e.currentTarget.value
            else background = e.currentTarget.value
          }}
        />
        <span class="grow small">{selected.toUpperCase()}</span>
        <button class="btn primary sm" type="button" onclick={() => paint(selected)}
          ><Check size={14} />{t('common.ok')}</button
        >
      </div>
    {:else if menu === 'formula'}
      <form
        onsubmit={(e) => {
          e.preventDefault()
          if (formula) apply({ kind: 'formula', value: tex.trim() })
        }}
      >
        <textarea
          class="textarea"
          data-doc-formula
          maxlength="4096"
          rows="3"
          bind:value={tex}
          aria-label={t('docs.tools.formula')}
          placeholder={'x = \\frac{a}{b}'}
          spellcheck={false}
        ></textarea>
        {#if formula}
          <div class="math" data-doc-formula-preview>{@html formula}</div>
        {:else if tex.trim()}
          <span class="error small" role="alert">{t('docs.tools.formulaError')}</span>
        {/if}
        <button class="btn primary sm" type="submit" disabled={!formula}
          ><Check size={14} />{t('common.ok')}</button
        >
      </form>
    {:else if menu === 'link'}
      <button
        class="btn sm"
        type="button"
        data-doc-link-project
        onclick={() => apply({ kind: 'link' })}
      >
        <Link size={15} />{t('docs.linkReference')}
      </button>
      <form
        onsubmit={(e) => {
          e.preventDefault()
          if (url) apply({ kind: 'url', url, text: linkText.trim() || undefined })
        }}
      >
        <label class="small"
          >{t('docs.tools.address')}
          <input
            class="input"
            data-doc-href
            type="url"
            required
            bind:value={href}
            placeholder="https://"
          />
        </label>
        <input
          class="input"
          data-doc-link-text
          bind:value={linkText}
          aria-label={t('docs.tools.linkText')}
          placeholder={t('docs.tools.linkText')}
        />
        {#if href && !url}<span class="error small" role="alert">{t('docs.tools.urlError')}</span
          >{/if}
        <button class="btn primary sm" disabled={!url} type="submit"
          ><Check size={14} />{t('common.ok')}</button
        >
      </form>
    {/if}
  </div>
{/if}

<style>
  .toolbar {
    flex-wrap: wrap;
    gap: 2px;
  }
  .toolbar .btn.icon {
    padding: 4px 5px;
    gap: 1px;
    min-height: 26px;
    justify-content: center;
  }
  .toolbar .btn.active,
  .toolbar .btn[aria-pressed='true'] {
    color: var(--accent-text);
    background: var(--accent-soft);
    border-color: var(--accent);
    box-shadow: none;
  }
  .tool-menu {
    z-index: 430;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    overflow: auto;
    overscroll-behavior: contain;
    box-shadow: var(--shadow-lg);
  }
  .title {
    font-size: 13px;
    gap: 6px;
  }
  .title .btn {
    padding: 3px;
  }
  form,
  form label,
  .choices {
    display: grid;
    gap: 8px;
  }
  form label {
    gap: 4px;
  }
  .choices {
    gap: 2px;
  }
  .choices button {
    white-space: normal;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .choices .muted {
    width: 24px;
    font-variant-numeric: tabular-nums;
  }
  .fonts {
    max-height: 202px;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .sizes,
  .swatches {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
  }
  .sizes button,
  button.primary {
    justify-content: center;
  }
  .swatches {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 7px;
    padding: 2px;
  }
  .swatch {
    min-height: 25px;
    padding: 0;
    border-color: var(--border-strong);
  }
  .swatch:hover,
  .swatch.active {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  input[type='color'] {
    height: 27px;
    width: 38px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  textarea {
    resize: vertical;
    font-family: var(--font-mono);
  }
  .math {
    overflow: auto;
    padding: 12px;
    text-align: center;
    background: var(--bg-sunken);
    border-radius: var(--radius-sm);
  }
  .error {
    color: var(--danger);
  }
</style>
