import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureDocumentPosition, restoreDocumentPosition } from '$lib/ui/documentPosition'

function page() {
  let nonce = 0
  const frames = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nonce, callback)
    return nonce
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const frame = (): void => {
    const awaiting = [...frames.values()]
    frames.clear()
    for (const callback of awaiting) callback(0)
  }
  const links = [80, 1480].map((top) => ({
    top,
    isConnected: true,
    dataset: { id: 'repeat' },
    getBoundingClientRect(): { top: number; bottom: number } {
      const y = this.top + 100 - pane.scrollTop
      return { top: y, bottom: y + 21 }
    }
  }))
  const pane = Object.assign(new EventTarget(), {
    isConnected: true,
    dataset: { readerId: 'document' },
    scrollTop: 1210.5,
    scrollLeft: 24.25,
    getBoundingClientRect: () => ({ top: 100, bottom: 620 }),
    contains: () => true,
    querySelectorAll: () => links
  })
  vi.stubGlobal('document', {
    querySelector: (selector: string) => (selector.includes('preview') ? pane : null),
    activeElement: { closest: () => links[1] }
  })
  return { frame, pane, links }
}
afterEach(() => vi.unstubAllGlobals())

describe('文档跳转与返回', () => {
  it('保存每次跳转的原始像素，若上方重新排版则追踪被点击的同名链接', () => {
    const { pane, links, frame } = page()
    const before = captureDocumentPosition('document')!
    expect(before.preview).toEqual({
      top: 1210.5,
      left: 24.25,
      anchor: { id: 'repeat', occurrence: 1, offset: 269.5 }
    })
    pane.scrollTop = 0
    pane.scrollLeft = 0
    restoreDocumentPosition('document', before)
    frame()
    expect(pane.scrollTop).toBe(1210.5)
    expect(pane.scrollLeft).toBe(24.25)
    links[1].top += 90
    frame()
    expect(pane.scrollTop).toBe(1300.5)
    pane.dispatchEvent(new Event('wheel'))
    pane.scrollTop = 1520
    frame()
    expect(pane.scrollTop).toBe(1520)
  })
  it('仅恢复当前文档，链接被删时退回原始位置，新选页不会被旧定位抢走', () => {
    const { pane, links, frame } = page()
    expect(captureDocumentPosition('different')).toBeUndefined()
    const before = captureDocumentPosition('document')!
    links.pop()
    pane.scrollTop = 0
    restoreDocumentPosition('document', before)
    frame()
    expect(pane.scrollTop).toBe(before.preview!.top)
    restoreDocumentPosition('document', before)
    pane.dataset.readerId = 'new'
    pane.scrollTop = 310
    frame()
    expect(pane.scrollTop).toBe(310)
  })
})
