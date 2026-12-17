import { i18n } from '../i18n/index.svelte'
import { originalName, recognizePhoneme } from './phonemeName'
import { featureLabel, dimensionLabel } from './featureLabels'
import { defaultFeatures, diacriticFeatures } from './features'

// 符号表自带中英全称，其余界面优先复用已有的语音学术语。
export function phonemeLabels(symbol: string): { label: string; english: string } | null {
  const name = recognizePhoneme(symbol)
  if (!name) return null
  const english = originalName(name, 'en')
  const locale = i18n.custom?.base ?? i18n.locale
  if (locale === 'zh' || locale === 'en') return { label: originalName(name, locale), english }
  const f = defaultFeatures(name.base.s)
  let label = locale === 'zh-Hant' ? name.base.zh : name.base.en
  if (f.voice && f.place && f.manner) {
    const voice = featureLabel('voice', f.voice),
      place = featureLabel('place', f.place),
      manner = featureLabel('manner', f.manner)
    label =
      locale === 'zh-Hant'
        ? voice.replace(/音$/, '') + place + manner
        : [voice, place, manner].join(' · ')
  } else if (f.height && f.backness && f.round) {
    const height = featureLabel('height', f.height),
      back = featureLabel('backness', f.backness)
    label =
      locale === 'zh-Hant'
        ? height + back + (f.round === 'yes' ? '圓唇' : '不圓唇') + '元音'
        : [
            height,
            back,
            dimensionLabel('round') + ' ' + featureLabel('round', f.round),
            featureLabel('type', 'vowel')
          ].join(' · ')
  }
  for (const mark of name.marks) {
    const features = Object.entries(diacriticFeatures(mark.s))
    const translated = features.map(([k, v]) =>
      v === 'yes' ? dimensionLabel(k) : featureLabel(k, v)
    )
    label +=
      ' · ' +
      (translated.length ? translated.join(' · ') : locale === 'zh-Hant' ? mark.zh : mark.en)
  }
  return { label, english }
}
