import { expect, it } from 'vitest'
import { parseRuleText } from '$lib/engine/sca'
import { MAX_CHAIN_TRIALS, ruleTrialSteps } from '$lib/engine/sca/chainTrials'
import {
  traceSoundChain,
  projectSoundChain,
  type SoundChainSample
} from '$lib/engine/sca/soundChain'

const trials = (source: string) =>
  [...ruleTrialSteps(parseRuleText(source))].filter((w): w is SoundChainSample => !!w)

it('derives trial examples from rules alone, retains real merger paths and skips a candidate whose target is unreachable', () => {
  const source = '-* Early\np > t / _a\ns > t / _i\n-* Middle\nt > k / _a\nt > m / _i\n-* Late'
  const samples = trials(source)
  expect(samples.map((s) => s.word)).toEqual(expect.arrayContaining(['pa', 'si']))
  const trace = traceSoundChain(parseRuleText(source), samples)
  const cols = trace.stages.filter((s) => s.kind === 'marker')
  const edges = projectSoundChain(trace, [cols[0].id, cols[2].id]).edges
  expect(
    edges.find((e) => e.from === 'p' && e.to === 'k')?.evidence.some((x) => x.word === 'pa')
  ).toBe(true)
  expect(edges.some((e) => e.from === 'p' && e.to === 'm')).toBe(false)
  expect(trials('p > t\np > k / _i').map((s) => s.word)).not.toContain('pi')
  expect(trials('p > p')).toEqual([])
})
it('caps and deduplicates generated samples in large rule sets', () => {
  const source = Array.from(
    { length: 70 },
    (_, i) => String.fromCodePoint(0x4e00 + i) + ' > z'
  ).join('\n')
  const samples = trials(source)
  expect(samples).toHaveLength(MAX_CHAIN_TRIALS)
  expect(new Set(samples.map((s) => s.word)).size).toBe(samples.length)
})
