import { describe, expect, it } from 'vitest'
import { parseRuleText, runRules } from '$lib/engine/sca'
import {
  projectSoundChain,
  traceSoundChain,
  type SoundChainGraph
} from '$lib/engine/sca/soundChain'

const endpoints = ['input', 'output']
const trace = (rules: string, ...words: string[]) =>
  traceSoundChain(
    parseRuleText(rules),
    words.map((word, i) => ({ id: String(i), word }))
  )
const edge = (g: SoundChainGraph, from: string | null, to: string | null) =>
  g.edges.find((e) => e.from === from && e.to === to)
const forms = (g: SoundChainGraph) => g.edges.map((e) => [e.from, e.to])

describe('sound chain evidence', () => {
  const source = [
    '-* Proto',
    'p > t',
    's > t',
    '-* Middle',
    't > k / _a ; before a',
    't > m / _i',
    '-* Modern'
  ].join('\n')
  it('folds multiple stages by individual occurrence, including different branches in the same word', () => {
    const timeline = trace(source, 'pasi', 'si')
    expect(timeline.defaultStageIds).toEqual(['marker:1', 'marker:4', 'marker:7'])
    const middle = projectSoundChain(timeline)
    expect(edge(middle, 's', 't')?.count).toBe(2)
    expect(edge(middle, 't', 'm')?.count).toBe(2)
    const folded = projectSoundChain(timeline, ['marker:7', 'marker:1'])
    expect(forms(folded)).toEqual(
      expect.arrayContaining([
        ['p', 'k'],
        ['s', 'm'],
        ['a', 'a'],
        ['i', 'i']
      ])
    )
    expect(edge(folded, 'p', 'm')).toBeUndefined()
    expect(edge(folded, 's', 'k')).toBeUndefined()
    expect(edge(folded, 'p', 'k')?.evidence[0].rules).toMatchObject([
      { line: 2 },
      { line: 5, context: '_a', comment: 'before a' }
    ])
    expect(edge(folded, 's', 'm')?.evidence[0].rules.map((r) => r.line)).toEqual([3, 6])
    expect(edge(middle, 's', 't')?.evidence[0].toOccurrences).toEqual(
      edge(middle, 't', 'm')?.evidence[0].fromOccurrences
    )
    expect(edge(middle, 'p', 't')?.evidence[0].toOccurrences).not.toEqual(
      edge(middle, 't', 'm')?.evidence[0].fromOccurrences
    )
  })
  it('distinguishes observed fallback, ordinary non-hit retention, and unrelated segments', () => {
    const g = projectSoundChain(trace('a > e?o / _# , _i\np > f / #_ - _s', 'pasa', 'apa', 'psa'))
    expect(edge(g, 'a', 'e')?.evidence[0].rules[0]).toMatchObject({ branch: 'then', context: '_#' })
    expect(edge(g, 'a', 'o')?.evidence[0].rules[0]).toMatchObject({
      branch: 'otherwise',
      context: '_#, _i'
    })
    const retained = edge(g, 'p', 'p')!.evidence
    expect(
      retained.every((x) => x.rules.length === 0 && x.retainedRules?.[0].context === '#_ - _s')
    ).toBe(true)
    expect(edge(g, 's', 's')?.evidence[0].retainedRules).toBeUndefined()
  })
  it('retains a same-sound explicit replacement as a positive hit', () => {
    const g = projectSoundChain(trace('a > a / _#', 'aa'))
    expect(edge(g, 'a', 'a')?.evidence.map((e) => e.rules.length)).toEqual([0, 1])
    expect(edge(g, 'a', 'a')?.evidence[0].retainedRules?.[0].context).toBe('_#')
  })
  it('represents deletion followed by insertion of identical text as two independent events', () => {
    const g = projectSoundChain(trace('p > / #_\n> p / #_', 'pa'), endpoints)
    expect(forms(g)).toEqual(
      expect.arrayContaining([
        ['p', null],
        [null, 'p'],
        ['a', 'a']
      ])
    )
    expect(edge(g, 'p', 'p')).toBeUndefined()
    expect(edge(g, 'p', null)?.evidence[0].toOccurrences).toEqual([])
    expect(edge(g, null, 'p')?.evidence[0].rules.map((r) => r.line)).toEqual([2])
  })
  it('carries an insertion forward if it changed again before the far checkpoint', () => {
    const g = projectSoundChain(trace('> a / #_\n-* Middle\na > e / #_', 'pi'), endpoints)
    expect(edge(g, null, 'e')?.evidence[0].rules.map((r) => r.line)).toEqual([1, 3])
  })
  it('records multi-segment literal coalescence or expansion without manufactured pairings', () => {
    expect(forms(projectSoundChain(trace('ai > e', 'tai')))).toContainEqual(['ai', 'e'])
    expect(forms(projectSoundChain(trace('a > ei', 'pa')))).toContainEqual(['a', 'ei'])
    expect(forms(projectSoundChain(trace('ab > cd', 'ab')))).toEqual([['ab', 'cd']])
  })
  it('follows numbered copies, doubling and metathesis by individual character identities', () => {
    const swapped = projectSoundChain(trace('bm > \\', 'bmbm'))
    expect(forms(swapped)).toEqual([
      ['b', 'b'],
      ['m', 'm']
    ])
    expect(edge(swapped, 'b', 'b')?.evidence[0].toOccurrences).toEqual([
      JSON.stringify([0, 'output', 1])
    ])
    expect(forms(projectSoundChain(trace('t > 2', 't')))).toEqual([['t', 'tt']])
    const g = projectSoundChain(trace('C=pt\nC1aC2 > C2C1', 'pat'))
    expect(edge(g, 'p', 'p')?.evidence[0].toOccurrences).toEqual([JSON.stringify([0, 'output', 1])])
    expect(forms(g)).toContainEqual(['a', null])
  })
  it('preserves the actual captured environment and its second copy', () => {
    const program = parseRuleText('C=pt\nx > C1 / C1_')
    expect(runRules(program, 'px').output).toBe('pp')
    const result = projectSoundChain(traceSoundChain(program, [{ id: 'first', word: 'px' }]))
    expect(forms(result)).toEqual(
      expect.arrayContaining([
        ['p', 'pp'],
        ['x', null]
      ])
    )
  })
  it('names only one stage per simultaneous group and attributes the correct member line', () => {
    const timeline = trace('-( Shift\na > b\nb > c\n-)\n-* End', 'ab')
    expect(timeline.stages.map((s) => s.id)).toEqual(['input', 'rule:4', 'marker:5', 'output'])
    const g = projectSoundChain(timeline, ['input', 'rule:4'])
    expect(edge(g, 'a', 'b')?.evidence[0].rules.map((r) => r.line)).toEqual([2])
    expect(edge(g, 'b', 'c')?.evidence[0].rules.map((r) => r.line)).toEqual([3])
    expect(edge(g, 'a', 'c')).toBeUndefined()
  })
  it('uses referenced rule line and name, with stage positions restricted to the active range', () => {
    const program = parseRuleText('-@ Shared : Start .. Stop\nx > y', {
      resolveInclude: () => ({ text: '-* Start\np > t / _a\n-* Stop\nt > x' })
    })
    const timeline = traceSoundChain(program, [{ id: 'p', word: 'pa' }])
    expect(timeline.stages.map((s) => s.id)).toEqual(['input', 'rule:1', 'rule:2', 'output'])
    const item = edge(projectSoundChain(timeline), 'p', 't')?.evidence[0]
    expect(item?.rules).toMatchObject([{ line: 2, ref: 'Shared', stage: 'Start', context: '_a' }])
    expect(item?.toForm).toBe('ta')
  })
  it('uses visible spellings for multigraphs and prevents transparent declarations turning into historical edges', () => {
    const g = projectSoundChain(trace('th|θ\n-* Start\nθ > s / _#\n-* End', 'bath', 'bat.h'))
    expect(edge(g, 'th', 's')?.evidence[0]).toMatchObject({ fromForm: 'bath', toForm: 'bas' })
    expect(g.edges.some((e) => e.from === 'θ' || e.to === 'θ')).toBe(false)
    const preserved = projectSoundChain(trace('|t͡s\ns > z', 't͡sa'))
    expect(edge(preserved, 't͡s', 't͡s')?.count).toBe(1)
  })
  it('handles empty rules, grapheme modifiers, IPA stress, duplicated names and unavailable words', () => {
    const timeline = trace('-* X\n-* X', 'ˈtʰã', 'a'.repeat(65537))
    expect(timeline.skippedSamples).toBe(1)
    expect(timeline.defaultStageIds).toEqual(['marker:1', 'marker:2'])
    expect(forms(projectSoundChain(timeline))).toEqual([
      ['tʰ', 'tʰ'],
      ['ã', 'ã']
    ])
    expect(projectSoundChain(trace('', '')).edges).toEqual([])
    expect(projectSoundChain(timeline, ['missing', 'marker:1']).stages.map((s) => s.id)).toEqual([
      'marker:1'
    ])
  })
  it('keeps custom stress signs in the initial example but excludes them from sound loss', () => {
    const program = parseRuleText('t > d', { stressSymbols: { primary: 'ˊ', secondary: 'ˋ' } })
    const g = projectSoundChain(traceSoundChain(program, [{ id: 'w', word: 'ˊta' }]))
    expect(forms(g)).toEqual([
      ['t', 'd'],
      ['a', 'a']
    ])
    expect(edge(g, 't', 'd')?.evidence[0]).toMatchObject({ fromForm: 'ˊta', toForm: 'ˈda' })
  })
  it('collects a long chain in source order across all hidden rule boundaries', () => {
    const rules = Array.from({ length: 700 }, (_, i) => (i % 2 ? 'b > a' : 'a > b')).join('\n')
    const g = projectSoundChain(trace(rules, 'a'))
    const hits = edge(g, 'a', 'a')?.evidence[0].rules
    expect(hits).toHaveLength(700)
    expect(hits?.at(-1)?.line).toBe(700)
  })
  it('segments Aelith examples into sounds even when whole words are also morpheme references', () => {
    const program = parseRuleText('th|θ\nu > o / _#\nθ > s / _#', {
      morphemes: { house: ['kasu'], sun: ['nol'], child: ['ilen'] }
    })
    const words = ['kasu', 'nol', 'ilen', 'ath']
    expect(program.classes.get('@house')).toEqual(['kasu'])
    const graph = projectSoundChain(
      traceSoundChain(
        program,
        words.map((word) => ({ id: word, word }))
      )
    )
    expect(edge(graph, 'u', 'o')?.evidence[0].fromForm).toBe('kasu')
    expect(edge(graph, 'th', 's')?.evidence[0].fromForm).toBe('ath')
    expect(graph.nodes.some((n) => words.includes(n.sound ?? ''))).toBe(false)
  })
})
