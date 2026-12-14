import { describe, expect, it, vi } from 'vitest'
import { combineExternal, externalInput, requestExternalAnalysis } from '$lib/engine/gloss/external'
import type { Token } from '$lib/core/model'

const words: Token[] = [
  {
    surface: 'kasolar',
    confirmed: false,
    chosen: 0,
    analyses: [
      {
        lexemeId: 'secret-id',
        slot: null,
        morphs: [{ form: 'kasolar', gloss: 'house', morphemeId: null }]
      },
      {
        lexemeId: 'base',
        slot: 'PL',
        morphs: [
          { form: 'kaso', gloss: 'house', morphemeId: null },
          { form: 'lar', gloss: 'PL', morphemeId: null }
        ]
      }
    ]
  }
]
const proposed = {
  words: [{ surface: 'kasolar', choice: 1, pos: 'N', head: 0, relation: 'root', confidence: 1 }]
}
describe('external analysis', () => {
  it('combines relative rank with model confidence and preserves local links', () => {
    expect(combineExternal(words, proposed, 0)).toBe(words)
    expect(combineExternal(words, proposed, 10)[0].chosen).toBe(0)
    const mixed = combineExternal(words, proposed, 90)[0]
    expect(mixed.chosen).toBe(1)
    expect(mixed.analyses[mixed.chosen].lexemeId).toBe('base')
    expect(mixed.syntax).toEqual({ pos: 'N', head: 0, relation: 'root' })
    expect(words[0].chosen).toBe(0)
    expect(combineExternal([{ ...words[0], confirmed: true }], proposed, 100)[0].chosen).toBe(0)
    expect(JSON.stringify(externalInput('kasolar', words))).not.toContain('secret-id')
  })
  it('keeps new decompositions editable and never accepts altered word forms', () => {
    const row = {
      surface: 'kasolar',
      morphs: [
        { form: 'ka', gloss: 'a' },
        { form: 'solar', gloss: 'b' }
      ]
    }
    const mixed = combineExternal(words, { words: [row] }, 100)[0]
    expect(mixed.confirmed).toBe(false)
    expect(mixed.analyses[mixed.chosen].morphs.map((m) => m.form)).toEqual(['ka', 'solar'])
    expect(() =>
      combineExternal(words, { words: [{ ...row, morphs: [{ form: 'xyz', gloss: 'x' }] }] }, 100)
    ).toThrow()
    expect(() =>
      combineExternal(words, { words: [{ surface: 'kasolar', choice: 5 }] }, 100)
    ).toThrow()
    expect(() =>
      combineExternal(words, { words: [{ ...proposed.words[0], head: 1 }] }, 100)
    ).toThrow()
    expect(() =>
      combineExternal(
        [...words, ...words, ...words],
        { words: [0, 3, 2].map((head) => ({ ...proposed.words[0], head })) },
        100
      )
    ).toThrow()
  })
})

it('never sends after the local step is cancelled and ignores a late reply after confirmation', async () => {
  const run = vi.fn(async () => ({ status: 'ok' as const, weight: 100, answer: proposed }))
  const api = { run, cancel: vi.fn(), read: vi.fn(), save: vi.fn() }
  const leaving = new AbortController()
  leaving.abort()
  await expect(requestExternalAnalysis(api, 'kasolar', words, leaving.signal)).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
  const editing = new AbortController()
  const pending = requestExternalAnalysis(api, 'kasolar', words, editing.signal)
  editing.abort()
  const result = await pending
  expect(api.cancel).toHaveBeenCalledOnce()
  expect(result.status).toBe('cancelled')
  expect(result.tokens).toBe(words)
  expect(result.tokens[0].chosen).toBe(0)
})
