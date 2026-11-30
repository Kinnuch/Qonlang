import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  matchesBinding,
  shortcutConflicts,
  type ShortcutOverrides
} from '../../src/shared/shortcuts'
const h = vi.hoisted(() => ({
  editable: false,
  selected: '',
  mac: true,
  config: {} as ShortcutOverrides,
  capture: { active: false },
  ui: {
    paletteOpen: false,
    supportOpen: false,
    confirmReq: null,
    promptReq: null,
    chooseReq: null,
    syntaxOpen: false
  },
  project: { project: {} as object | null },
  run: vi.fn()
}))
vi.mock('$lib/state/ui.svelte', () => ({ ui: h.ui }))
vi.mock('$lib/state/project.svelte', () => ({ projectState: h.project }))
vi.mock('$lib/state/menuActions', () => ({ menuActionAvailable: () => true, runMenuAction: h.run }))
vi.mock('$lib/state/shortcuts.svelte', async () => {
  const actual = await import('$lib/ui/nativeEditing')
  return {
    isEditableTarget: () => h.editable,
    nativeTextShortcut: actual.nativeTextShortcut,
    shortcutMac: () => h.mac,
    shortcutCapture: h.capture,
    matchesShortcut: (id: Parameters<typeof matchesBinding>[0], event: KeyboardEvent) =>
      matchesBinding(id, event, h.config, h.mac) &&
      !shortcutConflicts(
        id,
        (event.metaKey ? 'Meta+' : 'Ctrl+') + event.key.toUpperCase(),
        h.config,
        h.mac
      ).length
  }
})
import { dispatchShortcut } from '$lib/state/shortcutDispatcher'
class Target {
  closest(): null {
    return null
  }
}
function event(key: string, extra: Partial<KeyboardEvent> = {}): KeyboardEvent {
  const e = {
    key,
    code: 'Key' + key.toUpperCase(),
    ctrlKey: false,
    metaKey: true,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    repeat: false,
    isComposing: false,
    keyCode: 0,
    target: new Target(),
    ...extra,
    preventDefault: vi.fn(() => {
      e.defaultPrevented = true
    })
  }
  return e as unknown as KeyboardEvent
}
beforeEach(() => {
  h.editable = false
  h.selected = ''
  h.mac = true
  h.config = {}
  h.capture.active = false
  h.ui.paletteOpen = h.ui.supportOpen = h.ui.syntaxOpen = false
  h.project.project = {}
  h.run.mockClear()
  vi.stubGlobal('Element', Target)
  vi.stubGlobal('document', {
    querySelector: () => null,
    getSelection: () => ({ toString: () => h.selected })
  })
})
afterEach(() => vi.unstubAllGlobals())
describe('renderer native and project shortcut boundaries', () => {
  it.each(['a', 'c', 'x', 'v', 'z', 'y'])('does not prevent native Cmd+%s in an editor', (key) => {
    h.editable = true
    const e = event(key)
    dispatchShortcut(e)
    expect(e.defaultPrevented).toBe(false)
    expect(h.run).not.toHaveBeenCalled()
  })
  it('keeps a remapped application command from stealing native copy in an input or readonly selection', () => {
    h.config = { recordCopy: [], palette: ['Mod+C'] }
    for (const editable of [true, false]) {
      h.editable = editable
      h.selected = editable ? '' : 'Selected public text'
      const e = event('c')
      dispatchShortcut(e)
      expect(e.defaultPrevented).toBe(false)
      expect(h.run).not.toHaveBeenCalled()
    }
  })
  it('still executes that custom command once in a genuine non-text scope', () => {
    h.config = { recordCopy: [], palette: ['Mod+C'] }
    const e = event('c')
    dispatchShortcut(e)
    expect(e.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.run).toHaveBeenCalledExactlyOnceWith('palette')
  })
  it('keeps project undo available when ordinary body text is selected', () => {
    h.selected = 'Body text'
    const e = event('z')
    dispatchShortcut(e)
    expect(h.run).toHaveBeenCalledExactlyOnceWith('undo')
  })
  it('allows an explicit application save inside an input and suppresses real binding conflicts', () => {
    h.editable = true
    dispatchShortcut(event('s'))
    expect(h.run).toHaveBeenCalledExactlyOnceWith('save')
    h.run.mockClear()
    h.editable = false
    h.config = { save: ['Mod+Z'] }
    dispatchShortcut(event('z'))
    expect(h.run).not.toHaveBeenCalled()
  })
  it('lets the shortcut recorder and composing input own their keys', () => {
    for (const e of [event('s', { isComposing: true }), event('s', { keyCode: 229 })])
      dispatchShortcut(e)
    h.capture.active = true
    dispatchShortcut(event('s'))
    expect(h.run).not.toHaveBeenCalled()
  })
})
