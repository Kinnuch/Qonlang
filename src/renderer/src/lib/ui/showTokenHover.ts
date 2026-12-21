import type { Sentence, Token } from '$lib/core/model'
import type { WordResolver } from '$lib/engine/gloss/resolve'
import {
  wordHover,
  type HoverAssign,
  type HoverChoice,
  type CreateHoverLexeme
} from '$lib/state/wordHover.svelte'

/** 文档和语料共用同一张候选、切分和缺词卡；只有语料可写回人工确认。 */
export function showTokenHover(
  resolver: WordResolver,
  sentence: Sentence,
  token: Token,
  rect: DOMRect,
  assign: HoverAssign | null = null,
  onPick: ((choice: HoverChoice) => void) | null = null,
  pinOnHold = false,
  create: CreateHoverLexeme | null = null
): void {
  const candidates = resolver.candidatesOf(token, sentence)
  if (candidates.length > 1)
    return wordHover.showCandidates(candidates, rect, onPick, assign, pinOnHold)
  const parts = resolver.hoverParts(token)
  const missing = parts.findIndex((part) => part.missing)
  if (missing !== -1)
    wordHover.showMissing(parts[missing].label, missing, rect, parts, assign, pinOnHold, create)
  else if (candidates[0]?.lexemeId)
    wordHover.show(candidates[0].lexemeId, rect, parts, assign, pinOnHold)
  else if (candidates[0]?.morphemeId)
    wordHover.showMorpheme(candidates[0].morphemeId, rect, parts, assign, pinOnHold)
  else wordHover.showMissing(token.surface, null, rect, parts, assign, pinOnHold, create)
}
