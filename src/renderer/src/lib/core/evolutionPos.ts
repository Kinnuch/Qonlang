import type { PartOfSpeech } from './model'

/** 旧项目可只有多语言名称而没有缩写；筛选值仍用原ID，显示不退回技术ID。 */
export function evolutionPosOptions(
  parts: readonly PartOfSpeech[],
  languages: readonly string[],
  unnamed: string
): { id: string; label: string }[] {
  return parts.map((part) => ({
    id: part.id,
    label:
      languages.map((lang) => part.name[lang]?.trim()).find(Boolean) ||
      Object.values(part.name)
        .map((name) => name.trim())
        .find(Boolean) ||
      part.abbr.trim() ||
      unnamed
  }))
}
