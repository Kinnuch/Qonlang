import { describe, it, expect, vi } from 'vitest'
vi.mock('$lib/i18n/index.svelte', () => ({ t: (s: string) => s }))
vi.mock('$lib/state/ui.svelte', () => ({ ui: { prefs: { pronBrackets: 'slash' } } }))
import { pronText } from '$lib/ui/labels'
import { createProject, createLanguage } from '$lib/core/factory'
import { ui } from '$lib/state/ui.svelte'
describe('IPA labels receive explicit record context', () => {
  it('projects custom symbols in columns/forms/compare without rewriting source IPA', () => {
    const p = createProject({
        name: 'IPA display',
        template: 'blank',
        appVersion: '1.1.3',
        uiLocale: 'en'
      }),
      l = p.languages[0],
      ipa = 'ˈpaˌta'
    p.settings.stressSymbols = { primary: '^^', secondary: '^' }
    expect(pronText(ipa, l, p)).toBe('/^^pa^ta/')
    expect(ipa).toBe('ˈpaˌta')
    expect(pronText(ipa)).toBe('/ˈpaˌta/')
  })
  it('a compared foreign language uses its own override instead of a global current language', () => {
    const p = createProject({
        name: 'IPA compare',
        template: 'blank',
        appVersion: '1.1.3',
        uiLocale: 'en'
      }),
      foreign = createLanguage({ name: 'Foreign' })
    p.settings.stressSymbols = { primary: '^^', secondary: '^' }
    foreign.prosody.stressSymbols = { primary: '’', secondary: 'ˋ' }
    expect(pronText('ˈpata', foreign, p)).toBe('/’pata/')
    ui.prefs.pronBrackets = 'bracket'
    expect(pronText('ˈpata', foreign, p)).toBe('[’pata]')
    ui.prefs.pronBrackets = 'slash'
  })
})
