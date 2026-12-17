import { getContext, onDestroy, setContext } from 'svelte'
import { ui } from '$lib/state/ui.svelte'

export type SettingValue = string | number | boolean
export interface SettingsLayout {
  readonly compact: boolean
  readonly selected: string
  select: (id: string) => void
}
const key = Symbol('settings-layout')
export function provideSettingsLayout(layout: SettingsLayout): void {
  setContext(key, layout)
}
export function settingsLayout(): SettingsLayout {
  return (
    getContext<SettingsLayout | undefined>(key) ?? { compact: true, selected: '', select: () => {} }
  )
}

/** 用户收起检视器后点击设置项，只为当前页临时打开。 */
export function revealSettingsInspector(): () => void {
  let opened = false
  onDestroy(() => {
    if (opened && ui.inspectorOpen && !ui.syntaxOpen) ui.inspectorOpen = false
  })
  return () => {
    if (!ui.inspectorOpen) {
      opened = true
      ui.inspectorOpen = true
    }
    ui.syntaxOpen = false
  }
}
