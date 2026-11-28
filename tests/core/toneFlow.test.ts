import { describe, it, expect } from 'vitest'
import { createProject, createLexeme, createMorpheme } from '$lib/core/factory'
import {
  resolveToneFlow,
  resolveWordTone,
  toneTier,
  toneMarkedIPA,
  parseToneLevels,
  createToneSystem
} from '$lib/core/toneFlow'
import {
  parseProject,
  serializeProject,
  projectFromFolder,
  projectToFolder
} from '$lib/core/serialize'
import { toneGeometry } from '$lib/ui/toneGeometry'
function fixture(seq: (string | null)[] = ['H', 'L']) {
  const p = createProject({
      name: 'General tone QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.3'
    }),
    l = p.languages[0],
    w = createLexeme(l.id, 'kamaka')
  l.prosody.type = 'tone'
  l.prosody.toneSystem = {
    enabled: true,
    unit: 'syllable',
    phonemes: [
      { id: 'H', name: 'H', levels: [5] },
      { id: 'L', name: 'L', levels: [1] },
      { id: 'F', name: 'F', levels: [5, 1] }
    ],
    patterns: [{ id: 'word', name: 'Word', tones: seq, repeat: 'none' }],
    defaultPatternId: 'word',
    defaultToneId: 'L',
    rules: [],
    constraints: []
  }
  p.lexemes.push(w)
  return { p, l, w, s: l.prosody.toneSystem }
}
describe('generic tone allocation, variants, sandhi and display', () => {
  it('allocates word melody then fills only missing units', () => {
    const { p, l, w } = fixture(['H', null])
    const r = resolveToneFlow(p, l, 'kamaka', w)!
    expect(toneTier(r.underlying)).toBe('H ∅ L')
    expect(r.trace.map((t) => t.phase)).toEqual(['pattern', 'unit', 'default'])
  })
  it('morpheme and per-unit links override melody without default overwriting explicit null', () => {
    const { p, l, w } = fixture(['H', 'H', 'H'])
    const m = createMorpheme(l.id)
    m.tone = { tones: ['F'], repeat: 'last' }
    p.morphemes.push(m)
    w.wordTone = {
      morphemes: [{ id: 'bind', morphemeId: m.id, start: 2, count: 2 }],
      units: { '3': null }
    }
    const r = resolveToneFlow(p, l, 'kamaka', w)!
    expect(toneTier(r.surface)).toBe('H HL ∅')
    expect(r.trace[1].phase).toBe('morpheme')
  })
  it('does not use a foreign-language morpheme and reports its stale link', () => {
    const { p, l, w } = fixture()
    const m = createMorpheme('foreign')
    m.tone = { tones: ['F'], repeat: 'last' }
    p.morphemes.push(m)
    w.wordTone = { morphemes: [{ id: 'bind', morphemeId: m.id, start: 1, count: 1 }] }
    expect(resolveToneFlow(p, l, 'ka', w)!.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'morpheme-missing' })
    )
  })
  it('bounds huge historical range counts by actual units', () => {
    const { p, l, w } = fixture()
    const m = createMorpheme(l.id)
    m.tone = { tones: ['F'], repeat: 'cycle' }
    p.morphemes.push(m)
    w.wordTone = { morphemes: [{ id: 'huge', morphemeId: m.id, start: 1, count: 1e20 }] }
    const r = resolveToneFlow(p, l, 'kamaka', w)!
    expect(toneTier(r.surface)).toBe('HL HL HL')
    expect(r.diagnostics.some((d) => d.code === 'range')).toBe(true)
  })
  it('selects first same-tone variant using unit count, negative position and neighbors', () => {
    const { p, l, w, s } = fixture(['H', 'H', 'H'])
    s.phonemes[0].variants = [
      { id: 'last', name: 'last', when: { at: -1, minUnits: 3, before: '@H' }, levels: [5, 1] },
      { id: 'all', name: 'all', when: {}, levels: [3] }
    ]
    const r = resolveToneFlow(p, l, 'kamaka', w)!
    expect(toneTier(r.surface)).toBe('M M HL')
    expect(r.trace.filter((t) => t.phase === 'variant').map((t) => t.id)).toEqual([
      'all',
      'all',
      'last'
    ])
  })
  it('resolves external context tone IDs to their base heights before matching H or none', () => {
    const { p, l, w, s } = fixture(['L'])
    s.rules = [{ id: 'ctx', name: 'ctx', enabled: true, when: { before: '@H' }, outputToneId: 'H' }]
    expect(toneTier(resolveToneFlow(p, l, 'ka', w, { before: 'H' })!.surface)).toBe('H')
    s.rules[0].when.before = '@none'
    expect(toneTier(resolveToneFlow(p, l, 'ka', w, { before: 'H' })!.surface)).toBe('L')
  })
  it('supports simultaneous and left-to-right sequential context matching', () => {
    const { p, l, w, s } = fixture(['H', 'H', 'H'])
    s.rules = [
      {
        id: 'rule',
        name: 'rule',
        enabled: true,
        target: 'H',
        when: { before: 'H' },
        outputToneId: 'L',
        simultaneous: true
      }
    ]
    expect(toneTier(resolveToneFlow(p, l, 'kamaka', w)!.surface)).toBe('H L L')
    s.rules[0].simultaneous = false
    expect(toneTier(resolveToneFlow(p, l, 'kamaka', w)!.surface)).toBe('H L H')
  })
  it('keeps original project state and supports trace-free compact rendering', () => {
    const { p, l, w } = fixture()
    const before = serializeProject(p),
      r = resolveToneFlow(p, l, 'kamaka', w)!,
      fast = resolveToneFlow(p, l, 'kamaka', w, undefined, { trace: false })!
    expect(fast.surface).toEqual(r.surface)
    expect(fast.trace).toEqual([])
    expect(serializeProject(p)).toBe(before)
    r.surface[0][0] = 1
    expect(l.prosody.toneSystem!.phonemes[0].levels).toEqual([5])
  })
  it('keeps new optional tone state in JSON and folder formats', () => {
    const { p, l, w } = fixture()
    w.wordTone = { patternId: 'word', units: { '1': null }, nucleus: null }
    const m = createMorpheme(l.id)
    m.tone = { tones: ['H'], repeat: 'last' }
    p.morphemes.push(m)
    const round = parseProject(serializeProject(p)),
      folder = projectFromFolder(projectToFolder(p))
    expect(round.lexemes[0].wordTone).toEqual(w.wordTone)
    expect(folder.morphemes[0].tone).toEqual(m.tone)
    expect(folder.languages[0].prosody.toneSystem).toEqual(l.prosody.toneSystem)
  })
  it('adapts an old custom pitch pattern to a multi-level long syllable and keeps arrow choices', () => {
    const { p, l, w } = fixture()
    delete l.prosody.toneSystem
    l.prosody.type = 'pitch'
    l.prosody.pitchPatterns = [
      {
        id: 'old',
        name: 'Old',
        kind: 'custom',
        unit: 'syllable',
        contours: [[5, 1]],
        after: 'L',
        arrow: { mode: 'up', positions: [1] }
      }
    ]
    w.pitchAccent = { patternId: 'old' }
    const r = resolveWordTone(p, l, 'kaː', w)!
    expect(toneTier(r.surface)).toBe('HL')
    expect(r.units).toEqual(['kaː'])
    expect(toneGeometry(r).arrows).toContainEqual(expect.objectContaining({ unit: 1, up: true }))
    r.arrow = { mode: 'none' }
    expect(toneGeometry(r).arrows).toEqual([])
  })
  it('marks after a long-vowel modifier rather than splitting its IPA segment', () => {
    const { p, l, w, s } = fixture(['H', 'L'])
    s.unit = 'mora'
    const r = resolveToneFlow(p, l, 'kaː', w)!
    expect(toneMarkedIPA('kaː', r)).toBe('kaː˥˩')
    expect(r.surface).toEqual([[5], [1]])
  })
  it.each([
    ['kwe˥˩', [[5, 1]], 'kwe˥˩'],
    ['wa˥', [[5, 5]], 'wa˥'],
    ['kwe˥˩', [[1]], 'kwe˩']
  ])(
    'replaces existing contiguous tone letters without duplication in %s',
    (ipa, surface, expected) => {
      const { p, l, w } = fixture()
      const r = resolveToneFlow(p, l, ipa as string, w)!
      r.surface = surface as (number | null)[][]
      expect(toneMarkedIPA(ipa as string, r)).toBe(expected)
    }
  )
  it('preserves stress, boundaries and attached marks while adding display-only tone letters', () => {
    const { p, l, w } = fixture(['H', 'L'])
    const r = resolveToneFlow(p, l, 'ˈkaˑ·taʰ', w)!
    expect(toneMarkedIPA('ˈkaˑ·taʰ', r)).toBe('ˈkaˑ˥·taʰ˩')
    expect(w.lemma).toBe('kamaka')
  })
  it('never guesses alignment by deleting unmatched original IPA', () => {
    const { p, l, w } = fixture()
    const r = resolveToneFlow(p, l, 'ka', w)!
    r.units = ['unmatched']
    expect(toneMarkedIPA('ˈkaː', r)).toBe('ˈkaː')
  })
  it('normalizes repeated same-height points for display but not stored arrays', () => {
    const { p, l, w } = fixture()
    const r = resolveToneFlow(p, l, 'ka', w)!
    r.surface = [[5, 5]]
    expect(toneTier(r.surface)).toBe('H')
    expect(toneGeometry(r, true).points.length).toBe(1)
    expect(r.surface).toEqual([[5, 5]])
  })
  it('recognizes standard IPA tone letters/diacritics when importing the old tone inventory', () => {
    const { l } = fixture()
    l.prosody.tones = [
      { id: 'old-high', name: 'High', letter: '˥', digits: '' },
      { id: 'old-mid', name: 'Mid', letter: '̄', digits: '' }
    ]
    expect(createToneSystem(l).phonemes.map((p) => p.levels)).toEqual([[5], [3]])
    expect(parseToneLevels('HL 53 ∅')).toEqual([5, 1, 5, 3, null])
  })
  it('compact geometry stays one line and full definition keeps label room', () => {
    const { p, l, w } = fixture(['F'])
    const r = resolveToneFlow(p, l, 'strkaː', w)!
    expect(toneGeometry(r, true).height).toBe(22)
    expect(toneGeometry(r).height).toBe(90)
    expect(toneGeometry(r).width).toBeGreaterThan(toneGeometry(r, true).width)
  })
  it('reports unresolved tones and patterns without dropping linked IDs', () => {
    const { p, l, w, s } = fixture(['missing'])
    w.wordTone = { patternId: 'gone' }
    const r = resolveToneFlow(p, l, 'ka', w)!
    expect(r.diagnostics.some((d) => d.code === 'pattern-missing')).toBe(true)
    w.wordTone.patternId = 'word'
    expect(resolveToneFlow(p, l, 'ka', w)!.diagnostics.some((d) => d.code === 'tone-missing')).toBe(
      true
    )
    expect(s.patterns[0].tones).toEqual(['missing'])
  })
  it('optional flow leaves legacy pitch active when disabled', () => {
    const { p, l, w, s } = fixture()
    s.enabled = false
    l.prosody.type = 'pitch'
    l.prosody.pitchPatterns = [{ id: 'legacy', name: 'Legacy', kind: 'head', unit: 'syllable' }]
    w.pitchAccent = { patternId: 'legacy' }
    expect(resolveWordTone(p, l, 'kama', w)!.source).toBe('pitch')
  })
})
