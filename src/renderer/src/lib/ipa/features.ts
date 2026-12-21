/**
 * 从 IPA 表推一个音位的默认特征。维度名是普通字符串，用户可以改、删、加。
 */
import {
  PULMONIC,
  PLACES,
  MANNERS,
  VOWELS,
  HEIGHTS,
  BACKNESS,
  OTHER_PULMONIC,
  NON_PULMONIC,
  OTHER_VOWELS
} from './data'
import { canonicalG } from './equivalence'

export const DEFAULT_DIMENSIONS = [
  'type',
  'voice',
  'place',
  'manner',
  'height',
  'backness',
  'round',
  'syllabic',
  'lateral'
] as const

type Features = Record<string, string>

// 同一张表决定哪些独立附标可以从基字剥离、各自叠加什么特征。ʱ 表示带气声的送气，
// 清浊仍取自基字和显式清浊附标。单用气声附标 ̤ 不等于送气。
const modifiers = new Map<string, Features>([
  ['ʰ', { aspirated: 'yes' }],
  ['ʱ', { aspirated: 'yes', breathy: 'yes' }],
  ['\u0324', { breathy: 'yes' }],
  ['\u0330', { creaky: 'yes' }],
  ['ː', { long: 'yes' }],
  ['ˑ', { halfLong: 'yes' }],
  ['\u0303', { nasal: 'yes' }],
  ['ʲ', { palatalized: 'yes' }],
  ['ʷ', { labialized: 'yes' }],
  ['ˠ', { velarized: 'yes' }],
  ['ˤ', { pharyngealized: 'yes' }],
  ['ˀ', { glottalized: 'yes' }],
  ['˞', { rhotic: 'yes' }],
  ['ⁿ', { release: 'nasal' }],
  ['ˡ', { release: 'lateral' }],
  ['ᵊ', { release: 'schwa' }],
  ['\u031a', { release: 'unreleased' }],
  ['\u0348', { strength: 'strong' }],
  ['\u030e', { strength: 'strong' }],
  ['\u0349', { strength: 'weak' }],
  ['\u030d', { syllabic: 'yes' }],
  ['\u0311', { syllabic: 'no' }],
  ['\u0347', { place: 'alveolar' }],
  ['\u034a', { nasal: 'no' }],
  ['\u0325', { voice: 'voiceless' }],
  ['\u030a', { voice: 'voiceless' }],
  ['\u032c', { voice: 'voiced' }],
  ['\u032a', { place: 'dental' }],
  ['\u0329', { syllabic: 'yes' }],
  ['\u032f', { syllabic: 'no' }]
])

function splitSymbol(symbol: string): { base: string; marks: Features } {
  let base = ''
  const marks: Features = {}
  // NFD 也会拆开 IPA 字母 ç。保留它和 c 的区别，再略去连音弧等组合符。
  for (const ch of symbol.normalize('NFD').replace(/c\u0327/g, 'ç')) {
    const modifier = modifiers.get(ch)
    if (modifier) Object.assign(marks, modifier)
    else if (!/\p{M}/u.test(ch)) base += ch
  }
  return { base: canonicalG(base), marks }
}

// 表中带连音弧的塞擦音和不带弧的写法共用同一个键。只索引内置表，返回时复制特征。
const chart = new Map<string, Features>()
PULMONIC.forEach((row, mi) => {
  const manner = MANNERS[mi].en
  row.forEach((pair, pi) =>
    pair.forEach((symbol, voiced) => {
      if (!symbol) return
      chart.set(splitSymbol(symbol).base, {
        type: 'consonant',
        voice: voiced ? 'voiced' : 'voiceless',
        place: PLACES[pi].en,
        manner,
        ...(manner.includes('lateral') ? { lateral: 'yes' } : {}),
        syllabic: 'no'
      })
    })
  )
})
VOWELS.forEach((row, hi) =>
  row.forEach((pair, bi) =>
    pair.forEach((symbol, rounded) => {
      if (!symbol) return
      chart.set(symbol, {
        type: 'vowel',
        height: HEIGHTS[hi].en,
        backness: BACKNESS[bi].en,
        round: rounded ? 'yes' : 'no',
        syllabic: 'yes'
      })
    })
  )
)
for (const { s } of OTHER_VOWELS) chart.set(s, { type: 'vowel', syllabic: 'yes' })
for (const { s } of OTHER_PULMONIC) {
  const base = splitSymbol(s).base
  if (!chart.has(base)) chart.set(base, { type: 'consonant', syllabic: 'no' })
}
for (const group of NON_PULMONIC)
  for (const { s } of group.items)
    chart.set(splitSymbol(s).base, {
      type: 'consonant',
      manner: group.en.toLowerCase(),
      syllabic: 'no'
    })

export function defaultFeatures(symbol: string): Features {
  const { base, marks } = splitSymbol(symbol)
  const found = chart.get(base)
  if (found) return { ...found }
  // 保留旧接口对表外符号的送气、长音提示。
  const extra: Features = {}
  if (marks.aspirated) extra.aspirated = 'yes'
  if (marks.long) extra.long = 'yes'
  return extra
}

export function diacriticFeatures(symbol: string): Features {
  return splitSymbol(symbol).marks
}

export function inferFeatures(symbol: string): Features {
  const { base, marks } = splitSymbol(symbol)
  return { ...chart.get(base), ...marks }
}

const ipaDimensions = new Set<string>([
  ...DEFAULT_DIMENSIONS,
  ...Array.from(modifiers.values()).flatMap((features) => Object.keys(features))
])

/** 仅在点击重新推断时替换 IPA 维度。表外基字没有足够信息，保留已有特征。 */
export function reinferFeatures(symbol: string, previous: Readonly<Features>): Features {
  const inferred = inferFeatures(symbol)
  if (!inferred.type) return { ...inferred, ...previous }
  const custom = Object.entries(previous).filter(([key]) => !ipaDimensions.has(key))
  return { ...inferred, ...Object.fromEntries(custom) }
}
