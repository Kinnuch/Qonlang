import { expect, it } from 'vitest'
import { createLanguage, createLexeme } from '$lib/core/factory'
import type { ToneConstraint } from '$lib/core/toneModel'
import { resolveToneFlow } from '$lib/core/toneFlow'

function apply(melody: string, constraints: ToneConstraint[], nucleus?: number | null) {
  const language = createLanguage({ name: 'Surface' })
  language.syllable.enabled = true
  language.prosody.type = 'pitch'
  language.prosody.toneSystem = {
    enabled: true,
    unit: 'syllable',
    phonemes: [
      { id: 'H', name: 'High', levels: [5] },
      { id: 'L', name: 'Low', levels: [1] }
    ],
    patterns: [{ id: 'word', name: 'Lexical', tones: [...melody], repeat: 'none' }],
    defaultPatternId: 'word',
    rules: [],
    constraints
  }
  const word = createLexeme(language.id, 'ka'.repeat(melody.length))
  if (nucleus !== undefined) word.wordTone = { nucleus }
  return resolveToneFlow(undefined, language, word.lemma, word)!
}
function rule(kind: ToneConstraint['kind'], options: Partial<ToneConstraint> = {}): ToneConstraint {
  return { id: kind, name: kind, enabled: true, kind, ...options }
}
it('applies initial lowering only under the selected nucleus condition, preserving a lexical initial accent', () => {
  const constraints = [rule('initial-low', { trigger: 'nucleus-noninitial' })]
  expect(apply('HHL', constraints, 1).surface).toEqual([[5], [5], [1]])
  expect(apply('HHL', constraints, 2).surface).toEqual([[1], [5], [1]])
  expect(apply('HHL', constraints, null).surface).toEqual([[5], [5], [1]])
})
it('bounds high units by word length, honors the chosen edge, and skips disabled constraints', () => {
  const c = rule('max-high', { count: 1, side: 'last', minUnits: 3 })
  expect(apply('HH', [c]).surface).toEqual([[5], [5]])
  expect(apply('HHH', [c]).surface).toEqual([[1], [1], [5]])
  expect(apply('HHH', [{ ...c, side: 'first' }]).surface).toEqual([[5], [1], [1]])
  expect(apply('HHH', [{ ...c, enabled: false }]).surface).toEqual([[5], [5], [5]])
})
it('runs constraints in order and reports earlier constraints left unsatisfied', () => {
  const run = rule('high-run', { count: 2 }),
    max = rule('max-high', { count: 1 })
  const first = apply('LLL', [run, max]),
    second = apply('LLL', [max, run])
  expect(first.surface).toEqual([[1], [1], [5]])
  expect(first.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'constraint-unsatisfied', id: run.id })
  )
  expect(second.surface).toEqual([[1], [5], [5]])
  expect(second.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'constraint-unsatisfied', id: max.id })
  )
})
it('allows a toneless nucleus condition to supply a surface H while keeping the underlying layer', () => {
  const result = apply('LL', [rule('require-high', { trigger: 'no-nucleus', side: 'first' })], null)
  expect(result.underlying).toEqual([[1], [1]])
  expect(result.surface).toEqual([[5], [1]])
})
it('joins disjoint H spans even when another consecutive HH run already exists', () => {
  const c = rule('join-highs')
  expect(apply('HLHH', [c]).surface).toEqual([[5], [5], [5], [5]])
  expect(apply('LHL', [c]).surface).toEqual([[1], [5], [1]])
  expect(apply('LL', [c]).surface).toEqual([[1], [1]])
})
