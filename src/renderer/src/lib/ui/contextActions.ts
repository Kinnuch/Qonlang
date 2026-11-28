import { runMenuAction } from '$lib/state/menuActions'
import { t } from '$lib/i18n/index.svelte'
import type { ContextMenuItem, MenuAction } from '$lib/platform'
import { shortcutAccelerator } from '$lib/state/shortcuts.svelte'
import { SHORTCUT_ACTIONS, type ShortcutAction } from '../../../../shared/shortcuts'
export interface ContextAction extends ContextMenuItem {
  run?: () => unknown
  danger?: boolean
}
export function actionShortcut(label: string): string | undefined {
  return new Map([
    [t('clipboard.copy'), shortcutAccelerator('recordCopy')],
    [t('clipboard.cut'), shortcutAccelerator('recordCut')],
    [t('clipboard.paste'), shortcutAccelerator('recordPaste')],
    [t('clipboard.confirmSelected'), shortcutAccelerator('recordConfirm')]
  ]).get(label)
}
export function standardContextActions(): ContextAction[] {
  const commands: { action: MenuAction; label: string; shortcut?: string; separator?: boolean }[] =
    [
      { action: 'undo', label: 'undoChange', shortcut: 'CmdOrCtrl+Z' },
      { action: 'redo', label: 'redo', shortcut: 'CmdOrCtrl+Y' },
      { action: 'back', label: 'back', shortcut: 'Alt+Left' },
      { action: 'palette', label: 'palette', shortcut: 'CmdOrCtrl+K', separator: true },
      { action: 'chars', label: 'chars', shortcut: 'CmdOrCtrl+I' },
      { action: 'save', label: 'save', shortcut: 'CmdOrCtrl+S' },
      { action: 'saveAs', label: 'saveAs', shortcut: 'CmdOrCtrl+Shift+S' },
      { action: 'guide', label: 'guide', separator: true }
    ]
  return commands.flatMap((c, index) => [
    ...(c.separator
      ? [{ id: 'standard-separator-' + index, label: '', type: 'separator' as const }]
      : []),
    {
      id: 'command:' + c.action,
      label: t(`native.${c.label}`),
      shortcut: SHORTCUT_ACTIONS.some((action) => action.id === c.action)
        ? shortcutAccelerator(c.action as ShortcutAction)
        : c.shortcut,
      run: () => runMenuAction(c.action)
    }
  ])
}
export function completeContextActions(
  items: ContextAction[],
  remove?: ContextAction
): ContextAction[] {
  return [
    ...items,
    ...(items.length ? [{ id: 'standard-before', label: '', type: 'separator' as const }] : []),
    ...standardContextActions(),
    ...(remove ? [{ id: 'delete-before', label: '', type: 'separator' as const }, remove] : [])
  ]
}
