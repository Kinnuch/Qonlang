import type { Language, Project, StressSymbols } from './model'

export const DEFAULT_STRESS_SYMBOLS: Readonly<StressSymbols> = { primary: 'ˈ', secondary: 'ˌ' }
/** 与常用附着调符外观相近，但独立前置且不会落在前一音上的字符。 */
export const SPACING_STRESS_PRESETS = ['ˊ', 'ˋ', '´', '`', "'", '‘', '’', 'ʹ'] as const
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** 独立前置标记；允许 ˊ/ˋ 等修饰符号字母，基本字母、数字、组合附标和词界不作标记。 */
export function validStressSymbol(symbol: string): boolean {
  const visible = symbol.replace(/\u200c|\u200d|\uFE0E|\uFE0F|[\u{E0100}-\u{E01EF}]/gu, '')
  return (
    !!visible &&
    Array.from(graphemes.segment(symbol)).length <= 4 &&
    !/[\s\p{Cc}\p{Cs}\p{Lu}\p{Ll}\p{Lt}\p{Lo}\p{N}\p{M}.·‧\-‿=|‖]/u.test(visible)
  )
}

export function stressSymbols(lang?: Language | null, project?: Project | null): StressSymbols {
  const raw = lang?.prosody.stressSymbols ?? project?.settings.stressSymbols
  const primary = raw && validStressSymbol(raw.primary) && raw.primary !== 'ˌ' ? raw.primary : 'ˈ'
  const secondary =
    raw && validStressSymbol(raw.secondary) && raw.secondary !== 'ˈ' && raw.secondary !== primary
      ? raw.secondary
      : 'ˌ'
  return { primary, secondary, ...(raw?.additional ? { additional: raw.additional } : {}) }
}

/** 仅供明确的 IPA/音变输入。内部始终保留标准 IPA 重音；不能用于正字法原文。 */
export function recognizeStressSymbols(
  text: string,
  symbols: Pick<StressSymbols, 'primary' | 'secondary'>,
  onMark?: (start: number, end: number, mark: string) => void
): string {
  const rows = [
    [symbols.primary, 'ˈ'],
    [symbols.secondary, 'ˌ']
  ] as const
  const marks = rows
    .filter(([s]) => s !== 'ˈ' && s !== 'ˌ' && validStressSymbol(s))
    .sort((a, b) => b[0].length - a[0].length)
  if (!marks.length) return text
  let out = ''
  for (let i = 0; i < text.length;) {
    const hit = marks.find(([s]) => text.startsWith(s, i))
    if (hit) {
      onMark?.(i, i + hit[0].length, hit[1])
      out += hit[1]
      i += hit[0].length
    } else out += text[i++]
  }
  return out
}

export function displayStressSymbols(
  text: string,
  symbols: Pick<StressSymbols, 'primary' | 'secondary'>
): string {
  return text.replace(/[ˈˌ]/g, (mark) => (mark === 'ˈ' ? symbols.primary : symbols.secondary))
}
