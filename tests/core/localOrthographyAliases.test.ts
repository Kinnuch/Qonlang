import { describe, it, expect } from 'vitest'
import { createLanguage } from '$lib/core/factory'
import { ipaUnits, spellToIpa } from '$lib/core/pronounce'
import { prepareGenerationAnalysis } from '$lib/core/wordGeneration'

describe('orthography-local multigraph aliases', () => {
  it('does not leak an inferred accented-vowel placeholder into IPA or change spelling display', () => {
    const lang = createLanguage({ name: 'Synthetic local alias' })
    const ortho = lang.orthographies[0]
    ortho.rulesToIpa = 'oi|î\nx > k'
    expect(ipaUnits(lang, [['oi', 'î']])).toEqual([])
    expect(spellToIpa(lang, ortho, 'xoim')).toBe('koim')
    expect(prepareGenerationAnalysis(lang).display('xoim')).toBe('xîm')
  })
  it('keeps a local target explicitly declared as a phoneme and equivalent decomposed symbols', () => {
    const lang = createLanguage({ name: 'Declared local unit' }),
      ortho = lang.orthographies[0]
    lang.phonemes = [
      { id: 'unit', symbol: 'i\u0302', graphemes: {}, features: { type: 'vowel' }, notes: '' }
    ]
    ortho.rulesToIpa = 'oi|î\nx > k'
    expect(spellToIpa(lang, ortho, 'xoi')).toBe('kî')
  })
  it('retains historical global IPA aliases, and does not run spelling aliases on converted IPA', () => {
    const lang = createLanguage({ name: 'Global unit' }),
      ortho = lang.orthographies[0]
    lang.digraphs = [{ from: 'th', to: 'θ' }]
    expect(spellToIpa(lang, ortho, 'tha')).toBe('θa')
    lang.digraphs = [{ from: 'eo', to: 'ê' }]
    lang.phonemes = [
      {
        id: 'e',
        symbol: 'ɛ',
        graphemes: { [ortho.id]: 'e' },
        features: { type: 'vowel' },
        notes: ''
      },
      {
        id: 'o',
        symbol: 'ɔ',
        graphemes: { [ortho.id]: 'o' },
        features: { type: 'vowel' },
        notes: ''
      }
    ]
    expect(spellToIpa(lang, ortho, 'eo')).toBe('ê')
    lang.phonemes[0].symbol = 'e'
    lang.phonemes[0].graphemes[ortho.id] = 'x'
    lang.phonemes[1].symbol = 'o'
    lang.phonemes[1].graphemes[ortho.id] = 'y'
    expect(spellToIpa(lang, ortho, 'xy')).toBe('eo')
  })
})
