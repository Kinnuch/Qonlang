<script lang="ts">
  import { tick } from 'svelte'
  import { ChevronRight, Check, CodeXml, Palette, X, Ban } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { pageStyles } from '$lib/core/documentStyles'
  import {
    applyDocumentTemplate,
    documentTemplateParts,
    documentTemplates,
    templateCss,
    templateDesigns,
    type DocumentTemplateId
  } from '$lib/core/documentTemplates'
  import HelpDot from './HelpDot.svelte'

  let {
    css,
    invalid,
    readOnly,
    title,
    body,
    onchange
  }: {
    css?: string
    invalid: boolean
    readOnly: boolean
    title: string
    body: () => string
    onchange: (value: string) => void
  } = $props()

  const current = $derived(documentTemplateParts(css))
  let dialog = $state<HTMLDialogElement>()
  let editor: HTMLTextAreaElement
  let showing = $state(false)
  let selected = $state<DocumentTemplateId | null>(null)
  let content = $state('')
  const preview = $derived(showing ? pageStyles(applyDocumentTemplate(css, selected)) : null)

  function open(): void {
    if (readOnly) return
    selected = current.id ?? 'book'
    content = body()
    showing = true
    void tick().then(() => {
      if (!dialog?.isConnected || dialog.open) return
      dialog.showModal()
      dialog.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
    })
  }
  function close(): void {
    dialog?.close()
    showing = false
    content = ''
  }
  function apply(): void {
    if (readOnly || !showing || preview?.invalid) return
    if (selected !== current.id) onchange(applyDocumentTemplate(css, selected))
    close()
  }
  function editSource(): void {
    if (readOnly || !current.id) return
    const prefix = current.custom ? current.custom + '\n' : ''
    // 在更新前记录原有样式的末尾。编辑模板时，光标和视口都定位到新增代码的开头。
    const top =
      editor.scrollHeight > editor.clientHeight ? editor.scrollHeight - editor.clientHeight / 2 : 0
    onchange(prefix + templateCss(current.id))
    void tick().then(() => {
      if (!editor?.isConnected) return
      editor.focus({ preventScroll: true })
      editor.setSelectionRange(prefix.length, prefix.length)
      editor.scrollTop = Math.max(0, top)
    })
  }
  // 预览只使用已有的正文净化链。切换模板不替换预览 DOM，不改工程、不影响旁边正在读的页面。
  function styleSample(
    node: HTMLElement,
    css: string
  ): { update: (value: string) => void; destroy: () => void } {
    const sheet = document.createElement('style')
    function update(value: string): void {
      sheet.textContent = value.replace('@scope ([data-doc-content])', '@scope ([data-doc-sample])')
    }
    update(css)
    node.before(sheet)
    return { update, destroy: () => sheet.remove() }
  }
</script>

