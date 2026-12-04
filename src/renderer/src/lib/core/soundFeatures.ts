import type { SoundFeature } from './model'
import type { FeatureDef } from '$lib/engine/sca'

/** 不自动改名；无效标点应由表单提示，避免保存后变成另一个特征。 */
export function validSoundFeatureName(value: string): boolean {
  return /^\p{L}/u.test(value) && !/[\s[\]{};>\\]/u.test(value)
}

export function soundFeatureMembers(value: string): string[] {
  return [
    ...new Set(
      value
        .trim()
        .split(/[\s,，、]+/u)
        .filter(Boolean)
    )
  ]
}

export function normalizeSoundFeatures(value: unknown): SoundFeature[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.filter((item): item is SoundFeature => {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !item.id ||
      seen.has(item.id) ||
      typeof item.name !== 'string' ||
      !validSoundFeatureName(item.name) ||
      (item.sign !== '+' && item.sign !== '-') ||
      !Array.isArray(item.members) ||
      !item.members.every((member: unknown) => typeof member === 'string')
    )
      return false
    seen.add(item.id)
    return true
  })
}

/** 普通对象可安全序列化；同名的正负面分别保存，不把原始工程成员写回或排序。 */
export function soundFeatureTable(
  value: readonly SoundFeature[] | undefined
): Record<string, FeatureDef> {
  const table = new Map<string, FeatureDef>()
  for (const definition of normalizeSoundFeatures(value)) {
    const prior = table.get(definition.name) ?? { plus: null, minus: null }
    table.set(
      definition.name,
      definition.sign === '+'
        ? { ...prior, plus: [...definition.members] }
        : { ...prior, minus: [...definition.members] }
    )
  }
  return Object.fromEntries(table)
}
