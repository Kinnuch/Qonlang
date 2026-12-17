import { describe, expect, it, vi } from 'vitest'
import { directoryOpenDrag } from '$lib/ui/directoryOpenDrag'
import type { ProjectRecordKind } from '$lib/core/projectFolders'

function fixture(kind: ProjectRecordKind) {
  const mime = 'text/x-qonlang-' + kind
  const payload = JSON.stringify({ projectId: 'project', id: 'picked' })
  const target = Object.assign(new EventTarget(), {
    dataset: {} as Record<string, string>,
    isConnected: true
  })
  const ownerDocument = Object.assign(new EventTarget(), {
    querySelector: (selector: string) =>
      selector === '[data-directory-open-target="' + kind + '"]' ? target : null
  })
  const source = Object.assign(new EventTarget(), { isConnected: true, ownerDocument })
  const open = vi.fn()
  const end = directoryOpenDrag(source as unknown as HTMLElement, kind, mime, payload, '打开', open)
  function drag(type: string, raw = payload, format = mime) {
    const dataTransfer = {
      types: [format],
      dropEffect: 'none',
      getData: (key: string) => (key === format ? raw : '')
    }
    const event = Object.assign(new Event(type, { cancelable: true }), { dataTransfer })
    target.dispatchEvent(event)
    return event
  }
  return { target, source, open, drag, end }
}

describe('从检视器拖到主区打开记录', () => {
  it.each(['doc', 'phrase', 'sentence'] as const)('%s 松开时只打开一次，结束后释放落点', (kind) => {
    const { drag, target, open } = fixture(kind)
    const over = drag('dragover')
    expect(over.defaultPrevented).toBe(true)
    expect(over.dataTransfer.dropEffect).toBe('link')
    expect(target.dataset.directoryOpening).toBe('打开')
    expect(open).not.toHaveBeenCalled()
    expect(drag('drop').defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(target.dataset.directoryOpening).toBeUndefined()
    expect(drag('drop').defaultPrevented).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('批量、外部文件和纯文本交由原来的处理器处理', () => {
    const { drag, open, end, target } = fixture('doc')
    for (const mime of [
      'text/x-qonlang-directory-batch',
      'text/x-qonlang-phrase',
      'Files',
      'text/plain'
    ]) {
      expect(drag('dragover', '', mime).defaultPrevented).toBe(false)
      expect(drag('drop', '', mime).defaultPrevented).toBe(false)
    }
    expect(target.dataset.directoryOpening).toBeUndefined()
    expect(open).not.toHaveBeenCalled()
    end()
  })
  it('取消、数据不匹配或原条目被卸载时不跳转', () => {
    for (const action of ['cancel', 'wrong', 'detached', 'dispose']) {
      const { drag, source, target, end, open } = fixture('sentence')
      drag('dragenter')
      if (action === 'cancel') source.dispatchEvent(new Event('dragend'))
      if (action === 'detached') source.isConnected = false
      if (action === 'dispose') end()
      drag('drop', action === 'wrong' ? 'foreign' : undefined)
      expect(open).not.toHaveBeenCalled()
      expect(target.dataset.directoryOpening).toBeUndefined()
    }
  })
})
