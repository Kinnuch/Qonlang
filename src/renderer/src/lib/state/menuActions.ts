/** 原生菜单和页面内右键菜单共用同一套命令，避免保存、返回等行为分叉。 */
import { platform, type MenuAction } from '$lib/platform'
import { projectState } from './project.svelte'
import { ui } from './ui.svelte'
import { chars } from './chars.svelte'
import { reportIssue } from './diagnostics'
import { guideBase } from '$lib/core/guide'
import { refreshPage } from '$lib/ui/refresh'
import { tick } from 'svelte'
import { t } from '$lib/i18n/index.svelte'

export function menuActionAvailable(action: MenuAction): boolean {
  if (action === 'zoomIn' || action === 'zoomOut' || action === 'zoomReset') return true
  if (['open', 'settings', 'guide', 'chars', 'reportIssue', 'saveLayout'].includes(action))
    return true
  if (!projectState.project) return false
  if (action === 'renameProject') return !projectState.readOnly
  if (action === 'copyProjectPath')
    return platform.kind === 'electron' && !!projectState.target?.path
  if (action === 'graphLocal' || action === 'graphFull')
    return ui.section === 'lexicon' && !!document.querySelector('[data-toggle-lexeme-graph]')
  if (action === 'focusSearch')
    return !!document.querySelector('.topbar .bar input,[data-shortcuts-search]')
  return true
}
async function renameProject(): Promise<void> {
  const owner = projectState.project
  if (!owner || projectState.readOnly) return
  const name = (await ui.prompt(t('recentProjects.rename'), owner.meta.name))?.trim()
  if (
    name &&
    projectState.project === owner &&
    !projectState.readOnly &&
    name !== owner.meta.name
  ) {
    owner.meta.name = name
    projectState.touch()
  }
}
async function fullGraph(): Promise<void> {
  if (!document.querySelector('[data-graph-fullscreen-toggle]')) {
    document.querySelector<HTMLButtonElement>('[data-toggle-lexeme-graph]')?.click()
    await tick()
  }
  document.querySelector<HTMLButtonElement>('[data-graph-fullscreen-toggle]')?.click()
}

export function runMenuAction(action: MenuAction): void {
  if (!menuActionAvailable(action)) return
  if (action === 'zoomIn' || action === 'zoomOut' || action === 'zoomReset') {
    void platform.viewZoom(action)
    return
  }
  if (action === 'save' && projectState.project) void projectState.save()
  else if (action === 'saveAs' && projectState.project) void projectState.save(true)
  else if (action === 'open') void projectState.open()
  else if (action === 'undo') projectState.undo()
  else if (action === 'redo') projectState.redo()
  else if (action === 'back') {
    if (ui.supportOpen) ui.supportOpen = false
    else ui.back()
  } else if (action === 'palette' && projectState.project) ui.paletteOpen = !ui.paletteOpen
  else if (action === 'chars') chars.toggle(true)
  else if (action === 'reportIssue') void reportIssue()
  else if (action === 'guide') void platform.openExternal(guideBase())
  else if (action === 'settings') {
    if (projectState.project) {
      if (ui.section !== 'settings') ui.go('settings')
    } else window.dispatchEvent(new Event('qonlang:settings'))
  } else if (action === 'renameProject') void renameProject()
  else if (action === 'copyProjectPath' && projectState.target?.path)
    void navigator.clipboard
      .writeText(projectState.target.path)
      .then(() => ui.toast(t('shortcuts.pathCopied')))
      .catch(() => ui.error(t('shortcuts.clipboardFailed')))
  else if (action === 'refresh') refreshPage()
  else if (action === 'closeProject')
    document.querySelector<HTMLButtonElement>('[data-close-project]')?.click()
  else if (action === 'inspector') ui.inspectorOpen = !ui.inspectorOpen
  else if (action === 'focusSearch')
    document
      .querySelector<HTMLInputElement>(
        ui.section === 'settings'
          ? '[data-shortcuts-search],.topbar .bar input'
          : '.topbar .bar input'
      )
      ?.focus()
  else if (action === 'saveLayout')
    void ui.savePrefs().then(() => ui.toast(t('shortcuts.layoutSaved')))
  else if (action === 'graphLocal')
    document.querySelector<HTMLButtonElement>('[data-toggle-lexeme-graph]')?.click()
  else if (action === 'graphFull') void fullGraph()
}
