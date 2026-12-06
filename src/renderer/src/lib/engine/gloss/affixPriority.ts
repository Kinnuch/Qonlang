import type { AffixSearchKind, Analysis, Language, Morpheme } from '$lib/core/model'
import { analysisLimits } from '$lib/core/analysisBudget'

export const AFFIX_SEARCH_KINDS = ['prefix', 'suffix', 'infix', 'circumfix'] as const

export function affixPriority(
  language: Pick<Language, 'analysisAffixPriority'> | undefined
): AffixSearchKind[] {
  const stored = language?.analysisAffixPriority
  return Array.isArray(stored)
    ? [...new Set(stored.filter((kind) => AFFIX_SEARCH_KINDS.includes(kind)))]
    : []
}

interface Affix {
  morpheme: Morpheme
  end: string
  gloss: string
}
type ByLength = Map<number, Map<string, Affix[]>>
export type AffixIndex = Record<AffixSearchKind, ByLength>

export function createAffixIndex(): AffixIndex {
  return { prefix: new Map(), suffix: new Map(), infix: new Map(), circumfix: new Map() }
}

/** 按写法长度分桶，一次查词只尝试词库里实际登记过的长度和形式。 */
export function indexAffix(
  index: AffixIndex,
  kind: AffixSearchKind,
  form: string,
  value: Affix
): void {
  const lengths = index[kind]
  let forms = lengths.get(form.length)
  if (!forms) lengths.set(form.length, (forms = new Map()))
  const hits = forms.get(form)
  if (hits) hits.push(value)
  else forms.set(form, [value])
}

export function findAffixAnalyses(
  index: AffixIndex,
  order: readonly AffixSearchKind[],
  word: string,
  findBases: (form: string) => Analysis[]
): Analysis[] {
  const limits = analysisLimits()
  if (
    !order.length ||
    word.length > 2 * limits.wordLength ||
    Array.from(word).length > limits.wordLength
  )
    return []
  const found: Analysis[] = []
  const baseCache = new Map<string, Analysis[]>()
  for (const kind of order) {
    const lengths = index[kind]
    for (const [length, forms] of lengths) {
      if (length >= word.length) continue
      const first = kind === 'suffix' ? word.length - length : kind === 'infix' ? 1 : 0
      const last = kind === 'infix' ? word.length - length - 1 : first
      for (let start = first; start <= last; start++) {
        const form = word.slice(start, start + length)
        const hits = forms.get(form)
        if (!hits) continue
        for (const hit of hits) {
          if (
            kind === 'circumfix' &&
            (!hit.end || !word.endsWith(hit.end) || length + hit.end.length >= word.length)
          )
            continue
          const base =
            kind === 'circumfix'
              ? word.slice(length, -hit.end.length)
              : word.slice(0, start) + word.slice(start + length)
          let bases = baseCache.get(base)
          if (!bases) baseCache.set(base, (bases = findBases(base)))
          for (const host of bases) {
            const affix = {
              form: kind === 'circumfix' ? form + '…' + hit.end : form,
              gloss: hit.gloss,
              morphemeId: hit.morpheme.id
            }
            const stem = {
              ...host.morphs[0],
              ...(host.lexemeId ? { lexemeId: host.lexemeId } : {})
            }
            found.push({
              lexemeId: host.lexemeId,
              slot: host.slot,
              morphs: kind === 'prefix' || kind === 'circumfix' ? [affix, stem] : [stem, affix],
              ...(Array.from(form).length === 1 && kind !== 'circumfix'
                ? { guess: 'split' as const }
                : {})
            })
            if (found.length >= limits.candidates) return found
          }
        }
      }
    }
  }
  return found
}
