import { describe, expect, it } from 'vitest'
import {
  SHORTCUT_ACTIONS,
  eventShortcut,
  formatShortcut,
  matchesBinding,
  nativeAccelerator,
  normalizeShortcut,
  normalizeShortcuts,
  reservedShortcut,
  shortcutBindings,
  shortcutConflicts
} from '../../src/shared/shortcuts'
import { flattenDict } from '$lib/i18n/keys'
import zh from '$lib/i18n/zh'
const event = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra
})
describe('本机快捷键配置和范围', () => {
  it('没有键名的输入事件不触发快捷键', () => {
    const { key: _key, ...input } = event('s', { ctrlKey: true, code: 'KeyS' })
    expect(eventShortcut(input)).toBeNull()
    expect(matchesBinding('save', input)).toBe(false)
    expect(eventShortcut({ ...input, key: '' })).toBeNull()
  })
  it('所有动作名对应实际九语字典的键，动作ID不重复', () => {
    const dict = flattenDict(zh)
    expect(new Set(SHORTCUT_ACTIONS.map((a) => a.id)).size).toBe(SHORTCUT_ACTIONS.length)
    for (const action of SHORTCUT_ACTIONS) expect(dict[action.label], action.id).toBeTruthy()
  })
  it('旧偏好沿用默认，明确清空与删除覆盖有不同语义', () => {
    expect(shortcutBindings('save', normalizeShortcuts(undefined))).toEqual(['Mod+S'])
    expect(shortcutBindings('save', normalizeShortcuts({ save: [] }))).toEqual([])
    expect(shortcutBindings('redo')).toEqual(['Mod+Y', 'Mod+Shift+Z'])
  })
  it('非法非空值不吞掉原默认键，未知动作和危险键不进入配置', () => {
    expect(
      normalizeShortcuts({
        save: ['nonsense'],
        open: 'Ctrl+O',
        constructor: ['F2'],
        guide: ['Alt+F4']
      })
    ).toEqual({})
    expect(normalizeShortcuts({ save: ['Ctrl+Q'] }, false).save).toEqual(['Ctrl+Q'])
    expect(normalizeShortcuts({ save: ['Mod+Q'] }, false).save).toEqual(['Mod+Q'])
    expect(normalizeShortcuts({ save: ['Mod+Q'] }, true)).toEqual({})
  })
  it('组合归一、别名和按平台的Mod处理准确', () => {
    expect(normalizeShortcut('shift + control + s')).toBe('Ctrl+Shift+S')
    expect(normalizeShortcut('CmdOrCtrl+ArrowLeft')).toBe('Mod+Left')
    expect(matchesBinding('save', event('s', { ctrlKey: true }))).toBe(true)
    expect(matchesBinding('save', event('s', { metaKey: true }), {}, true)).toBe(true)
    expect(matchesBinding('save', event('s', { ctrlKey: true }), {}, true)).toBe(false)
    expect(matchesBinding('saveAs', event('S', { ctrlKey: true, shiftKey: true }))).toBe(true)
  })
  it('拉丁布局按实际字符，非拉丁命令按物理键回退，组合输入不触发', () => {
    expect(matchesBinding('undo', event('z', { code: 'KeyY', ctrlKey: true }))).toBe(true)
    expect(matchesBinding('save', event('ы', { code: 'KeyS', ctrlKey: true }))).toBe(true)
    expect(eventShortcut(event('Dead', { code: 'Quote', ctrlKey: true }))).toBeNull()
    expect(eventShortcut(event('s', { ctrlKey: true, isComposing: true }))).toBeNull()
    expect(
      eventShortcut(event('s', { ctrlKey: true, altKey: true, getModifierState: () => true }))
    ).toBeNull()
  })
  it('主键区、小键盘与Mac异体减号保持原缩放组合', () => {
    expect(
      matchesBinding('zoomIn', event('+', { code: 'Equal', ctrlKey: true, shiftKey: true }))
    ).toBe(true)
    expect(matchesBinding('zoomIn', event('+', { code: 'NumpadAdd', ctrlKey: true }))).toBe(true)
    expect(matchesBinding('zoomOut', event('−', { metaKey: true }), {}, true)).toBe(true)
    expect(
      matchesBinding('zoomOut', event('Unidentified', { code: 'Minus', metaKey: true }), {}, true)
    ).toBe(true)
    expect(matchesBinding('zoomOut', event('-', { code: 'NumpadSubtract', ctrlKey: true }))).toBe(
      true
    )
    expect(matchesBinding('zoomReset', event('0', { code: 'Numpad0', ctrlKey: true }))).toBe(true)
  })
  it('重绑和清空后旧按键不再命中，可同时添加多个新组合', () => {
    const config = { save: ['Ctrl+Alt+S', 'F9'] }
    expect(matchesBinding('save', event('s', { ctrlKey: true }), config)).toBe(false)
    expect(matchesBinding('save', event('s', { ctrlKey: true, altKey: true }), config)).toBe(true)
    expect(matchesBinding('save', event('F9'), config)).toBe(true)
    expect(matchesBinding('save', event('s', { ctrlKey: true }), { save: [] })).toBe(false)
    expect(nativeAccelerator('save', config)).toBe('Ctrl+Alt+S')
    expect(nativeAccelerator('save', { save: [] })).toBeUndefined()
  })
  it('冲突按实际重叠范围检查，图形模态与工程保存可共用键', () => {
    expect(shortcutConflicts('open', 'Ctrl+S')).toContain('save')
    expect(shortcutConflicts('save', 'Mod+S')).not.toContain('glyphSave')
    expect(shortcutConflicts('glyphSave', 'Mod+S')).not.toContain('save')
    expect(shortcutConflicts('glyphSelectAll', 'Mod+Z')).toContain('undo')
    expect(shortcutConflicts('recordCopy', 'Mod+V')).toContain('recordPaste')
    expect(shortcutConflicts('galleryNext', 'Down')).not.toContain('recordNext')
  })
  it('文本基础键不允许无修饰改作命令，退出保留但缩放可改', () => {
    for (const key of ['Enter', 'Escape', 'Tab', 'Space', 'Shift+Enter'])
      expect(normalizeShortcut(key)).toBeNull()
    expect(normalizeShortcut('Mod+Enter')).toBe('Mod+Enter')
    expect(reservedShortcut('Mod+Q', true)).toBe(true)
    expect(reservedShortcut('Mod+Q', false)).toBe(false)
    expect(reservedShortcut('Mod+-')).toBe(false)
  })
  it('显示、原生菜单和数据持久化往返使用真实的已分配组合', () => {
    const config = normalizeShortcuts(
      JSON.parse(JSON.stringify({ save: ['Mod+Alt+S'], recordNext: ['J'] }))
    )
    expect(config).toEqual({ save: ['Mod+Alt+S'], recordNext: ['J'] })
    expect(nativeAccelerator('save', config)).toBe('CmdOrCtrl+Alt+S')
    expect(formatShortcut('Mod+Shift+S')).toBe('Ctrl+Shift+S')
    expect(formatShortcut('Mod+Left', true)).toBe('⌘+←')
  })
})
