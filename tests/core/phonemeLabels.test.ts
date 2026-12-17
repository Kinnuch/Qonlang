import { describe, expect, it, vi } from 'vitest'
import { dimensionKey, dimensionLabel, featureKey, featureLabel } from '$lib/ipa/featureLabels'
import { inferFeatures } from '$lib/ipa/features'
import { allSymbols } from '$lib/ipa/data'
import zh from '$lib/i18n/zh'
import en from '$lib/i18n/en'
import hant from '$lib/i18n/zh-Hant'
import ja from '$lib/i18n/ja'
import ko from '$lib/i18n/ko'
import es from '$lib/i18n/es'
import fr from '$lib/i18n/fr'
import ru from '$lib/i18n/ru'
import ar from '$lib/i18n/ar'

let terms: typeof zh.phonemeTerms
vi.mock('$lib/i18n/index.svelte', () => ({
  t(key: string) {
    const [, group, name] = key.split('.')
    const labels = terms[group as keyof typeof terms] as Record<string, string>
    return labels?.[name] ?? key
  }
}))

describe('音位特征显示与工程原文', () => {
  it.each(Object.entries({ zh, hant, en, ja, ko, fr, es, ru, ar }))(
    '%s 的内置维度和值可以往返编辑',
    (_, locale) => {
      terms = locale.phonemeTerms
      for (const key of Object.keys(zh.phonemeTerms.dim)) {
        const label = dimensionLabel(key)
        expect(label).not.toContain('phonemeTerms.')
        expect(dimensionKey(label)).toBe(key)
      }
      const symbols = [
        ...allSymbols().map((x) => x.s),
        'dʱ',
        'n̩',
        'aʷˑ',
        'dˡ',
        'dⁿ',
        'dᵊ',
        'd̚',
        'cʲ',
        'dˠˤ',
        'tʰ',
        'ä',
        'a̰',
        'a˞',
        'dˀ'
      ]
      for (const s of symbols) {
        for (const [k, v] of Object.entries(inferFeatures(s))) {
          expect(dimensionLabel(k)).not.toContain('phonemeTerms.')
          const translated = featureLabel(k, v)
          expect(translated).not.toContain('phonemeTerms.')
          expect(featureKey(k, translated)).toBe(v)
          expect(featureKey(k, v)).toBe(v)
        }
      }
    }
  )
  it('同一原文按语境显示，保留自定义维度和值', () => {
    terms = zh.phonemeTerms
    expect(featureLabel('manner', 'nasal')).toBe('鼻音')
    expect(featureLabel('release', 'nasal')).toBe('鼻腔除阻')
    expect(featureLabel('place', 'alveolar')).toBe('齿龈')
    expect(featureLabel('myFeature', 'yes')).toBe('yes')
    expect(featureKey('myFeature', '是')).toBe('是')
    expect(featureLabel('voice', 'consonant')).toBe('consonant')
    expect(dimensionLabel('constructor')).toBe('constructor')
    expect(featureKey('place', '自定义')).toBe('自定义')
  })
  it('重名译文不应被静默替换', () => {
    terms = {
      ...zh.phonemeTerms,
      val: { ...zh.phonemeTerms.val, voiced: '冲突', voiceless: '冲突' }
    }
    expect(featureKey('voice', '冲突')).toBe('冲突')
  })
})
