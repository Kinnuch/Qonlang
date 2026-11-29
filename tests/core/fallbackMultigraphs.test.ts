import { describe, expect, it } from 'vitest'
import { createLanguage } from '$lib/core/factory'
import { spellToIpa, transcribe } from '$lib/core/pronounce'
function fixture() {
  const lang = createLanguage({ name: 'Fallback alias QA' }),
    ortho = lang.orthographies[0]
  lang.digraphs = [{ from: 'eo', to: 'ê' }]
  lang.phonemes = [
    ['ɛ', 'e'],
    ['ɔ', 'o'],
    ['ê', ''],
    ['e', 'x'],
    ['o', 'y']
  ].map(([symbol, spelling]) => ({
    id: symbol,
    symbol,
    features: { type: 'vowel' },
    graphemes: { [ortho.id]: spelling },
    notes: ''
  }))
  return { lang, ortho }
}
describe('fallback aliases match original spelling exactly once', () => {
  it('recognizes eo before converting individual e/o to ɛ/ɔ in a whole context', () => {
    const { lang, ortho } = fixture()
    expect(spellToIpa(lang, ortho, 'qeostist')).toBe('qêstist')
    expect(transcribe(lang, ortho, 'qeostist')).toBe('qêstist')
  })
  it('does not convert already-produced IPA e+o as if it were original eo spelling', () => {
    const { lang, ortho } = fixture()
    expect(spellToIpa(lang, ortho, 'qxystist')).toBe('qeostist')
    expect(spellToIpa(lang, ortho, 'e o')).toBe('ɛ ɔ')
  })
})
