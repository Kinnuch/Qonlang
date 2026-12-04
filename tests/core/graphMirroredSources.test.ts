import { describe, it, expect } from 'vitest'
import { createProject, createLexeme } from '$lib/core/factory'
import { createLexemeGraph, collectLexemeGraph } from '$lib/core/lexemeGraph'
function fixture() {
  const p = createProject({ name: 'Mirror graph', template: 'blank', uiLocale: 'en' }),
    a = createLexeme(p.languages[0].id, 'pa'),
    b = createLexeme(p.languages[0].id, 'pata')
  a.id = 'a'
  b.id = 'b'
  b.etymology.type = 'derivation'
  b.etymology.sources = [{ kind: 'lexeme', id: a.id }]
  p.lexemes = [a, b]
  return { p, a, b }
}
const edges = (p: ReturnType<typeof fixture>['p']) =>
  collectLexemeGraph(createLexemeGraph(p, ['en']), 'l:a', { depth: 2 }).edges
describe('legacy automatically mirrored etymology relations', () => {
  it('draws the current source and its auto-synced name once without changing stored relations', () => {
    const { p, a, b } = fixture()
    b.relations = [{ kind: 'derivation', lexemeId: a.id }]
    const before = JSON.stringify(p)
    expect(edges(p).map((e) => [e.type, e.from, e.to])).toEqual([['source', 'l:a', 'l:b']])
    expect(JSON.stringify(p)).toBe(before)
  })
  it('keeps different meanings and independently recorded direction', () => {
    const { p, a, b } = fixture()
    b.relations = [
      { kind: 'derivation', lexemeId: a.id },
      { kind: 'contrast', lexemeId: a.id }
    ]
    a.relations = [
      { kind: 'derivation', lexemeId: b.id },
      { kind: 'contrast', lexemeId: b.id }
    ]
    const graph = edges(p)
    expect(graph.filter((e) => e.type === 'source')).toHaveLength(1)
    expect(
      graph.filter((e) => e.type === 'relation').map((e) => [e.from, e.to, e.label.value])
    ).toEqual(
      expect.arrayContaining([
        ['l:b', 'l:a', 'contrast'],
        ['l:a', 'l:b', 'contrast']
      ])
    )
    expect(
      graph.filter((e) => e.type === 'relation' && e.label.value === 'derivation')
    ).toHaveLength(0)
    expect(graph.filter((e) => e.type === 'relation' && e.label.value === 'contrast')).toHaveLength(
      2
    )
  })
  it('retains both actual source directions in a cycle and does not merge cognate/synonym facts', () => {
    const { p, a, b } = fixture()
    a.etymology.type = 'derivation'
    a.etymology.sources = [{ kind: 'lexeme', id: b.id }]
    a.relations = [{ kind: 'derivation', lexemeId: b.id }]
    b.relations = [{ kind: 'derivation', lexemeId: a.id }]
    a.senses[0].definition.en = 'same'
    b.senses[0].definition.en = 'same'
    expect(
      edges(p)
        .filter((e) => e.type === 'source')
        .map((e) => [e.from, e.to])
    ).toEqual(
      expect.arrayContaining([
        ['l:a', 'l:b'],
        ['l:b', 'l:a']
      ])
    )
    expect(edges(p).some((e) => e.type === 'synonym')).toBe(true)
  })
  it('keeps a same-named relation when it no longer mirrors a current explicit lexeme source', () => {
    const { p, a, b } = fixture()
    b.etymology.sources = []
    b.relations = [{ kind: 'derivation', lexemeId: a.id }]
    expect(edges(p).filter((e) => e.type === 'relation')).toHaveLength(1)
  })
})
