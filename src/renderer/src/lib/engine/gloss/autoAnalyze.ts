import type { Project } from '$lib/core/model'
import type { AnalyzableText } from './index'
import { tokenizeOptionsFor } from './assign'
import { tokenize } from './tokens'

/** 零个词也是合法结果。只对真正含词的空分析自动初始化，切法与整句分析完全一致。 */
export function needsInitialAnalysis(project: Project, text: AnalyzableText): boolean {
  if (text.tokens.length || !text.text.trim()) return false
  return tokenize(text.text, tokenizeOptionsFor(project, text.languageId)).length > 0
}
