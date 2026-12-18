<script lang="ts">
  import { documentScripts } from './documentScripts'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { NOTE_CSS } from '$lib/core/documentNotes'
  import type { DocPage, DocFont } from '$lib/core/model'
  import { EMBED_STYLES } from '$lib/core/markdown'
  import { renderDocument } from '$lib/core/documentFormat'
  import { pageStyles, documentFontStyles } from '$lib/core/documentStyles'
  import { t } from '$lib/i18n/index.svelte'
  import { flashOn } from './flash'

  let {
    docs,
    errors,
    fontsByPage,
    onconfirm,
    oncancel
  }: {
    docs: DocPage[]
    errors: string[]
    fontsByPage: Map<string, DocFont[]>
    onconfirm: (pages: DocPage[]) => void
    oncancel: () => void
  } = $props()
  let current = $state(0)
  let skipped = $state<string[]>([])
  const chosen = $derived(docs.filter((d) => !skipped.includes(d.id)))
  const doc = $derived(docs[current])
  const preview = $derived(doc && renderDocument(doc))
  function sample(
    node: HTMLElement,
    value: { html: string; css: string; fonts?: DocFont[] }
  ): { update: (v: typeof value) => void } {
    const update = (v: typeof value): void => {
      const style = document.createElement('style')
      style.textContent =
        documentFontStyles(v.fonts) +
        '@scope ([data-doc-sample]) {' +
        EMBED_STYLES +
        NOTE_CSS +
        '}' +
        pageStyles(v.css).css.replace('@scope ([data-doc-content])', '@scope ([data-doc-sample])')
      node.innerHTML = v.html
      node.prepend(style)
      node.scrollTop = 0
    }
    update(value)
    return { update }
  }
</script>

{#if errors.length}
  <p class="small warn">{t('docs.unreadable')} · {errors.join('、')}</p>
{/if}
{#if docs.length}
  <div class="choices">
    {#each docs as page, i (page.id)}
      <div class="row" class:current={i === current}>
        <input
          type="checkbox"
          aria-label={page.title}
          checked={!skipped.includes(page.id)}
          onchange={(e) => {
            skipped = e.currentTarget.checked
              ? skipped.filter((id) => id !== page.id)
              : [...skipped, page.id]
          }}
        />
        <button class="btn ghost sm" onclick={() => (current = i)} title={page.sourcePath}
          >{page.title}</button
        >
      </div>
    {/each}
  </div>
  {#if doc}
    <div class="small muted">
      {doc.sourcePath} · {doc.format === 'latex'
        ? 'LaTeX'
        : doc.format === 'html'
          ? 'HTML'
          : 'Markdown'}
    </div>
    <div
      class="sample md-body"
      data-doc-sample
      use:documentScripts={{
        project: projectState.project!,
        languageId: doc.languageId ?? projectState.currentLanguageId,
        revision: projectState.calculationRevision,
        css: doc.css,
        overrides: ui.prefs.skin?.scriptFonts
      }}
      use:sample={{ html: preview, css: doc.css ?? '', fonts: fontsByPage.get(doc.id) }}
      use:flashOn={doc.id}
    ></div>
  {/if}
{/if}
<div class="row wrap">
  <button class="btn sm" onclick={oncancel}>{t('common.cancel')}</button>
  <button
    class="btn primary sm"
    data-doc-import-confirm
    disabled={!chosen.length}
    onclick={() => onconfirm(chosen)}>{t('docs.importChosen')} ({chosen.length})</button
  >
</div>

<style>
  .choices {
    max-height: 25vh;
    overflow: auto;
  }
  .choices .btn {
    display: block;
    text-align: start;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .current {
    background: var(--accent-soft);
    border-radius: var(--radius);
  }
  .sample {
    max-height: 42vh;
    overflow: auto;
    overflow-wrap: anywhere;
    contain: paint;
    padding: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
</style>
