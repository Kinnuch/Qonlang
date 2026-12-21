import { t } from '../i18n/index.svelte'
import { BACKNESS, HEIGHTS, MANNERS, NON_PULMONIC, PLACES } from './data'

/** 只有内置维度及其对应的内置值参与翻译。工程和规则始终保存英文键。 */
const bool = ['yes', 'no']
const terms = (list: { en: string }[]): string[] => list.map((x) => x.en.toLowerCase())
const domains = new Map<string, readonly string[]>([
  ['type', ['consonant', 'vowel', 'other']],
  ['voice', ['voiced', 'voiceless']],
  ['strength', ['strong', 'weak']],
  ['place', terms(PLACES)],
  ['manner', [...terms(MANNERS), ...terms(NON_PULMONIC)]],
  ['height', terms(HEIGHTS)],
  ['backness', terms(BACKNESS)],
  ['release', ['nasal', 'lateral', 'schwa', 'unreleased']]
])
for (const key of [
  'round',
  'syllabic',
  'lateral',
  'aspirated',
  'breathy',
  'creaky',
  'long',
  'halfLong',
  'nasal',
  'palatalized',
  'labialized',
  'velarized',
  'pharyngealized',
  'glottalized',
  'rhotic'
])
  domains.set(key, bool)

export function dimensionLabel(key: string): string {
  return domains.has(key) ? t(`phonemeTerms.dim.${key}`) : key
}

export function featureLabel(key: string, value: string): string {
  if (!domains.get(key)?.includes(value)) return value
  const term =
    key === 'release' && (value === 'nasal' || value === 'lateral')
      ? value + 'Release'
      : value.replace(/[ -]([a-z])/g, (_, letter: string) => letter.toUpperCase())
  return t(`phonemeTerms.val.${term}`)
}

// 手填英文原文、界面译名都能用于编辑。自定义界面中译名有重名时不猜测。
function fromLabel(text: string, options: readonly string[], label: (v: string) => string): string {
  if (!text || options.includes(text)) return text
  const matches = options.filter((x) => label(x) === text)
  return matches.length === 1 ? matches[0] : text
}
export function dimensionKey(text: string): string {
  return fromLabel(text, [...domains.keys()], dimensionLabel)
}
export function featureKey(key: string, text: string): string {
  return fromLabel(text, domains.get(key) ?? [], (v) => featureLabel(key, v))
}
