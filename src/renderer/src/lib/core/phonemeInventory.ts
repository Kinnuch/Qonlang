import type { Language, Phoneme } from './model'
import { phonemeFeatures } from '../engine/phon'
import { moveById } from './move'

export const inventoryGroups = ['consonant', 'vowel', 'other'] as const
export type InventoryGroup = (typeof inventoryGroups)[number]

export function groupOf(p: Phoneme): InventoryGroup {
  const { type } = phonemeFeatures(p)
  return type === 'consonant' || type === 'vowel' ? type : 'other'
}

/** 使用原记录的 ID，避免筛选或拖动期间的排序变化把另一个音位移走。 */
export function moveInventoryPhoneme(
  lang: Language,
  id: string,
  group: InventoryGroup,
  onto?: string
): boolean {
  const item = lang.phonemes.find((p) => p.id === id)
  if (!item || !inventoryGroups.includes(group)) return false
  if (onto !== undefined) {
    const target = lang.phonemes.find((p) => p.id === onto)
    if (!target || groupOf(target) !== group || item === target) return false
  }
  const from = groupOf(item)
  // 组内排序不重新推断，保留 n̩ 等音位的成音节性。
  if (from === group) return !!onto && moveById(lang.phonemes, id, onto)
  const features: Record<string, string> = { ...phonemeFeatures(item), type: group }
  if (group === 'other') delete features.syllabic
  else features.syllabic = group === 'vowel' ? 'yes' : 'no'
  item.features = features
  if (onto) moveById(lang.phonemes, id, onto)
  return true
}
