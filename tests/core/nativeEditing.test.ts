import { describe, expect, it } from 'vitest'
import { nativeTextShortcut, selectedTextCopy } from '$lib/ui/nativeEditing'
import type { ShortcutKeyEvent } from '../../src/shared/shortcuts'
const key = (key: string | undefined, extra: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra
})

describe('native text keys', () => {
  it.each(['a', 'c', 'x', 'v', 'z', 'y'])(
    'preserves both platform text-edit modifier variants for %s',
    (name) => {
      expect(nativeTextShortcut(key(name, { metaKey: true }))).toBe(true)
      expect(nativeTextShortcut(key(name, { ctrlKey: true }))).toBe(true)
    }
  )
  it('retains redo, cursor navigation, deletion and Option character input', () => {
    expect(nativeTextShortcut(key('Z', { metaKey: true, shiftKey: true }))).toBe(true)
    for (const name of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace', 'Delete'])
      expect(nativeTextShortcut(key(name, { metaKey: true }))).toBe(true)
    expect(nativeTextShortcut(key('å', { altKey: true }))).toBe(true)
    expect(nativeTextShortcut(key('s', { metaKey: true }))).toBe(false)
  })
  it('only native Copy owns a plain readonly text selection; record undo and custom keys stay available', () => {
    expect(selectedTextCopy(key('c', { metaKey: true }), true, true)).toBe(true)
    expect(selectedTextCopy(key('c', { ctrlKey: true }), true, false)).toBe(true)
    expect(selectedTextCopy(key('c', { ctrlKey: true }), true, true)).toBe(false)
    expect(selectedTextCopy(key('c', { metaKey: true }), false, true)).toBe(false)
    for (const name of ['z', 'v', 'a', 's'])
      expect(selectedTextCopy(key(name, { metaKey: true }), true, true)).toBe(false)
    expect(selectedTextCopy(key('C', { metaKey: true, shiftKey: true }), true, true)).toBe(false)
  })
  it('ignores missing names, composition and AltGraph rather than manufacturing a copy command', () => {
    expect(selectedTextCopy(key(undefined, { metaKey: true }), true, true)).toBe(false)
    expect(selectedTextCopy(key('c', { metaKey: true, isComposing: true }), true, true)).toBe(false)
    expect(selectedTextCopy({ ...key('c', { metaKey: true }), keyCode: 229 }, true, true)).toBe(
      false
    )
    expect(
      selectedTextCopy(
        key('c', { ctrlKey: true, altKey: true, getModifierState: () => true }),
        true,
        false
      )
    ).toBe(false)
  })
})
