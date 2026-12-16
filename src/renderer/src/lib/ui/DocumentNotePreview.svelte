<script lang="ts">
  import { ListEnd, MessageSquareText } from '@lucide/svelte'
  import { anchoredFloating } from './anchoredFloating'

  // 提示层在可编辑正文之外，悬浮不能改变选区或进入保存内容。
  let { root }: { root: HTMLElement } = $props()
  let marker = $state<HTMLElement | null>(null)
  let hovered: HTMLElement | null = null,
    focused: HTMLElement | null = null
  let hold = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function cancel(): void {
    clearTimeout(timer)
    hovered = focused = marker = null
    hold = false
  }
  function refresh(): void {
    clearTimeout(timer)
    if (hovered || focused) marker = hovered ?? focused
    else if (!hold) timer = setTimeout(cancel, 130)
  }
  $effect(() => {
    const node = root
    const target = (e: Event): HTMLElement | null =>
      e.target instanceof Element
        ? e.target.closest<HTMLElement>('[data-note-kind][data-note-text]')
        : null
    const over = (e: PointerEvent): void => {
      if (e.pointerType === 'touch' || e.buttons) return
      hovered = target(e)
      refresh()
    }
    const out = (e: PointerEvent): void => {
      if (target(e)) {
        hovered = null
        refresh()
      }
    }
    const focus = (e: FocusEvent): void => {
      focused = target(e)
      refresh()
    }
    const blur = (): void => {
      focused = null
      refresh()
    }
    const keys = (e: KeyboardEvent): void => {
      if (marker && e.key === 'Escape') {
        cancel()
        e.preventDefault()
        e.stopPropagation()
      }
    }
    node.addEventListener('pointerover', over)
    node.addEventListener('pointerout', out)
    node.addEventListener('focusin', focus)
    node.addEventListener('focusout', blur)
    node.addEventListener('click', cancel)
    window.addEventListener('keydown', keys, true)
    return () => {
      node.removeEventListener('pointerover', over)
      node.removeEventListener('pointerout', out)
      node.removeEventListener('focusin', focus)
      node.removeEventListener('focusout', blur)
      node.removeEventListener('click', cancel)
      window.removeEventListener('keydown', keys, true)
      cancel()
    }
  })
</script>

{#if marker}
  {@const side = marker.dataset.noteKind === 'sidenote'}
  {#key marker}
    <div
      role="tooltip"
      data-doc-note-preview={marker.dataset.noteKind}
      class="note-preview"
      use:anchoredFloating={{
        anchor: marker,
        width: 300,
        placement: 'above',
        align: 'center',
        gap: 7,
        onAnchorHidden: cancel
      }}
      onpointerenter={() => {
        hold = true
        clearTimeout(timer)
      }}
      onpointerleave={() => {
        hold = false
        refresh()
      }}
    >
      <div class="row heading">
        {#if side}<MessageSquareText size={15} />{:else}<ListEnd size={15} />{/if}
        <strong>{marker.textContent}</strong>
      </div>
      <div class="body" dir="auto">{marker.dataset.noteText}</div>
    </div>
  {/key}
{/if}

<style>
  .note-preview {
    position: fixed;
    z-index: 1600;
    overflow: auto;
    padding: 11px 13px;
    overflow-wrap: anywhere;
    background: var(--bg-elev);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lg);
    font-size: 13px;
    line-height: 1.6;
  }
  .heading {
    gap: 6px;
    color: var(--accent-text);
    margin-block-end: 4px;
    font-size: 12px;
  }
  .body {
    white-space: pre-wrap;
  }
</style>
