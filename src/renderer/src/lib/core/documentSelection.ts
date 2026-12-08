import { createSentence } from '$lib/core/factory'
import type { Id, Project, Sentence, Token } from '$lib/core/model'
import { analyzeSentence, glossIndexFor } from '$lib/engine/gloss'
import { tokenizeOptionsFor } from '$lib/engine/gloss/assign'
import { spanTokens, tokenize, tokensMatchText } from '$lib/engine/gloss/tokens'

/** 优先保留同一例句中这一次出现的词的人工分析；其余情况按精确选区分析。 */
export function lookupDocumentSelection(
  project: Project,
  languageId: Id,
  text: string,
  start: number,
  end: number
): { sentence: Sentence; token: Token } | null {
  if (start < 0 || end > text.length || start >= end) return null
  const selected = text.slice(start, end).trim()
  if (!selected || /[\r\n]/.test(selected)) return null
  const options = tokenizeOptionsFor(project, languageId)
  const words = tokenize(selected, options)
  if (!words.length) return null
  const existing = project.sentences.find((s) => s.languageId === languageId && s.text === text)
  if (
    existing &&
    tokensMatchText(
      text,
      existing.tokens.map((tk) => tk.surface),
      options
    )
  ) {
    let offset = 0
    const spans = spanTokens(
      text,
      existing.tokens.map((tk) => tk.surface),
      options
    ).map((span) => {
      const from = offset
      offset += span.text.length
      return { from, to: offset, at: span.at }
    })
    const hit = spans.find((span) => span.at >= 0 && span.to > start && span.from < end)
    if (
      hit &&
      spans.every((span) => {
        if (span.at === hit.at) return span.from >= start && span.to <= end
        return span.at < 0 || span.to <= start || span.from >= end
      })
    ) {
      return { sentence: existing, token: existing.tokens[hit.at] }
    }
  }
  // 多个词只有合成一个已登记的多词条目才弹一张卡，避免选择一段正文去复制时弹出首词。
  if (words.length > 1 && words.length > glossIndexFor(project, languageId).maxPhrase) return null
  const sentence = analyzeSentence(project, { ...createSentence(languageId), text: selected })
  return sentence.tokens.length === 1 ? { sentence, token: sentence.tokens[0] } : null
}
