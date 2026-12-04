import { moduleWindows } from '$lib/state/moduleWindows.svelte'
import type { Section } from '$lib/state/ui.svelte'
import { platform } from '$lib/platform'
export type ModuleDragOptions = {
  section: Section
  onstart?: () => void
  onmove?: (event: PointerEvent) => void
  ondrop?: (event: PointerEvent) => boolean
  onend?: () => void
}
/** 指针捕获兼顾页签排序与跨原生窗口交接；Escape/丢失捕获只取消。 */
export function moduleDrag(
  node: HTMLElement,
  value: Section | ModuleDragOptions
): { update: (next: Section | ModuleDragOptions) => void; destroy: () => void } {
  let cleanup: () => void = () => {},
    suppress = false
  const options = (): ModuleDragOptions => (typeof value === 'string' ? { section: value } : value)
  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || (platform.kind !== 'electron' && !options().ondrop)) return
    cleanup()
    const x = event.clientX,
      y = event.clientY,
      id = event.pointerId,
      current = options()
    let dragging = false,
      ghost: HTMLElement | null = null,
      lastProbe = 0
    const finish = (drop: boolean, e?: PointerEvent): void => {
      if (dragging) {
        suppress = true
        setTimeout(() => {
          suppress = false
        }, 0)
      }
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('keydown', key, true)
      node.removeEventListener('lostpointercapture', cancel)
      if (node.hasPointerCapture(id)) node.releasePointerCapture(id)
      ghost?.remove()
      node.classList.remove('module-dragging')
      cleanup = () => {}
      moduleWindows.previewDrop(null)
      if (drop && dragging && e) {
        const handled = current.ondrop?.(e)
        if (!handled && platform.kind === 'electron')
          void moduleWindows.drop(current.section, e.screenX, e.screenY)
      }
      current.onend?.()
    }
    const move = (e: PointerEvent): void => {
      if (e.pointerId !== id) return
      if (!dragging && Math.hypot(e.clientX - x, e.clientY - y) > 8) {
        dragging = true
        node.setPointerCapture(id)
        ghost = document.createElement('div')
        ghost.textContent = node.textContent?.trim() ?? ''
        ghost.setAttribute('aria-hidden', 'true')
        ghost.inert = true
        Object.assign(ghost.style, {
          position: 'fixed',
          pointerEvents: 'none',
          zIndex: '1900',
          opacity: '.9',
          padding: '8px 12px',
          border: '1px solid var(--accent)',
          borderRadius: '6px',
          background: 'var(--bg-elev)',
          color: 'var(--text)',
          font: 'inherit',
          maxWidth: '240px',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis'
        })
        document.body.appendChild(ghost)
        node.classList.add('module-dragging')
        current.onstart?.()
      }
      if (dragging) {
        e.preventDefault()
        current.onmove?.(e)
        if (ghost) {
          ghost.style.left = e.clientX + 12 + 'px'
          ghost.style.top = e.clientY + 12 + 'px'
        }
        if (performance.now() - lastProbe > 60) {
          lastProbe = performance.now()
          moduleWindows.previewDrop(current.section, e.screenX, e.screenY)
        }
      }
    }
    const up = (e: PointerEvent): void => {
      if (e.pointerId === id) finish(true, e)
    }
    const cancel = (): void => finish(false)
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        finish(false)
      }
    }
    cleanup = cancel
    window.addEventListener('pointermove', move, { capture: true, passive: false })
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('keydown', key, true)
    node.addEventListener('lostpointercapture', cancel)
  }
  const click = (event: MouseEvent): void => {
    if (suppress) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }
  node.addEventListener('pointerdown', down)
  node.addEventListener('click', click, true)
  return {
    update: (next) => {
      value = next
    },
    destroy: () => {
      cleanup()
      node.removeEventListener('pointerdown', down)
      node.removeEventListener('click', click, true)
    }
  }
}
