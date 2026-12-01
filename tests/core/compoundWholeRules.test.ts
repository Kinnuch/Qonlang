import { describe, it, expect } from 'vitest'
import { createProject, createLexeme } from '$lib/core/factory'
import {
  prepareCompoundJoin,
  orderCompoundJoinSteps,
  type CompoundJoinStep
} from '$lib/core/compoundJoin'
import { createCompoundLexeme } from '$lib/core/compoundBuilder'
function fixture() {
  const p = createProject({ name: 'Whole join rules', template: 'blank', uiLocale: 'en' }),
    language = p.languages[0]
  p.ruleSets = [
    {
      id: 'whole',
      name: 'Join assimilation',
      text: 'b > p / _p',
      notes: '',
      stageLanguages: {},
      testWords: '',
      updatedAt: ''
    }
  ]
  return { p, language, run: prepareCompoundJoin(p, language) }
}
const whole = (id = 'whole', ruleSetId: string | null = 'whole'): CompoundJoinStep => ({
  id,
  kind: 'sca',
  ruleSetId
})
describe('compound whole-word sound-change phase', () => {
  it('applies across the real join, after boundary operations, without changing sources', () => {
    const { p, language, run } = fixture(),
      a = createLexeme(language.id, 'ab-'),
      b = createLexeme(language.id, 'pa')
    p.lexemes = [a, b]
    const before = JSON.stringify(p)
    const result = run(a.lemma, b.lemma, [{ id: 'sep', kind: 'separator', text: '' }, whole()])
    expect(result).toMatchObject({ surface: 'appa', valid: true, whole: true })
    expect(result.trace[1].before.surface).toBe('abpa')
    expect(result.trace[1].after.surface).toBe('appa')
    expect(JSON.stringify(p)).toBe(before)
    const word = createCompoundLexeme(p, {
      languageId: language.id,
      firstId: a.id,
      secondId: b.id,
      lemma: result.surface
    })!
    expect(word.etymology.sources).toEqual([
      { kind: 'lexeme', id: a.id },
      { kind: 'lexeme', id: b.id }
    ])
    expect(a.lemma).toBe('ab-')
    expect(b.lemma).toBe('pa')
  })
  it('supports multiple whole-word sets in explicit order and reads edited rule text', () => {
    const { p, run } = fixture()
    p.ruleSets.push({ ...p.ruleSets[0], id: 'second', text: 'a > e / #_' })
    expect(run('ab', 'pa', [whole(), whole('next', 'second')]).surface).toBe('eppa')
    p.ruleSets[0].text = 'b > t / _p'
    expect(run('ab', 'pa', [whole()]).surface).toBe('atpa')
  })
  it('matches a multigraph assembled across the two sources and uses current classes', () => {
    const { p, language, run } = fixture()
    p.ruleSets[0].text = 'th|θ\nθ > s'
    expect(run('t', 'ha', [whole()]).surface).toBe('sa')
    p.ruleSets[0].text = 'K > x'
    language.classes = [{ id: 'k', name: 'K', members: ['b'], featureQuery: null }]
    expect(run('ab', 'pa', [whole()]).surface).toBe('axpa')
    language.classes[0].members = ['p']
    expect(run('ab', 'pa', [whole()]).surface).toBe('abxa')
  })
  it('keeps no selection as a no-op, and diagnoses a removed or invalid rule set', () => {
    const { p, run } = fixture()
    expect(run('ab-', '-pa', [whole('empty', null)])).toMatchObject({
      surface: 'ab--pa',
      valid: true
    })
    expect(run('ab', 'pa', [whole('missing', 'deleted')])).toMatchObject({
      surface: 'abpa',
      valid: false,
      issue: 'missingRuleSet'
    })
    p.ruleSets[0].text = 'a b c'
    const result = run('ab', 'pa', [whole()])
    expect(result.valid).toBe(false)
    expect(result.issue).toBe('invalidSoundChange')
    expect(result.surface).toBe('abpa')
  })
  it('never guesses a left/right boundary after whole-word changes', () => {
    const { run } = fixture()
    const result = run('ab', 'pa', [whole(), { id: 'drop', kind: 'drop-left', count: 1, times: 1 }])
    expect(result).toMatchObject({ surface: 'appa', valid: false, issue: 'wholeBeforeBoundary' })
  })
  it('places newly added boundary adjustments before the last phase and retains IDs/order', () => {
    const rules = whole(),
      drop: CompoundJoinStep = { id: 'drop', kind: 'drop-left', count: 1, times: 1 },
      empty: CompoundJoinStep = { id: 'empty', kind: 'none' },
      second = whole('second')
    const input = [rules, drop, second, empty],
      ordered = orderCompoundJoinSteps(input)
    expect(ordered).toEqual([drop, empty, rules, second])
    expect(input).toEqual([rules, drop, second, empty])
    expect(ordered[0]).toBe(drop)
  })
})
