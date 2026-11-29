import { describe, it, expect } from 'vitest'
import { validContextMenu } from '../../src/shared/context-menu'
import {
  nativeAccelerator,
  SHORTCUT_ACTIONS,
  type ShortcutAction
} from '../../src/shared/shortcuts'
describe('native context menu bridge input', () => {
  it('accepts labels, application actions, accelerators and native checkbox state', () => {
    expect(
      validContextMenu({
        id: 'menu',
        x: 10,
        y: 20,
        items: [
          { id: 'copy', label: 'Copy', shortcut: 'CmdOrCtrl+C' },
          { id: 'sep', label: '', type: 'separator' },
          { id: 'subtree', label: 'Include children', type: 'checkbox', checked: true }
        ]
      })
    ).toBe(true)
  })
  it('accepts the complete default action catalog, including the Help shortcut added in 1.1.3', () => {
    expect(
      validContextMenu({
        id: 'defaults',
        x: 0,
        y: 0,
        items: SHORTCUT_ACTIONS.map((action) => ({
          id: action.id,
          label: action.label,
          shortcut: nativeAccelerator(action.id)
        }))
      })
    ).toBe(true)
  })
  it.each(['F9', 'Ctrl+Alt+H', 'CmdOrCtrl+Shift+Y', 'Command+Shift+K', 'CmdOrCtrl+Plus'])(
    'keeps the menu usable after rebinding Help to %s',
    (shortcut) => {
      const configured = nativeAccelerator('guide' as ShortcutAction, { guide: [shortcut] })
      expect(
        validContextMenu({
          id: 'custom',
          x: 1,
          y: 2,
          items: [{ id: 'guide', label: 'Help', shortcut: configured }]
        })
      ).toBe(true)
    }
  )
  it('rejects unsupported shortcuts, unbounded labels and malformed data', () => {
    for (const value of [
      null,
      { id: 'x', x: NaN, y: 1, items: [] },
      { id: 'x', x: 1, y: 1, items: [{ id: 'x', label: 'x', shortcut: 'Alt+F4' }] },
      { id: 'x', x: 1, y: 1, items: [{ id: 'x', label: 'x', shortcut: 'Command+Q' }] },
      { id: 'x', x: 1, y: 1, items: [{ id: 'x', label: 'x', shortcut: 'Ctrl++S' }] },
      { id: 'x', x: 1, y: 1, items: [{ id: 'x', label: 'x', shortcut: 'process.exit()' }] },
      { id: 'x', x: 1, y: 1, items: [{ id: 'x', label: 'x'.repeat(241) }] },
      { id: 'x', x: 1, y: 1, items: [{ id: 'x', label: 'x', type: 'submenu' }] }
    ])
      expect(validContextMenu(value)).toBe(false)
  })
})
