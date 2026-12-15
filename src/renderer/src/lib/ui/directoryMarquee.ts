import { matchesShortcut } from '$lib/state/shortcuts.svelte'
import {
  marqueeHits,
  marqueeSelection,
  type DirectorySelection
} from '$lib/core/directorySelection'

interface Interaction {
  enabled: boolean
  scope: string
  get: () => DirectorySelection
  set: (value: DirectorySelection) => void
}

// 空白和卡片内边距可直接框选。保留拖动图标、标题和已选条目的原生移动手势。
export function directoryMarquee(
  grid: HTMLElement,
  initial: Interaction
): {
  update: (next: Interaction) => void
  destroy: () => void
} {
  let state = initial
  let stop: (revert: boolean) => void = () => {}
  function start(event: PointerEvent): void {
    if (
      !state.enabled ||
      event.button !== 0 ||
      event.pointerType === 'touch' ||
      !event.isPrimary ||
      !grid.isConnected
    )
      return
    // Portal 在 action 初始化之后才把组件移入检视器，鼠标按下时再定位滚动容器。
    const host = grid.closest<HTMLElement>('#inspector-slot') ?? grid.parentElement!
    const target = event.target
    if (!(target instanceof Element) || target.closest('.more,.detail-heading')) return
    const bounds = grid.getBoundingClientRect()
    if (
      !grid.contains(target) &&
      !(
        (target === host || target === grid.parentElement) &&
        event.clientY >= bounds.top - 6 &&
        event.clientX < host.getBoundingClientRect().left + host.clientWidth
      )
    )
      return
    const row = target.closest<HTMLElement>('[data-directory-key]')
    const modifiers = event.ctrlKey || event.metaKey || event.shiftKey
    if (
      row &&
      !modifiers &&
      !target.closest('[data-directory-check]') &&
      (row.classList.contains('picked') || target.closest('svg,strong,small,time,span')) &&
      row.draggable
    )
      return
    if (!row && target.closest('button')) return
    stop(true)
    const previous = state.get()
    const startX = event.clientX - bounds.left + grid.scrollLeft
    const startY = event.clientY - bounds.top
    let x = event.clientX,
      y = event.clientY
    let frame = 0
    let cancelled = false
    let overlay: HTMLDivElement | null = null
    const panel = grid.parentElement!
    const toolbar = panel.querySelector<HTMLElement>('[data-directory-bulk]')
    const canDrag = row?.draggable
    if (row) row.draggable = false
    function paint(): void {
      frame = 0
      if (!overlay || cancelled) return
      if (!grid.isConnected || !host.getClientRects().length) {
        stop(true)
        return
      }
      const viewport = host.getBoundingClientRect()
      const top = Math.max(viewport.top, toolbar?.getBoundingClientRect().bottom ?? viewport.top)
      const dy =
        y > viewport.bottom - 24
          ? Math.min(24, Math.ceil((y - viewport.bottom + 24) / 2))
          : y < top + 24
            ? -Math.min(24, Math.ceil((top + 24 - y) / 2))
            : 0
      if (dy) host.scrollTop += dy
      const rect = grid.getBoundingClientRect()
      const ox = rect.left + startX - grid.scrollLeft,
        oy = rect.top + startY
      // 滚动过的起点仍属于选区。只约束活动端点，吸顶工具栏后方或面板外的条目不会误选。
      const visibleLeft = Math.max(viewport.left, rect.left)
      const visibleRight = Math.min(viewport.right, rect.right)
      const visibleTop = Math.max(
        viewport.top,
        rect.top,
        toolbar?.getBoundingClientRect().bottom ?? viewport.top
      )
      const visibleBottom = Math.min(viewport.bottom, rect.bottom)
      const endX = Math.max(visibleLeft, Math.min(visibleRight, x))
      const endY = Math.max(visibleTop, Math.min(visibleBottom, y))
      const box = {
        left: Math.min(ox, endX),
        right: Math.max(ox, endX),
        top: Math.min(oy, endY),
        bottom: Math.max(oy, endY)
      }
      const left = Math.max(visibleLeft, box.left),
        upper = Math.max(visibleTop, box.top)
      Object.assign(overlay.style, {
        left: left + 'px',
        top: upper + 'px',
        width: Math.max(0, Math.min(visibleRight, box.right) - left) + 'px',
        height: Math.max(0, Math.min(visibleBottom, box.bottom) - upper) + 'px'
      })
      const hits: string[] = []
      for (const item of grid.querySelectorAll<HTMLElement>('[data-directory-key]')) {
        if (marqueeHits(box, item.getBoundingClientRect())) hits.push(item.dataset.directoryKey!)
      }
      state.set(marqueeSelection(previous, hits, event))
      if (dy) frame = requestAnimationFrame(paint)
    }
    function move(e: PointerEvent): void {
      if (cancelled || e.pointerId !== event.pointerId) return
      x = e.clientX
      y = e.clientY
      if (!overlay) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < 5) return
        panel.focus({ preventScroll: true })
        if (grid.hasPointerCapture(event.pointerId) === false && e.buttons)
          grid.setPointerCapture(event.pointerId)
        overlay = document.createElement('div')
        overlay.setAttribute('data-directory-marquee', '')
        Object.assign(overlay.style, {
          position: 'fixed',
          pointerEvents: 'none',
          zIndex: '1200',
          border: '1px solid var(--accent)',
          background: 'color-mix(in srgb, var(--accent) 13%, transparent)',
          borderRadius: '3px'
        })
        document.body.append(overlay)
      }
      if (!frame) frame = requestAnimationFrame(paint)
    }
    function up(e: PointerEvent): void {
      if (e.pointerId !== event.pointerId) return
      if (cancelled) {
        stop(false)
        return
      }
      if (overlay) {
        x = e.clientX
        y = e.clientY
        cancelAnimationFrame(frame)
        paint()
      } else if (!row && !modifiers) {
        state.set({ keys: new Set(), anchor: null })
      }
      stop(false)
    }
    const cancel = (): void => stop(true)
    // 拖框中的高亮只是预选，鼠标松开前不能拿来复制或删除。
    function blockClipboard(e: ClipboardEvent): void {
      if (!overlay) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    function key(e: KeyboardEvent): void {
      if (!overlay) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!cancelled) {
          // 继续捕获到鼠标释放，避免长按 Esc 后松手将点击传给原卡片。
          cancelled = true
          cancelAnimationFrame(frame)
          overlay.remove()
          state.set(previous)
        }
        return
      }
      if (
        e.key === 'Delete' ||
        e.key === ' ' ||
        ((e.ctrlKey || e.metaKey) && ['a', 'c', 'x', 'v'].includes(e.key.toLowerCase())) ||
        (['recordCopy', 'recordCut', 'recordPaste', 'recordDelete', 'recordConfirm'] as const).some(
          (command) => matchesShortcut(command, e)
        )
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    function preventClick(e: MouseEvent): void {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    function scroll(): void {
      if (overlay && !cancelled && !frame) frame = requestAnimationFrame(paint)
    }
    stop = (revert): void => {
      stop = () => {}
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
      for (const name of ['copy', 'cut', 'paste'] as const)
        window.removeEventListener(name, blockClipboard, true)
      host.removeEventListener('scroll', scroll)
      cancelAnimationFrame(frame)
      if (row) row.draggable = !!canDrag
      if (overlay) {
        overlay.remove()
        if (revert) state.set(previous)
        if (grid.hasPointerCapture(event.pointerId)) grid.releasePointerCapture(event.pointerId)
        // 避免框选结束时的合成 click 直接打开条目。
        window.addEventListener('click', preventClick, true)
        setTimeout(() => window.removeEventListener('click', preventClick, true), 0)
      }
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('keydown', key, true)
    for (const name of ['copy', 'cut', 'paste'] as const)
      window.addEventListener(name, blockClipboard, true)
    window.addEventListener('blur', cancel)
    host.addEventListener('scroll', scroll)
  }
  document.addEventListener('pointerdown', start, true)
  return {
    update(next) {
      if (!next.enabled || next.scope !== state.scope) stop(true)
      state = next
    },
    destroy() {
      stop(false)
      document.removeEventListener('pointerdown', start, true)
    }
  }
}
