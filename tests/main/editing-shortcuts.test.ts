import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import {
  applicationMenuAccelerator,
  nativeEditingShortcut,
  setTextEditing,
  textEditing
} from '../../src/main/editing-shortcuts'
import type { ShortcutKeyEvent } from '../../src/shared/shortcuts'

const event = (key: string, shift = false): ShortcutKeyEvent => ({
  key,
  code: 'Key' + key.toUpperCase(),
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: shift
})
describe('Mac原生编辑与应用菜单键隔离', () => {
  it.each(['c', 'x', 'v', 'a', 'z', 'y'])('文本焦点放行Cmd+%s而不放行额外修饰键', (key) => {
    const focus = { editable: true, selectedText: false }
    expect(nativeEditingShortcut(event(key), focus)).toBe(true)
    expect(nativeEditingShortcut({ ...event(key), altKey: true }, focus)).toBe(false)
    expect(nativeEditingShortcut({ ...event(key), ctrlKey: true }, focus)).toBe(false)
    expect(nativeEditingShortcut({ ...event(key), metaKey: false, ctrlKey: true }, focus)).toBe(
      false
    )
    expect(nativeEditingShortcut({ ...event(key), isComposing: true }, focus)).toBe(false)
  })
  it('正文选区仅放行复制，文本重做兼容CmdShiftZ', () => {
    const text = { editable: false, selectedText: true }
    expect(nativeEditingShortcut(event('c'), text)).toBe(true)
    for (const key of ['x', 'v', 'a', 'z', 'y'])
      expect(nativeEditingShortcut(event(key), text)).toBe(false)
    expect(nativeEditingShortcut(event('z', true), text)).toBe(false)
    expect(nativeEditingShortcut(event('z', true), { editable: true, selectedText: false })).toBe(
      true
    )
    expect(nativeEditingShortcut(event('c'), { editable: false, selectedText: false })).toBe(false)
  })
  it('只保存逐窗口布尔焦点，拒绝无关字段和缺失字段', () => {
    const a = {} as WebContents,
      b = {} as WebContents
    expect(textEditing(a)).toEqual({ editable: false, selectedText: false })
    expect(setTextEditing(a, { editable: true, selectedText: false })).toBe(true)
    expect(textEditing(b)).toEqual({ editable: false, selectedText: false })
    for (const input of [
      null,
      [],
      true,
      {},
      Object.create({ editable: true, selectedText: true }),
      { editable: 'true', selectedText: false },
      { editable: false, selectedText: 1 },
      { editable: false, selectedText: false, text: 'must not receive text' }
    ])
      expect(setTextEditing(a, input)).toBe(false)
    expect(textEditing(a)).toEqual({ editable: true, selectedText: false })
    setTextEditing(a, { editable: false, selectedText: true })
    expect(textEditing(a)).toEqual({ editable: false, selectedText: true })
  })
  it('Mac应用菜单不再重复注册编辑键，改绑及Windows/Linux显示保持', () => {
    expect(applicationMenuAccelerator('undo', {}, true)).toBeUndefined()
    expect(applicationMenuAccelerator('redo', {}, true)).toBeUndefined()
    expect(applicationMenuAccelerator('save', { save: ['Mod+C'] }, true)).toBeUndefined()
    expect(applicationMenuAccelerator('undo', { undo: ['F6'] }, true)).toBe('F6')
    expect(applicationMenuAccelerator('undo', { undo: [] }, true)).toBeUndefined()
    expect(applicationMenuAccelerator('save', {}, true)).toBe('CmdOrCtrl+S')
    expect(applicationMenuAccelerator('undo', {}, false)).toBe('CmdOrCtrl+Z')
    expect(applicationMenuAccelerator('redo', {}, false)).toBe('CmdOrCtrl+Y')
  })
})
