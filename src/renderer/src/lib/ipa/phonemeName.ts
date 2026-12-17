import {
  DIACRITICS,
  NON_PULMONIC,
  OTHER_PULMONIC,
  OTHER_VOWELS,
  PULMONIC,
  VOWELS,
  symbolInfo,
  type Sym
} from './data'
import { canonicalG } from './equivalence'

// 与音位表共用同一套名称。仅在查找时统一连音弧和 g 的写法，不回写项目符号。
const index = new Map<string, Sym>()
function key(symbol: string): string {
  return canonicalG(symbol.normalize('NFC')).replace(/[͜͡]/g, '')
}
for (const symbol of [
  ...PULMONIC.flat(2),
  ...VOWELS.flat(2),
  ...[...OTHER_PULMONIC, ...OTHER_VOWELS, ...NON_PULMONIC.flatMap((group) => group.items)].map(
    (entry) => entry.s
  )
]) {
  if (!symbol) continue
  const name = symbolInfo(symbol)
  if (name && !index.has(key(symbol))) index.set(key(symbol), name)
}
const modifiers = new Set(
  [...DIACRITICS.map((x) => x.s), 'ː', 'ˑ', '̆'].filter((s) => s !== '͡' && s !== '͜')
)
export interface AutomaticName {
  base: Sym
  marks: Sym[]
}

/** 先查完整符号，再识别表内基音加附标。未知部分不能直接丢弃，否则会误命名自造音位。 */
export function recognizePhoneme(symbol: string): AutomaticName | null {
  if (!symbol) return null
  const direct = symbolInfo(symbol)
  if (direct) return { base: direct, marks: [] }
  const letters: string[] = []
  const marks: Sym[] = []
  for (const c of symbol.normalize('NFC')) {
    if (modifiers.has(c)) {
      const info = symbolInfo(c)
      if (!letters.length || !info) return null
      marks.push(info)
    } else letters.push(c)
  }
  const raw = letters.join('')
  const base = index.get(key(raw))
  if (!base) return null
  // 连音弧只能出现在表中确有对应的多合音中，不能把残缺的输入当成单音。
  if (/[͜͡]/.test(raw) && canonicalG(raw.replace(/͜/g, '͡')) !== canonicalG(base.s)) return null
  return { base, marks }
}

export function originalName(name: AutomaticName, lang: 'zh' | 'en'): string {
  return [name.base, ...name.marks].map((s) => s[lang]).join(' · ')
}
