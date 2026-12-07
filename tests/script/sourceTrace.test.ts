import { describe, expect, it } from 'vitest'
import { createProject, createScript, createSentence, createLexeme } from '$lib/core/factory'
import { traceSentenceScript, sentenceScriptText } from '$lib/script/lexiconScript'

function sample(pairs: [string, string][], source: string) {
  const project = createProject({
    name: 'Trace',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.1.5'
  })
  const lang = project.languages[0],
    script = createScript('Trace'),
    sentence = createSentence(lang.id)
  script.glyphs = pairs.map(([value, char], i) => ({
    id: String(i),
    name: '',
    char,
    value,
    category: 'letter',
    notes: ''
  }))
  lang.scripts.push(script)
  sentence.text = source
  const traced = () => {
    const { text, spans } = traceSentenceScript(project, lang, script, sentence)
    expect(text).toBe(sentenceScriptText(project, lang, script, sentence))
    return spans.map((s) => [
      text.slice(s.start, s.end),
      s.sourceRanges.map((r) => sentence.text.slice(r.start, r.end)).join(''),
      s.kind
    ])
  }
  return { script, lang, project, sentence, traced }
}

describe('actual script glyph origins', () => {
  it('tracks repeated multigraphs, one-to-many, decomposed source, supplementary output, and spaces', () => {
    const { traced } = sample(
      [
        ['sh', '𐀀'],
        ['a', 'XY'],
        ['q', 'z']
      ],
      'shasha q\u0303'
    )
    expect(traced()).toEqual([
      ['𐀀', 'sh', 'mapped'],
      ['X', 'a', 'mapped'],
      ['Y', 'a', 'mapped'],
      ['𐀀', 'sh', 'mapped'],
      ['X', 'a', 'mapped'],
      ['Y', 'a', 'mapped'],
      [' ', ' ', 'mapped'],
      ['z\u0303', 'q\u0303', 'mapped']
    ])
  })
  it('traces contextual rule outputs, then feeds those same positions through glyph mapping', () => {
    const { script, traced } = sample(
      [
        ['x', '𐀀'],
        ['a', 'α']
      ],
      'abab'
    )
    script.rules = 'b > x / a_'
    expect(traced()).toEqual([
      ['α', 'a', 'mapped'],
      ['𐀀', 'b', 'mapped'],
      ['α', 'a', 'mapped'],
      ['𐀀', 'b', 'mapped']
    ])
  })
  it('tracks each occurrence of temporary multigraph aliases independently', () => {
    const { script, traced } = sample(
      [
        ['x', '𐀀'],
        ['a', 'α']
      ],
      'shasha'
    )
    script.rules = 'sh|þ\nþ > x'
    expect(traced()).toEqual([
      ['𐀀', 'sh', 'mapped'],
      ['α', 'a', 'mapped'],
      ['𐀀', 'sh', 'mapped'],
      ['α', 'a', 'mapped']
    ])
  })
  it('uses real matches for transposition and epenthesis', () => {
    const { script, traced } = sample([], 'ab')
    script.rules = 'ab > \\\n> x / #_'
    expect(traced()).toEqual([
      ['x', '', 'inserted'],
      ['b', 'b', 'mapped'],
      ['a', 'a', 'mapped']
    ])
  })
  it('locates reordered numbered captures, including a copied sound from the environment', () => {
    const { script, traced } = sample([], 'taps')
    script.rules = 'C=ptsk\nC1C2 > C2C1\na > C1 / C1_'
    expect(traced()).toEqual([
      ['t', 't', 'mapped'],
      ['t', 't', 'mapped'],
      ['s', 's', 'mapped'],
      ['p', 'p', 'mapped']
    ])
  })
  it('tracks the selected branch for a reversed match and a doubled match', () => {
    const { script, traced } = sample([], 'abcd')
    script.rules = 'ab?cd > \\?2 / #_'
    expect(traced().map((row) => row.slice(0, 2))).toEqual(Array.from('bacdcd', (ch) => [ch, ch]))
  })
  it('retains explicitly mapped and rule-generated commas, drops unassigned source commas', () => {
    const { script, traced } = sample([['a', 'α']], 'a,x，a')
    script.rules = 'x > \\,'
    expect(traced()).toEqual([
      ['α', 'a', 'mapped'],
      [',', 'x', 'mapped'],
      ['α', 'a', 'mapped']
    ])
    script.rules += ' \n\\, > \\,'
    expect(
      traced()
        .filter((r) => r[0] === ',')
        .map((r) => r[1])
    ).toEqual([',', 'x'])
  })
  it('packed CV and VC share the written vowel with overlapping source intervals', () => {
    const { script, traced } = sample(
      [
        ['ka', '𐀀'],
        ['at', '𐀁']
      ],
      'Kat,'
    )
    script.packing = { enabled: true, letters: 'k a t', vowels: 'a' }
    expect(traced()).toEqual([
      ['𐀀', 'Ka', 'mapped'],
      ['𐀁', 'at', 'mapped']
    ])
  })
  it('packs configured punctuation in source context and keeps the medial-dot head, placeholders and unmapped parentheses', () => {
    const { script, traced } = sample(
      [
        ['ka', 'K'],
        ['a', 'A']
      ],
      "ka·ka ka'(ka)? [ka] 1-2."
    )
    script.packing = {
      enabled: true,
      letters: 'k a',
      vowels: 'a',
      marked: 'k',
      killer: '∅',
      symbolRules: [
        { pattern: '(?<=1)-(?=2)', output: '−' },
        { pattern: '-', output: '–' },
        { pattern: '·', output: '·' },
        { pattern: ' ', output: ' |' },
        { pattern: "'", output: '↑' },
        { pattern: '\\?', output: '?' },
        { pattern: '1', output: 'I' },
        { pattern: '2', output: 'II' },
        { pattern: '\\.', output: '' },
        { pattern: '[', output: 'invalid' }
      ]
    }
    const rows = traced()
    expect(rows.map((r) => r[0]).join('')).toBe('K·∅K |∅K↑(∅K)? |[ka] |I−II')
    expect(rows.filter((r) => r[0] === '|').map((r) => r[1])).toEqual([' ', ' ', ' '])
    expect(rows.find((r) => r[0] === '−')?.[1]).toBe('-')
    script.packing.symbolRules.unshift({ pattern: '[()]', output: '○' })
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toContain('↑○∅K○?')
  })

  it('only reuses a fixed glyph for a registered, unambiguous or confirmed inflection, with its original source', () => {
    const { project, lang, script, sentence, traced } = sample([['la', 'L']], 'la la')
    script.packing = {
      enabled: true,
      letters: 'l a',
      vowels: 'a',
      symbolRules: [{ pattern: ' ', output: ' |' }]
    }
    const name = createLexeme(lang.id, 'name')
    name.forms.oblique = { surface: 'la', derived: false, override: true, trace: [] }
    name.scriptForms[script.id] = '○'
    name.scriptFormInflections = [script.id]
    project.lexemes.push(name)
    expect(traced()).toEqual([
      ['○', 'la', 'word'],
      [' ', ' ', 'mapped'],
      ['|', ' ', 'mapped'],
      ['○', 'la', 'word']
    ])
    name.forms.oblique.scriptForms = { [script.id]: '●+' }
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toBe('●+ |●+')
    name.forms.other = { ...name.forms.oblique, scriptForms: { [script.id]: '●−' } }
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toBe('L |L')
    sentence.tokens = ['oblique', 'other'].map((slot) => ({
      surface: 'la',
      chosen: 0,
      confirmed: true,
      analyses: [{ lexemeId: name.id, slot, morphs: [] }]
    }))
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toBe('●+ |●−')
    sentence.tokens = []
    delete name.forms.other
    delete name.forms.oblique.scriptForms
    project.lexemes.push(createLexeme(lang.id, 'la'))
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toBe('L |L')
    sentence.tokens = [true, false].map((confirmed) => ({
      surface: 'la',
      chosen: 0,
      confirmed,
      analyses: [{ lexemeId: name.id, morphs: [], slot: null }]
    }))
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toBe('○ |L')
    sentence.tokens = []
    sentence.text = 'lá'
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).not.toContain('○')
    delete name.scriptFormInflections
    sentence.text = 'la'
    expect(
      traced()
        .map((r) => r[0])
        .join('')
    ).toBe('L')
  })
  it('applies only a confirmed linked morpheme and preserves intervening punctuation and source positions', () => {
    const { project, lang, script, sentence, traced } = sample([['a', 'A']], "m'a")
    script.packing = {
      enabled: true,
      letters: 'm a',
      vowels: 'a',
      symbolRules: [{ pattern: "'", output: '·' }]
    }
    const entry = createLexeme(lang.id, 'full')
    entry.scriptForms[script.id] = 'X'
    entry.scriptFormInflections = [script.id]
    project.lexemes.push(entry)
    const parts = [
      { form: 'm', gloss: '', morphemeId: null, lexemeId: entry.id },
      { form: 'a', gloss: '', morphemeId: null }
    ]
    sentence.tokens = [
      {
        surface: "m'a",
        confirmed: true,
        chosen: 0,
        analyses: [{ lexemeId: null, slot: null, morphs: parts }]
      }
    ]
    expect(traced()).toContainEqual(['X', 'm', 'word'])
    expect(traced()).toContainEqual(['·', "'", 'mapped'])
    sentence.tokens[0].confirmed = false
    expect(traced().some(([glyph]) => glyph === 'X')).toBe(false)
    sentence.tokens[0].confirmed = true
    parts[1].form = 'different'
    expect(traced().some(([glyph]) => glyph === 'X')).toBe(false)
  })
  it('prefers the literal prefix only in its selected form, letting punctuation and the rest use the writing rules', () => {
    const { project, lang, script, sentence, traced } = sample(
      [
        ['ta', 'T'],
        ['ka', 'K']
      ],
      'ta·ka'
    )
    script.packing = {
      enabled: true,
      letters: 't a k',
      vowels: 'a',
      symbolRules: [{ pattern: '·', output: '|' }]
    }
    const entry = createLexeme(lang.id, 'stem')
    entry.forms.case = {
      surface: 'ta·ka',
      derived: false,
      override: true,
      trace: [],
      scriptPrefixes: { [script.id]: { form: 'ta', output: 'X' } }
    }
    project.lexemes.push(entry)
    sentence.tokens = [
      {
        surface: 'ta·ka',
        confirmed: true,
        chosen: 0,
        analyses: [{ lexemeId: entry.id, slot: 'case', morphs: [] }]
      }
    ]
    expect(traced()).toEqual([
      ['X', 'ta', 'word'],
      ['|', '·', 'mapped'],
      ['K', 'ka', 'mapped']
    ])
    entry.forms.other = { surface: 'ta·ka', derived: false, override: true, trace: [] }
    sentence.tokens = []
    expect(traced().some(([glyph]) => glyph === 'X')).toBe(false)
    sentence.text = 'ta·ta'
    expect(traced().some(([glyph]) => glyph === 'X')).toBe(false)
  })

  it('maps merged parentheses around skipped text and retains placeholders, including their commas', () => {
    const { script, project, traced } = sample([['sh', '𐀀']], 's(x)h [,]')
    project.settings.scriptShowSpaces = false
    script.parens = 'omit'
    expect(traced()).toEqual([
      ['𐀀', 'sh', 'mapped'],
      ['[', '[', 'mapped'],
      [',', ',', 'mapped'],
      [']', ']', 'mapped']
    ])
  })
  it('keeps a manually written sentence unaligned and preserves its punctuation', () => {
    const { script, sentence, traced } = sample([['a', 'α']], 'aa')
    sentence.scriptForms[script.id] = '𐀀,'
    expect(traced()).toEqual([
      ['𐀀', '', 'manual'],
      [',', '', 'manual']
    ])
  })
  it('assigns separate lexicon codes to the actual morpheme spans', () => {
    const { script, lang, project, sentence, traced } = sample(
      [
        ['x', '𐀀'],
        ['y', '𐀁']
      ],
      'tala'
    )
    script.from = 'custom:codes'
    const morphs = ['ta', 'la'].map((form, i) => {
      const entry = createLexeme(lang.id, form)
      entry.custom = { codes: i ? 'y' : 'x' }
      project.lexemes.push(entry)
      return { form, gloss: '', morphemeId: null, lexemeId: entry.id }
    })
    sentence.tokens = [
      {
        surface: 'tala',
        chosen: 0,
        confirmed: true,
        analyses: [{ lexemeId: null, slot: null, morphs }]
      }
    ]
    expect(traced()).toEqual([
      ['𐀀', 'ta', 'word'],
      ['𐀁', 'la', 'word']
    ])
  })
})
