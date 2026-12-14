import { describe, expect, it } from 'vitest'
import { parseRuleText } from '$lib/engine/sca'
import { traceSoundChain, projectSoundChain } from '$lib/engine/sca/soundChain'
import {
  layoutChain,
  chainHighlight,
  visiblePair,
  chainStageMemory,
  restoreChainColumns
} from '$lib/ui/chainView'

function comparison() {
  const program = parseRuleText('-* A\np > t / _a\ns > t / _i\n-* B\nt > k / _a\nt > m / _i\n-* C')
  const trace = traceSoundChain(program, [
    { id: 'one', word: 'pa' },
    { id: 'two', word: 'si' }
  ])
  const stages = trace.stages.filter((s) => s.kind === 'marker')
  return {
    trace,
    stages,
    graph: projectSoundChain(
      trace,
      stages.map((s) => s.id)
    )
  }
}
describe('stage comparison view', () => {
  it('draws crossings over folded columns only for actual sample routes', () => {
    const { trace, stages } = comparison()
    const end = projectSoundChain(trace, [stages[0].id, stages[2].id])
    const layout = layoutChain(end, stages, [stages[1].id], false)
    expect(layout.stages.map((c) => c.folded)).toEqual([false, true, false])
    expect(layout.edges.map((e) => [e.from, e.to])).toEqual(
      expect.arrayContaining([
        ['p', 'k'],
        ['s', 'm']
      ])
    )
    expect(
      layout.edges.some((e) => (e.from === 'p' && e.to === 'm') || (e.from === 's' && e.to === 'k'))
    ).toBe(false)
    expect(layout.edges.some((e) => e.from === 'a' && e.to === 'a')).toBe(false)
  })
  it('highlights the originating occurrence through mergers and later splits', () => {
    const { graph, stages, trace } = comparison()
    const origin = graph.nodes.find((n) => n.stageId === stages[0].id && n.sound === 'p')!
    const correct = graph.edges.find((e) => e.from === 't' && e.to === 'k')!,
      other = graph.edges.find((e) => e.from === 't' && e.to === 'm')!
    const lit = chainHighlight(graph, origin, null)
    expect(lit.has(correct.id)).toBe(true)
    expect(lit.has(other.id)).toBe(false)
    const cross = projectSoundChain(trace, [stages[0].id, stages[2].id]).edges.find(
      (e) => e.from === 'p' && e.to === 'k'
    )!
    const selected = chainHighlight(graph, null, cross)
    expect(selected.has(correct.id)).toBe(true)
    expect(selected.has(other.id)).toBe(false)
    const middle = graph.nodes.find((n) => n.stageId === stages[1].id && n.sound === 't')!
    expect(chainHighlight(graph, middle, null).has(other.id)).toBe(true)
    const pos = layoutChain(graph, stages, [], true).nodes.get(middle.id)!
    expect([pos.inCount, pos.outCount]).toEqual([2, 2])
  })
  it('centers mergers between the branches and keeps unrelated sounds level when columns differ in size', () => {
    const { graph, stages } = comparison()
    const layout = layoutChain(graph, stages, [], true, 900)
    const pos = (symbol: string, col: number) =>
      [...layout.nodes.values()].find(
        (n) => n.node.sound === symbol && n.node.stageId === stages[col].id
      )!
    expect(layout.width).toBe(900)
    expect(pos('t', 1).y).toBe((pos('p', 0).y + pos('s', 0).y) / 2)
    expect(pos('t', 1).y).toBe((pos('k', 2).y + pos('m', 2).y) / 2)
    expect(pos('a', 0).y).toBe(pos('a', 1).y)
    expect(pos('a', 1).y).toBe(pos('a', 2).y)
    expect(pos('p', 0).x).toBe(layout.centers.get(stages[0].id))
    expect(pos('t', 1).width).toBeLessThan(60)
    expect(layoutChain(graph, stages, [], true, 240).width).toBeGreaterThan(240)
  })
  it('chooses usable comparison endpoints after removing a column', () => {
    expect(visiblePair(['A', 'B', 'C'])).toEqual(['A', 'C'])
    expect(visiblePair(['A', 'B'], 'B', 'C')).toEqual(['A', 'B'])
    expect(visiblePair(['B'])).toBeNull()
  })

  it('restores named stages and exact rule boundaries across inserted lines without confusing a replacement at the old line', () => {
    const initial = traceSoundChain(parseRuleText('-* A\np > t\n-* B\nt > k\n-* C'), [])
    const oldMemory = chainStageMemory(
      initial.stages,
      parseRuleText('-* A\np > t\n-* B\nt > k\n-* C')
    )
    const target = initial.stages.find((s) => s.kind === 'rule' && s.name.includes('t > k'))!
    const middle = initial.stages.find((s) => s.name === 'B')!
    const stored = [oldMemory.key(middle.id), oldMemory.key(target.id)]
    const after = parseRuleText('-* A\np > t\nz > s\n-* B\nt > k\n-* C')
    const changed = traceSoundChain(after, [])
    const newMemory = chainStageMemory(changed.stages, after)
    expect(newMemory.id(stored[0])).toBe(changed.stages.find((s) => s.name === 'B')?.id)
    expect(newMemory.id(stored[1])).toBe(changed.stages.find((s) => s.name === 't > k')?.id)
    expect(newMemory.id(stored[1])).not.toBe(target.id)
    const replaced = parseRuleText('-* A\np > t\n-* B\nx > h\n-* C')
    const edited = traceSoundChain(replaced, []),
      editedMemory = chainStageMemory(edited.stages, replaced)
    expect(editedMemory.id(stored[1])).toBeUndefined()
    expect(restoreChainColumns(stored, editedMemory, edited.defaultStageIds)).toEqual(
      edited.defaultStageIds
    )
    expect(restoreChainColumns([], editedMemory, edited.defaultStageIds)).toEqual([])
  })
})
