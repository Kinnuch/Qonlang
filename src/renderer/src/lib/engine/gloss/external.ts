import type { ExternalAPI, ExternalInput } from '../../../../../shared/external-analysis'
import type { Analysis, Token } from '$lib/core/model'

const MAX_CANDIDATES = 8
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('INVALID_RESULT')
  return value as Record<string, unknown>
}
function label(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw Error('INVALID_LABEL')
  return value.trim()
}

/** 只交给接口当前原文、词形与有限的候选。工程标识、批注和未涉及的词条不离开本机。 */
export function externalInput(text: string, tokens: Token[]): ExternalInput {
  return {
    text,
    words: tokens.map((token) => ({
      surface: token.surface,
      candidates: token.analyses.slice(0, MAX_CANDIDATES).map((analysis) => ({
        forms: analysis.morphs.map((m) => m.form),
        glosses: analysis.morphs.map((m) => m.gloss)
      }))
    }))
  }
}

function suggestion(
  token: Token,
  row: Record<string, unknown>,
  candidates: Analysis[]
): number | null {
  if (row.choice !== undefined && row.choice !== null) {
    const choice = row.choice
    if (
      typeof choice !== 'number' ||
      !Number.isInteger(choice) ||
      choice < 0 ||
      choice >= Math.min(candidates.length, MAX_CANDIDATES)
    )
      throw Error('INVALID_CHOICE')
    return choice
  }
  if (!Array.isArray(row.morphs) || !row.morphs.length) return null
  if (row.morphs.length > 128) throw Error('INVALID_MORPHS')
  const morphs = row.morphs.map((value) => {
    const item = object(value)
    return { form: label(item.form), gloss: label(item.gloss), morphemeId: null }
  })
  // 不接受替换原文或伪造本地词条引用的建议。
  if (
    morphs
      .map((m) => m.form)
      .join('')
      .normalize('NFC') !== token.surface.normalize('NFC')
  )
    throw Error('INVALID_SEGMENTATION')
  const same = candidates.findIndex(
    (a) =>
      a.morphs.length === morphs.length &&
      a.morphs.every((m, i) => m.form === morphs[i].form && m.gloss === morphs[i].gloss)
  )
  if (same >= 0) return same
  candidates.push({ lexemeId: null, slot: null, guess: 'split', morphs })
  return candidates.length - 1
}

function syntaxFor(rows: Record<string, unknown>[]): Token['syntax'][] {
  if (rows.every((row) => row.head == null && row.relation == null && row.pos == null)) return []
  const dependencies = rows.map((row, index) => {
    const head = row.head
    if (
      typeof head !== 'number' ||
      !Number.isInteger(head) ||
      head < 0 ||
      head > rows.length ||
      head === index + 1
    )
      throw Error('INVALID_HEAD')
    return { head, relation: label(row.relation), pos: label(row.pos) }
  })
  if (dependencies.filter((item) => !item.head).length !== 1) throw Error('INVALID_ROOT')
  for (const node of dependencies) {
    let head = node.head,
      steps = 0
    while (head) {
      if (++steps >= dependencies.length) throw Error('INVALID_CYCLE')
      head = dependencies[head - 1].head
    }
  }
  return dependencies
}

/** 已选本地候选得 1，其余按顺序取倒数，新增候选的本地分为零。并列保留原选择。 */
export function combineExternal(tokens: Token[], answer: unknown, weight: number): Token[] {
  if (weight === 0) return tokens
  if (!Number.isInteger(weight) || weight < 0 || weight > 100) throw Error('INVALID_WEIGHT')
  const words = object(answer).words
  if (!Array.isArray(words) || words.length !== tokens.length) throw Error('INVALID_WORD_COUNT')
  const rows = words.map(object),
    syntax = syntaxFor(rows)
  let hasData = syntax.length > 0
  const combined = tokens.map((token, i) => {
    const row = rows[i]
    if (row.surface !== token.surface) throw Error('INVALID_WORD')
    const next = { ...token, analyses: [...token.analyses] }
    if (syntax[i]) next.syntax = syntax[i]
    if (token.confirmed) return next
    const preferred = suggestion(token, row, next.analyses)
    if (preferred === null) return next
    hasData = true
    const confidence = row.confidence ?? 1
    if (
      typeof confidence !== 'number' ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    )
      throw Error('INVALID_CONFIDENCE')
    const current = token.analyses[token.chosen]
    if (!current) {
      next.chosen = preferred
      return next
    }
    const localPrior =
      preferred >= token.analyses.length ? 0 : 1 / (preferred + (preferred < token.chosen ? 2 : 1))
    const preferredScore = (100 - weight) * localPrior + weight * confidence
    if (preferredScore > 100 - weight) next.chosen = preferred
    return next
  })
  if (!hasData && !tokens.every((token) => token.confirmed)) throw Error('EMPTY_ANSWER')
  return combined
}

export async function requestExternalAnalysis(
  api: ExternalAPI,
  text: string,
  tokens: Token[],
  signal: AbortSignal
): Promise<{ tokens: Token[]; status: 'ok' | 'off' | 'cancelled' | 'failed' }> {
  const id = crypto.randomUUID()
  const cancel = (): void => {
    void Promise.resolve(api.cancel(id)).catch(() => {})
  }
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await api.run(id, externalInput(text, tokens))
    if (signal.aborted) return { tokens, status: 'cancelled' }
    if (result.status !== 'ok') return { tokens, status: result.status }
    return { tokens: combineExternal(tokens, result.answer, result.weight), status: 'ok' }
  } catch {
    return { tokens, status: signal.aborted ? 'cancelled' : 'failed' }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
