/** 应用命令的唯一按键表；文本输入/系统窗口快捷键仍由原生控件处理。 */
export type ShortcutScope = 'global' | 'project' | 'records' | 'list' | 'gallery' | 'glyph' | 'docs'
export const SHORTCUT_ACTIONS = [
  { id: 'save', label: 'native.save', scope: 'project', keys: ['Mod+S'], editable: true },
  { id: 'saveAs', label: 'native.saveAs', scope: 'project', keys: ['Mod+Shift+S'], editable: true },
  { id: 'open', label: 'native.open', scope: 'global', keys: ['Mod+O'], editable: true },
  {
    id: 'renameProject',
    label: 'recentProjects.rename',
    scope: 'project',
    keys: [],
    editable: false
  },
  {
    id: 'copyProjectPath',
    label: 'shortcuts.copyPath',
    scope: 'project',
    keys: [],
    editable: false,
    desktop: true
  },
  { id: 'settings', label: 'nav.settings', scope: 'global', keys: ['Mod+,'], editable: true },
  { id: 'guide', label: 'native.guide', scope: 'global', keys: ['F1'], editable: true },
  { id: 'back', label: 'native.back', scope: 'project', keys: ['Alt+Left'], editable: false },
  { id: 'refresh', label: 'shortcuts.refresh', scope: 'project', keys: ['F5'], editable: true },
  {
    id: 'closeProject',
    label: 'dialog.closeProject',
    scope: 'project',
    keys: ['Mod+W'],
    editable: true
  },
  {
    id: 'inspector',
    label: 'shortcuts.inspector',
    scope: 'project',
    keys: ['Mod+\\'],
    editable: true
  },
  { id: 'palette', label: 'native.palette', scope: 'project', keys: ['Mod+K'], editable: true },
  { id: 'chars', label: 'native.chars', scope: 'global', keys: ['Mod+I'], editable: true },
  { id: 'undo', label: 'native.undoChange', scope: 'project', keys: ['Mod+Z'], editable: false },
  {
    id: 'redo',
    label: 'native.redo',
    scope: 'project',
    keys: ['Mod+Y', 'Mod+Shift+Z'],
    editable: false
  },
  { id: 'graphLocal', label: 'lexicon.graph', scope: 'project', keys: [], editable: false },
  { id: 'graphFull', label: 'graph.fullscreen', scope: 'project', keys: [], editable: false },
  {
    id: 'focusSearch',
    label: 'shortcuts.focusSearch',
    scope: 'project',
    keys: ['Mod+F'],
    editable: true
  },
  { id: 'saveLayout', label: 'shortcuts.saveLayout', scope: 'global', keys: [], editable: true },
  {
    id: 'zoomIn',
    label: 'native.zoomIn',
    scope: 'global',
    keys: ['Mod+=', 'Mod+Shift+=', 'Mod+Plus'],
    editable: true
  },
  { id: 'zoomOut', label: 'native.zoomOut', scope: 'global', keys: ['Mod+-'], editable: true },
  { id: 'zoomReset', label: 'native.resetZoom', scope: 'global', keys: ['Mod+0'], editable: true },
  { id: 'recordCopy', label: 'clipboard.copy', scope: 'records', keys: ['Mod+C'], editable: false },
  { id: 'recordCut', label: 'clipboard.cut', scope: 'records', keys: ['Mod+X'], editable: false },
  {
    id: 'recordPaste',
    label: 'clipboard.paste',
    scope: 'records',
    keys: ['Mod+V'],
    editable: false
  },
  {
    id: 'recordDelete',
    label: 'common.delete',
    scope: 'records',
    keys: ['Delete'],
    editable: false
  },
  {
    id: 'recordConfirm',
    label: 'clipboard.confirmSelected',
    scope: 'records',
    keys: ['Mod+Enter'],
    editable: false
  },
  {
    id: 'recordPrev',
    label: 'recordViews.previous',
    scope: 'list',
    keys: ['Up'],
    editable: false
  },
  {
    id: 'recordNext',
    label: 'recordViews.next',
    scope: 'list',
    keys: ['Down'],
    editable: false
  },
  {
    id: 'galleryPrev',
    label: 'recordViews.previous',
    scope: 'gallery',
    keys: ['Left'],
    editable: false
  },
  {
    id: 'galleryNext',
    label: 'recordViews.next',
    scope: 'gallery',
    keys: ['Right'],
    editable: false
  },
  {
    id: 'glyphSelectAll',
    label: 'native.selectAll',
    scope: 'glyph',
    keys: ['Mod+A'],
    editable: false
  },
  {
    id: 'glyphDelete',
    label: 'common.delete',
    scope: 'glyph',
    keys: ['Delete', 'Backspace'],
    editable: false
  },
  { id: 'glyphSave', label: 'common.save', scope: 'glyph', keys: ['Mod+S'], editable: false },
  { id: 'docInsertLink', label: 'docs.insertLink', scope: 'docs', keys: [], editable: true },
  {
    id: 'docInsertInternalLink',
    label: 'shortcuts.internalLink',
    scope: 'docs',
    keys: [],
    editable: true
  },
  {
    id: 'docOpenLink',
    label: 'shortcuts.openLink',
    scope: 'docs',
    keys: ['Alt+Enter'],
    editable: true
  }
] as const
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number]['id']
export type ShortcutOverrides = Partial<Record<ShortcutAction, string[]>>
const actions = new Map<string, (typeof SHORTCUT_ACTIONS)[number]>(
  SHORTCUT_ACTIONS.map((action) => [action.id, action])
)
const aliases: Record<string, string> = {
  control: 'Ctrl',
  ctrl: 'Ctrl',
  cmd: 'Meta',
  command: 'Meta',
  meta: 'Meta',
  option: 'Alt',
  alt: 'Alt',
  shift: 'Shift',
  mod: 'Mod',
  cmdorctrl: 'Mod',
  commandorcontrol: 'Mod',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  esc: 'Escape',
  space: 'Space'
}
const keys = new Set([
  'Up',
  'Down',
  'Left',
  'Right',
  'Escape',
  'Enter',
  'Tab',
  'Space',
  'Delete',
  'Backspace',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Insert',
  'Plus',
  ...Array.from({ length: 24 }, (_, i) => 'F' + (i + 1))
])
const punctuation = new Set([',', '.', ';', "'", '/', '\\', '[', ']', '`', '=', '-'])
export function normalizeShortcut(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 80) return null
  const parts = value
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  if (!parts.length) return null
  const raw = parts.pop()!,
    key =
      aliases[raw.toLowerCase()] ??
      (/^[a-z0-9]$/i.test(raw)
        ? raw.toUpperCase()
        : ([...keys].find((key) => key.toLowerCase() === raw.toLowerCase()) ?? raw))
  if (!keys.has(key) && !/^[A-Z0-9]$/.test(key) && !punctuation.has(key)) return null
  const mods = new Set(parts.map((part) => aliases[part.toLowerCase()] ?? 'invalid'))
  if (
    [...mods].some((mod) => !['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'].includes(mod)) ||
    (mods.has('Mod') && (mods.has('Ctrl') || mods.has('Meta')))
  )
    return null
  if (
    ['Tab', 'Enter', 'Escape', 'Space'].includes(key) &&
    !['Mod', 'Ctrl', 'Meta', 'Alt'].some((mod) => mods.has(mod))
  )
    return null
  return [...['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'].filter((mod) => mods.has(mod)), key].join('+')
}
export interface ShortcutKeyEvent {
  key?: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  isComposing?: boolean
  getModifierState?: (key: string) => boolean
}
export interface NativeHistoryKey {
  action: 'undo' | 'redo'
  event: Omit<ShortcutKeyEvent, 'getModifierState'>
}
export function eventShortcut(event: ShortcutKeyEvent): string | null {
  const key = event.key
  if (
    typeof key !== 'string' ||
    !key ||
    event.isComposing ||
    event.getModifierState?.('AltGraph') ||
    ['Dead', 'Process'].includes(key)
  )
    return null
  const codes: Record<string, string> = {
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    NumpadAdd: 'Plus',
    NumpadSubtract: '-',
    Numpad0: '0'
  }
  const code = event.code ?? '',
    physical = /^Key[A-Z]$/.test(code)
      ? code.slice(3)
      : /^Digit\d$/.test(code)
        ? code.slice(5)
        : codes[code]
  // 拉丁布局尊重实际按键（如QWERTZ的Y/Z）；非拉丁布局再用物理键作应用命令回退。
  const lower = key.toLowerCase()
  const named = aliases[lower] ?? [...keys].find((candidate) => candidate.toLowerCase() === lower)
  const raw =
    /^[a-z0-9]$/i.test(key) || punctuation.has(key)
      ? key
      : key === '−'
        ? '-'
        : key === '+'
          ? code === 'Equal'
            ? '='
            : 'Plus'
          : (named ?? physical ?? key)
  if (['Control', 'Meta', 'Alt', 'Shift', 'Dead', 'Process', 'Unidentified'].includes(raw))
    return null
  return normalizeShortcut(
    [
      ...(event.ctrlKey ? ['Ctrl'] : []),
      ...(event.metaKey ? ['Meta'] : []),
      ...(event.altKey ? ['Alt'] : []),
      ...(event.shiftKey ? ['Shift'] : []),
      raw === ' ' ? 'Space' : raw
    ].join('+')
  )
}
export function resolvedShortcut(chord: string, mac = false): string {
  return chord.replace(/^Mod\+/, mac ? 'Meta+' : 'Ctrl+')
}
export function shortcutBindings(
  id: ShortcutAction,
  overrides: ShortcutOverrides = {}
): readonly string[] {
  return overrides[id] ?? actions.get(id)!.keys
}
export function normalizeShortcuts(raw: unknown, mac = false): ShortcutOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: ShortcutOverrides = {}
  for (const action of SHORTCUT_ACTIONS) {
    const value = (raw as Record<string, unknown>)[action.id]
    if (!Array.isArray(value)) continue
    const valid = [
      ...new Set(
        value
          .slice(0, 8)
          .map(normalizeShortcut)
          .filter((key): key is string => !!key && !reservedShortcut(key, mac))
      )
    ]
    if (!value.length || valid.length) result[action.id] = valid
  }
  return result
}
export function matchesBinding(
  id: ShortcutAction,
  event: ShortcutKeyEvent,
  overrides: ShortcutOverrides = {},
  mac = false
): boolean {
  const chord = eventShortcut(event)
  return (
    !!chord && shortcutBindings(id, overrides).some((key) => resolvedShortcut(key, mac) === chord)
  )
}
export function nativeAccelerator(
  id: ShortcutAction,
  overrides: ShortcutOverrides = {}
): string | undefined {
  return shortcutBindings(id, overrides)[0]
    ?.replace(/^Mod\+/, 'CmdOrCtrl+')
    .replace(/Meta\+/g, 'Command+')
}
export function formatShortcut(chord: string, mac = false): string {
  return resolvedShortcut(chord, mac)
    .replace(/Meta\+/g, '⌘+')
    .replace(/Ctrl\+/g, 'Ctrl+')
    .replace(/Up$/, '↑')
    .replace(/Down$/, '↓')
    .replace(/Left$/, '←')
    .replace(/Right$/, '→')
}
function overlapping(a: ShortcutScope, b: ShortcutScope): boolean {
  if (a === 'glyph' || b === 'glyph') return a === b
  if (a === 'global' || b === 'global' || a === 'project' || b === 'project') return true
  if (a === 'records' || b === 'records')
    return (
      ['records', 'list', 'gallery', 'docs'].includes(a) &&
      ['records', 'list', 'gallery', 'docs'].includes(b)
    )
  return a === b
}
export function shortcutConflicts(
  id: ShortcutAction,
  chord: string,
  overrides: ShortcutOverrides = {},
  mac = false
): ShortcutAction[] {
  const action = actions.get(id)!,
    resolved = resolvedShortcut(chord, mac)
  return SHORTCUT_ACTIONS.filter(
    (other) =>
      other.id !== id &&
      (overlapping(action.scope, other.scope) ||
        ((id === 'undo' || id === 'redo') && other.scope === 'glyph') ||
        ((other.id === 'undo' || other.id === 'redo') && action.scope === 'glyph')) &&
      shortcutBindings(other.id, overrides).some((key) => resolvedShortcut(key, mac) === resolved)
  ).map((other) => other.id)
}
/** 系统退出保留；文本编辑键在输入框仍归原生。 */
export function reservedShortcut(chord: string, mac = false): boolean {
  return ['Alt+F4', 'Meta+Q'].some(
    (key) => resolvedShortcut(key, mac) === resolvedShortcut(chord, mac)
  )
}