<div class="field">
  <label for="doc-template"
    >{t('docs.stylePreset.title')}<HelpDot tip={t('docs.stylePreset.hint')} /></label
  >
  <div class="row controls">
    <button
      id="doc-template"
      type="button"
      class="btn grow chooser"
      disabled={readOnly}
      aria-haspopup="dialog"
      data-doc-templates
      onclick={open}
    >
      <Palette size={15} /><span class="grow">{t(`docs.stylePreset.${current.id ?? 'none'}`)}</span
      ><ChevronRight size={15} />
    </button>
    {#if current.id}
      <button
        type="button"
        class="btn icon"
        disabled={readOnly}
        data-doc-template-edit
        title={t('docs.stylePreset.edit')}
        aria-label={t('docs.stylePreset.edit')}
        onclick={editSource}><CodeXml size={16} /></button
      >
      <button
        type="button"
        class="btn icon"
        disabled={readOnly}
        data-doc-template-remove
        title={t('docs.stylePreset.remove')}
        aria-label={t('docs.stylePreset.remove')}
        onclick={() => {
          if (!readOnly) onchange(current.custom)
        }}><X size={16} /></button
      >
    {/if}
  </div>
</div>
<div class="field doc-css">
  <label for="doc-css">{t('docs.pageCss')}<HelpDot tip={t('docs.pageCssHint')} /></label>
  <textarea
    id="doc-css"
    data-doc-css
    class="textarea mono"
    rows="4"
    spellcheck="false"
    aria-label={t('docs.pageCss')}
    readonly={readOnly}
    bind:this={editor}
    value={current.custom}
    placeholder={'body { line-height: 1.6; }'}
    oninput={(e) => {
      if (!readOnly)
        onchange(
          current.id
            ? applyDocumentTemplate(e.currentTarget.value, current.id)
            : e.currentTarget.value
        )
    }}
  ></textarea>
  {#if invalid}<p class="small warn">{t('docs.cssError')}</p>{/if}
</div>

{#if showing}
  <dialog
    class="card chooser-dialog"
    aria-modal="true"
    aria-label={t('docs.stylePreset.title')}
    bind:this={dialog}
    data-doc-template-dialog
    oncancel={close}
  >
    <header class="row">
      <Palette size={17} />
      <h2 class="grow">{t('docs.stylePreset.title')}</h2>
      <button
        type="button"
        class="btn ghost icon sm"
        title={t('common.close')}
        aria-label={t('common.close')}
        onclick={close}><X size={16} /></button
      >
    </header>
    <div class="content">
      <div class="choices" role="group" aria-label={t('docs.stylePreset.title')}>
        {#each [...documentTemplates, null] as id (id)}
          {@const design = id ? templateDesigns[id] : null}
          <button
            type="button"
            class="btn option"
            data-doc-template={id ?? 'none'}
            aria-pressed={id === selected}
            onclick={() => (selected = id)}
          >
            {#if design}
              <span
                class="swatch"
                aria-hidden="true"
                style:background={design.light.paper}
                style:color={design.light.accent}
                style:font-family={design.font}>Aa</span
              >
            {:else}
              <span class="swatch none"><Ban size={15} /></span>
            {/if}
            <span class="grow">{t(`docs.stylePreset.${id ?? 'none'}`)}</span>
            {#if selected === id}<Check size={15} />{/if}
          </button>
        {/each}
      </div>
      <div class="reader" data-doc-template-reader aria-label={t('docs.preview')} role="region">
        {#if title && content.trim()}<h1>{title}</h1>{/if}
        <div
          inert
          class="sample md-body"
          data-doc-sample
          data-doc-template-preview
          use:styleSample={preview?.css ?? ''}
        >
          {#if content.trim()}
            {@html content}
          {:else}
            <h1>{t('docs.stylePreset.sampleHeading')}</h1>
            <p>{t('docs.stylePreset.sampleText')}</p>
            <h2>{t('docs.tools.table')}</h2>
            <table>
              <thead><tr><th>{t('common.name')}</th><th>{t('common.tags')}</th></tr></thead>
              <tbody
                ><tr><td>{t('nav.lexicon')}</td><td>{t('nav.morphemes')}</td></tr><tr
                  ><td>{t('nav.corpus')}</td><td>{t('nav.phrasebook')}</td></tr
                ></tbody
              >
            </table>
            <blockquote>{t('docs.linkHelp')}</blockquote>
          {/if}
        </div>
      </div>
    </div>
    <footer class="row">
      {#if preview?.invalid}<span class="small warn" role="alert">{t('docs.cssError')}</span>{/if}
      <span class="grow"></span>
      <button type="button" class="btn sm" data-doc-template-cancel onclick={close}
        >{t('common.cancel')}</button
      >
      <button
        type="button"
        class="btn primary sm"
        disabled={readOnly || preview?.invalid}
        data-doc-template-apply
        onclick={apply}
      >
        <Check size={14} />{t('docs.stylePreset.apply')}
      </button>
    </footer>
  </dialog>
{/if}

<style>
  .controls {
    gap: 6px;
  }
  .chooser,
  .option {
    text-align: start;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .chooser :global(svg),
  .option :global(svg) {
    flex: none;
  }
  .controls .btn {
    min-block-size: 35px;
  }
  .controls .icon {
    padding: 8px;
  }
  .doc-css textarea {
    width: 100%;
    resize: vertical;
    font-family: var(--font-mono);
  }
  .chooser-dialog {
    inline-size: min(940px, calc(100vw - 48px));
    block-size: min(680px, calc(100dvh - 64px));
    max-inline-size: 100%;
    max-block-size: 100%;
    padding: 0;
    color: var(--text);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }
  .chooser-dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .chooser-dialog::backdrop {
    background: rgb(0 0 0 / 30%);
  }
  header,
  footer {
    padding: 12px 18px;
    flex: none;
  }
  header {
    border-block-end: 1px solid var(--border);
  }
  footer {
    border-block-start: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .content {
    flex: 1;
    min-block-size: 0;
    display: grid;
    grid-template-columns: minmax(182px, 24%) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  .choices {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow: auto;
    border-inline-end: 1px solid var(--border);
  }
  .option {
    flex: none;
    gap: 10px;
    padding: 8px;
    font-size: 13px;
  }
  .option[aria-pressed='true'] {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .swatch {
    flex: none;
    display: grid;
    place-items: center;
    inline-size: 38px;
    block-size: 38px;
    border: 1px solid rgb(100 100 100 / 22%);
    border-radius: var(--radius-sm);
    font-size: 19px;
    font-weight: 600;
  }
  .swatch.none {
    color: var(--text-2);
    background: var(--bg-sunken);
  }
  .reader {
    min-inline-size: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 14px 18px;
    font-family: var(--font-corpus-tr);
  }
  .reader h1 {
    margin: 0 0 10px;
    font-size: 22px;
  }
  .sample {
    min-inline-size: 0;
    overflow-wrap: anywhere;
    contain: paint;
  }
  .sample :global(table) {
    border-collapse: collapse;
    max-inline-size: 100%;
    margin: 8px 0;
  }
  .sample :global(td),
  .sample :global(th) {
    border: 1px solid var(--border);
    padding: 3px 8px;
  }
  .sample :global(p) {
    margin: 6px 0;
  }
  .sample :global(h2) {
    font-size: 18px;
    margin: 16px 0 6px;
  }
  .sample :global(h3) {
    font-size: 15px;
    margin: 12px 0 4px;
  }
  .sample :global(img) {
    max-inline-size: 100%;
    block-size: auto;
  }
  .sample :global(.qe) {
    display: block;
    color: inherit;
    background: var(--bg-sunken);
    padding: 0.45em 0.8em;
    margin-block: 0.6em;
    border-inline-start: 3px solid var(--accent);
    text-decoration: none;
  }
  .sample :global(.qe-caption),
  .sample :global(.qe-primary),
  .sample :global(.qe-line) {
    display: block;
    white-space: pre-wrap;
  }
  .sample :global(.qe-primary) {
    font-family: var(--font-data);
    font-weight: 600;
  }
  .sample :global(.qe-analysis) {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3em 1em;
  }
  .sample :global(.qe-word) {
    display: inline-flex;
    flex-direction: column;
  }
  .sample :global(.qe-word small),
  .sample :global(.qe-caption) {
    font: 0.86em var(--font-ui);
    color: var(--text-2);
  }
  @media (max-width: 650px) {
    .chooser-dialog {
      inline-size: calc(100vw - 20px);
      block-size: calc(100dvh - 20px);
    }
    .content {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .choices {
      flex-direction: row;
      padding: 8px;
      border-inline-end: none;
      border-block-end: 1px solid var(--border);
    }
    .option {
      max-inline-size: 160px;
      padding: 5px;
      gap: 6px;
    }
    .swatch {
      inline-size: 28px;
      block-size: 28px;
      font-size: 15px;
    }
    .reader {
      padding: 8px;
    }
  }
</style>
