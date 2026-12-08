<script lang="ts">
  import type { Script } from '$lib/core/model'
  import { layoutScriptText, scriptPartsHtml } from '$lib/script/glyphMarks'
  import { copyScriptSelection, scriptDomRange } from './scriptTextSelection'

  import { t } from '$lib/i18n/index.svelte'
  import type { SentenceScriptTrace } from '$lib/script/lexiconScript'
  import {
    sourceHintSpans,
    sourceHintIndex,
    sourceHintStep,
    type SourceHintSpan
  } from './scriptSourceHint'

  let {
    text,
    script,
    source,
    name,
    trace,
    revision,
    context
  }: {
    text: string
    script: Script
    source: string
    name: string
    trace: () => SentenceScriptTrace
    revision?: unknown
    context?: object
  } = $props()
  const parts = $derived.by(() => {
    void revision
    return layoutScriptText(script, text)
  })
  const uid = $props.id()
  let node = $state<HTMLSpanElement>()
  let spans = $state.raw<SourceHintSpan[] | null>(null)
  let active = $state(-1)
  let rect = $state<{
    left: number
    top: number
    right: number
    bottom: number
    width: number
    height: number
  } | null>(null)
  let dismissed = false
  const chosen = $derived(active < 0 ? undefined : spans?.[active])
  const reading = $derived(
    chosen?.reading && !chosen.fragments.includes(chosen.reading) ? chosen.reading : ''
  )
  const heading = $derived(
    chosen?.kind === 'manual'
      ? t('scriptSource.manual')
      : chosen?.kind === 'inserted'
        ? t('scriptSource.inserted')
        : chosen?.kind === 'word'
          ? t('scriptSource.word')
          : chosen?.fragments.length
            ? t('scriptSource.original')
            : t('scriptSource.unknown')
  )
  let ownScrollUntil = 0

  function close(release = true): void {
    active = -1
    rect = null
    if (release) spans = null
  }
  $effect(() => {
    void text
    void source
    void revision
    void context
    close()
    dismissed = false
  })
  function prepare(): SourceHintSpan[] {
    if (spans) return spans
    try {
      spans = sourceHintSpans(trace(), text, source)
    } catch {
      spans = []
    }
    return spans
  }
  function rangeAt(index: number): Range | null {
    const span = spans?.[index]
    return node && span ? scriptDomRange(node, span.start, span.end) : null
  }
  function show(index: number, bounds: DOMRect): void {
    if (!bounds.width || !bounds.height) return
    if (active < 0)
      document.dispatchEvent(new CustomEvent('qonlang-script-source-open', { detail: uid }))
    active = index
    rect = {
      left: bounds.left,
      top: bounds.top,
      right: bounds.right,
      bottom: bounds.bottom,
      width: bounds.width,
      height: bounds.height
    }
  }
  function offsetAt(x: number, y: number): number | null {
    const pointDocument = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
      caretRangeFromPoint?: (x: number, y: number) => Range | null
    }
    const position = pointDocument.caretPositionFromPoint?.(x, y)
    const range = position ? null : pointDocument.caretRangeFromPoint?.(x, y)
    const target = position?.offsetNode ?? range?.startContainer,
      offset = position?.offset ?? range?.startOffset
    if (!node || !target || !node.contains(target) || offset === undefined) return null
    const prefix = document.createRange()
    prefix.selectNodeContents(node)
    prefix.setEnd(target, offset)
    return prefix.toString().length
  }
  function pointer(event: PointerEvent): void {
    if (dismissed || event.buttons || window.getSelection()?.toString()) return close()
    const mark =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-script-mark]')
        : null
    const offset =
      mark && node?.contains(mark)
        ? Number(mark.dataset.scriptStart)
        : offsetAt(event.clientX, event.clientY)
    if (offset === null) return close()
    const rows = prepare(),
      at = sourceHintIndex(rows, offset)
    for (const index of [at, at - 1, at + 1]) {
      const range = rangeAt(index)
      if (!range) continue
      const hit = [...range.getClientRects()].find(
        (r) =>
          event.clientX >= r.left - 0.5 &&
          event.clientX <= r.right + 0.5 &&
          event.clientY >= r.top - 0.5 &&
          event.clientY <= r.bottom + 0.5
      )
      if (hit) return show(index, hit)
    }
    close(false)
  }
  function keyboardShow(index: number): void {
    const rows = prepare()
    if (!rows.length) return
    const at = Math.max(0, Math.min(index, rows.length - 1)),
      range = rangeAt(at)
    if (!range) return
    let parent = node?.parentElement
    while (parent) {
      const style = getComputedStyle(parent),
        box = parent.getBoundingClientRect(),
        bounds = range.getBoundingClientRect()
      if (/(auto|scroll)/u.test(style.overflow + style.overflowX + style.overflowY)) {
        const dx =
          bounds.left < box.left
            ? bounds.left - box.left
            : bounds.right > box.right
              ? bounds.right - box.right
              : 0
        const dy =
          bounds.top < box.top
            ? bounds.top - box.top
            : bounds.bottom > box.bottom
              ? bounds.bottom - box.bottom
              : 0
        if (dx || dy) {
          ownScrollUntil = performance.now() + 100
          parent.scrollBy({ left: dx, top: dy, behavior: 'instant' })
        }
      }
      parent = parent.parentElement
    }
    dismissed = false
    show(at, range.getBoundingClientRect())
  }
  function keys(event: KeyboardEvent): void {
    if (event.key === 'Escape' && active >= 0) {
      event.preventDefault()
      event.stopPropagation()
      dismissed = true
      close()
      return
    }
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      window.getSelection()?.toString()
    )
      return
    const style = node && getComputedStyle(node),
      step = sourceHintStep(
        event.key,
        !!style && /^(vertical|sideways)/u.test(style.writingMode),
        style?.direction === 'rtl'
      )
    if (step === null) return
    event.preventDefault()
    event.stopPropagation()
    const rows = prepare()
    keyboardShow(
      step === 'first' ? 0 : step === 'last' ? rows.length - 1 : Math.max(0, active) + step
    )
  }
  $effect(() => {
    if (active < 0) return
    const outside = (event: Event): void => {
      if (event.type === 'scroll' && performance.now() < ownScrollUntil) return
      if (!(event instanceof CustomEvent) || event.detail !== uid) close()
    }
    const selection = (): void => {
      if (window.getSelection()?.toString()) close()
    }
    document.addEventListener('qonlang-script-source-open', outside)
    document.addEventListener('selectionchange', selection)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', outside)
    return () => {
      document.removeEventListener('qonlang-script-source-open', outside)
      document.removeEventListener('selectionchange', selection)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', outside)
    }
  })
  function portal(element: HTMLElement): { destroy: () => void } {
    document.body.appendChild(element)
    return { destroy: () => element.remove() }
  }
  function tipPlace(
    element: HTMLElement,
    initial: NonNullable<typeof rect>
  ): {
    update(value: NonNullable<typeof rect>): void
    destroy(): void
  } {
    let anchor = initial
    const place = (): void => {
      const width = element.offsetWidth,
        height = element.offsetHeight
      element.style.left = Math.max(8, Math.min(anchor.left, innerWidth - width - 8)) + 'px'
      element.style.top =
        Math.max(
          8,
          Math.min(
            anchor.top >= height + 16 ? anchor.top - height - 8 : anchor.bottom + 8,
            innerHeight - height - 8
          )
        ) + 'px'
    }
    const observer = new ResizeObserver(place)
    observer.observe(element)
    place()
    return {
      update(value) {
        anchor = value
        place()
      },
      destroy() {
        observer.disconnect()
      }
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (只读文字提供方向键来源浏览，保留原生选择复制。) -->
<span
  class="source-text"
  bind:this={node}
  tabindex="0"
  role="group"
  data-script-text
  data-script-source={name}
  oncopy={parts ? copyScriptSelection : undefined}
  data-script-source-active={active >= 0 ? true : undefined}
  data-delete-ignore
  aria-label={t('scriptSource.label', { name })}
  aria-describedby={chosen ? uid : undefined}
  onpointerenter={() => (dismissed = false)}
  onpointermove={pointer}
  onpointerdown={(event) => {
    close()
    event.stopPropagation()
  }}
  onpointerleave={() => {
    dismissed = false
    if (document.activeElement !== node) close()
  }}
  onfocus={() => {
    if (node?.matches(':focus-visible')) keyboardShow(0)
  }}
  onblur={() => close()}
  onkeydown={keys}
  >{#if parts}{@html scriptPartsHtml(parts)}{:else}{text}{/if}</span
>
{#if chosen && rect}
  <div
    class="glyph-hint-box"
    style={`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`}
    use:portal
    aria-hidden="true"
  ></div>
  <div
    class="source-hint"
    data-script-source-tooltip
    data-source-kind={chosen.kind}
    data-output-start={chosen.start}
    data-output-end={chosen.end}
    role="tooltip"
    id={uid}
    use:portal
    use:tipPlace={rect}
  >
    <strong>{heading}</strong>
    {#if chosen.fragments.length}<div class="original" dir="auto" data-script-source-original>
        {#each chosen.fragments as part, index (index)}{#if index}<span class="gap">
              …
            </span>{/if}{part}{/each}
      </div>{/if}
    {#if reading}<div class="reading" dir="auto">{t('scriptSource.reading')}: {reading}</div>{/if}
  </div>
{/if}

<style>
  .source-text {
    cursor: help;
  }
  .source-text:focus-visible {
    outline: 1px dashed var(--accent);
    outline-offset: 3px;
  }
  .glyph-hint-box {
    position: fixed;
    pointer-events: none;
    z-index: 91;
    outline: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border-radius: 2px;
  }
  .source-hint {
    position: fixed;
    z-index: 92;
    pointer-events: none;
    inline-size: max-content;
    max-inline-size: min(360px, calc(100vw - 16px));
    max-block-size: min(160px, 35vh);
    overflow: hidden;
    padding: 7px 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg-elev);
    color: var(--text);
    box-shadow: var(--shadow);
    font: 12px/1.5 var(--font-ui);
    writing-mode: horizontal-tb;
    text-orientation: mixed;
    overflow-wrap: anywhere;
  }
  .source-hint strong {
    display: block;
    color: var(--text-2);
    font-size: 11px;
  }
  .original {
    white-space: pre-wrap;
    unicode-bidi: plaintext;
    font-family: var(--font-data);
  }
  .gap,
  .reading {
    color: var(--text-3);
  }
</style>
