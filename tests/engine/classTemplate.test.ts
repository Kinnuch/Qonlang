import { describe, it, expect } from 'vitest'
import { createLanguage, createProject } from '$lib/core/factory'
import { analyzeWord, languageParseOptions } from '$lib/engine/phon'
import {
  compileClassSyllableTemplate,
  matchClassTemplateWord
} from '$lib/engine/phon/classTemplate'
import { parseRuleText, runRules } from '$lib/engine/sca'
import { annotate } from '$lib/engine/sca/syllables'
import {
  prepareGenerationAnalysis,
  checkGenerationWord,
  generateCandidates
} from '$lib/core/wordGeneration'
import { parseProject, serializeProject } from '$lib/core/serialize'

// 公开合成夹具；声母/韵母都是完整单位，不借用用户语言数据。
const initials = [
  'p',
  't',
  'k',
  'b',
  'd',
  'ɡ',
  'm',
  'n',
  'ŋ',
  'f',
  's',
  'ʃ',
  'v',
  'z',
  'ʒ',
  'h',
  'l',
  'r',
  'j',
  'w',
  'ts',
  'tʃ',
  'dz',
  'dʒ',
  'pʰ',
  'tʰ',
  'kʰ',
  'kw'
]
const finals = [
  'a',
  'i',
  'u',
  'e',
  'o',
  'ai',
  'au',
  'ei',
  'ou',
  'an',
  'in',
  'un',
  'aŋ',
  'iŋ',
  'uŋ',
  'ən'
]
const empty = { consonants: [] as string[], nuclei: [] as string[] }
function language(template = '(I)F') {
  const lang = createLanguage({ name: 'Class template test' })
  lang.syllable = { enabled: true, strategy: 'template', template }
  lang.classes = [
    { id: 'initials', name: 'I', members: initials, featureQuery: null },
    { id: 'finals', name: 'F', members: finals, featureQuery: null }
  ]
  lang.phonemes = [...new Set([...initials.join(''), ...finals.join('')])].map((symbol) => ({
    id: symbol,
    symbol,
    graphemes: {},
    features: {},
    notes: ''
  }))
  lang.phonotactics.notation = 'ipa'
  lang.phonotactics.onsets = initials
  lang.phonotactics.nuclei = finals
  lang.phonotactics.codas = []
  return lang
}

describe('named syllable classes', () => {
  describe.each(['(I)F', '{I}{F}'])('%s whole initial/rime combinations', (template) => {
    it.each(initials.map((initial, i) => [initial, initials[(i + 1) % initials.length]] as const))(
      'matches initial %s with every rime alone and before initial %s',
      (initial, nextInitial) => {
        const lang = language(template)
        for (const [f, rime] of finals.entries()) {
          const word = initial + rime
          const result = analyzeWord(lang, word)
          expect(result.templateMatched, word).toBe(true)
          expect(result.syllables, word).toEqual([{ onset: [initial], nucleus: [rime], coda: [] }])
          expect(result.segments, word).toEqual([initial, rime])
          const next = nextInitial + finals[(f + 1) % finals.length]
          const connected = analyzeWord(lang, word + next)
          expect(connected.templateMatched, word + next).toBe(true)
          expect(connected.syllables, word + next).toHaveLength(2)
          expect(connected.text.replaceAll('.', ''), word + next).toBe(word + next)
        }
      }
    )
  })
  it('makes parentheses optional and braces required, including long class names', () => {
    expect(analyzeWord(language(), 'an').syllables).toEqual([
      { onset: [], nucleus: ['an'], coda: [] }
    ])
    expect(analyzeWord(language('{I}{F}'), 'an').templateMatched).toBe(false)
    const spec = compileClassSyllableTemplate(
      '({Initial}){Final}',
      { Initial: ['tʰ'], Final: ['aiŋ'] },
      empty
    )
    expect(matchClassTemplateWord('tʰaiŋaiŋ', spec)?.syllables.map((s) => s.parts)).toEqual([
      { onset: ['tʰ'], nucleus: ['aiŋ'], coda: [] },
      { onset: [], nucleus: ['aiŋ'], coda: [] }
    ])
  })
  it('backtracks overlapping members instead of greedily destroying a valid template', () => {
    const lang = language('{I}{F}')
    lang.classes[0].members = ['b', 'br']
    lang.classes[1].members = ['ram']
    expect(analyzeWord(lang, 'bram').segments).toEqual(['b', 'ram'])
    expect(analyzeWord(lang, 'brambram').text).toBe('bram.bram')
  })
  it('matches canonical combining marks and g without rewriting the input', () => {
    const spec = compileClassSyllableTemplate('IF', { I: ['ɡʲ'], F: ['éŋ'] }, empty)
    const input = 'gʲe\u0301ŋ'
    expect(matchClassTemplateWord(input, spec)?.units.map((u) => u.text)).toEqual([
      'gʲ',
      'e\u0301ŋ'
    ])
    expect(matchClassTemplateWord('GʲÉŋ', spec, true)?.syllables).toHaveLength(1)
    expect(matchClassTemplateWord('GʲÉŋ', spec)).toBeNull()
  })
  it.each(['{toString}', '{constructor}', '{__proto__}', '{missing}'])(
    'diagnoses unknown %s without inherited properties',
    (template) => {
      const result = compileClassSyllableTemplate(template, {}, empty)
      expect(result?.issues).toContainEqual({ code: 'unknownClass', name: template.slice(1, -1) })
      expect(matchClassTemplateWord('a', result)).toBeNull()
    }
  )
  it('diagnoses empty/optional-only/malformed templates and preserves unmatched input', () => {
    expect(compileClassSyllableTemplate('IF', { I: ['k'], F: [] }, empty)?.issues).toContainEqual({
      code: 'emptyClass',
      name: 'F'
    })
    expect(
      compileClassSyllableTemplate('(I)(F)', { I: ['k'], F: ['a'] }, empty)?.issues
    ).toContainEqual({ code: 'missingRequired' })
    expect(
      compileClassSyllableTemplate('(IF', { I: ['k'], F: ['a'] }, empty)?.issues
    ).toContainEqual({ code: 'syntax' })
    const result = analyzeWord(language(), 'psx')
    expect(result.templateMatched).toBe(false)
    expect(result.text.replaceAll('.', '')).toBe('psx')
  })
  it('leaves plain C/V/N templates and existing balanced cluster splitting alone', () => {
    expect(compileClassSyllableTemplate('(C)(C)V(C)(C)', {}, empty)).toBeUndefined()
    const lang = language()
    lang.syllable.template = '(C)(C)V(C)(C)'
    lang.phonotactics.nuclei = ['a', 'e', 'i', 'o', 'u']
    lang.classes = []
    expect(analyzeWord(lang, 'qeostist').text).toBe('qe.os.tist')
  })
  it('preserves separators, stress marks and long connected words', () => {
    const lang = language()
    expect(analyzeWord(lang, 'tʰaŋ·ˈkwan').text).toBe('tʰaŋ·ˈkwan')
    const result = analyzeWord(lang, 'kwan'.repeat(1200))
    expect(result.syllables).toHaveLength(1200)
    expect(result.text.replaceAll('.', '')).toBe('kwan'.repeat(1200))
  })
  it('applies the same whole class units to SCA sigma and stress, including replacement-packed members', () => {
    const lang = language()
    const program = parseRuleText('', languageParseOptions(lang))
    expect(annotate('tʰaŋkwan', program).words[0].chunks[0].syllables).toHaveLength(2)
    expect(runRules(parseRuleText('ˈ = -2', languageParseOptions(lang)), 'tʰaŋkwan').output).toBe(
      'ˈtʰaŋkwan'
    )
    lang.digraphs = [{ from: 'tʰ', to: 'ŧ' }]
    const packed = parseRuleText('', languageParseOptions(lang))
    expect(annotate('ŧaŋkwan', packed).words[0].chunks[0].syllables).toHaveLength(2)
  })
  it('uses the same classes for final generation validation and returns valid candidates', () => {
    const lang = language('{I}{F}'),
      prepared = prepareGenerationAnalysis(lang)
    expect(prepared.analyze('tʰaŋkwan').syllables).toHaveLength(2)
    expect(checkGenerationWord(lang, 'tʰaŋ').violations).toEqual([])
    const project = createProject({ name: 'Named classes', template: 'blank', uiLocale: 'en' })
    project.languages = [lang]
    const result = generateCandidates(project, lang, {
      count: 12,
      minSyllables: 1,
      maxSyllables: 1,
      learn: false,
      seed: 42
    })
    expect(result).toHaveLength(12)
    for (const word of result) expect(analyzeWord(lang, word.ipa).templateMatched).toBe(true)
    expect(checkGenerationWord(lang, 'an').violations.map((v) => v.kind)).toContain('template')
    const restored = parseProject(serializeProject(project))
    expect(analyzeWord(restored.languages[0], 'tʰaŋkwan').text).toBe('tʰaŋ.kwan')
  })
  it('samples whole named members in the existing generator with empty lists, while explicit lists stay hard constraints', () => {
    const lang = language('{I}{F}'),
      project = createProject({ name: 'Empty lists', template: 'blank', uiLocale: 'en' })
    project.languages = [lang]
    lang.phonotactics.onsets = []
    lang.phonotactics.nuclei = []
    for (const notation of ['ipa', 'spelling'] as const) {
      lang.phonotactics.notation = notation
      const words = generateCandidates(project, lang, {
        count: 20,
        minSyllables: 1,
        maxSyllables: 2,
        learn: false,
        seed: 73
      })
      expect(words.length, notation).toBeGreaterThan(0)
      for (const word of words)
        expect(analyzeWord(lang, word.spelt ?? word.ipa).templateMatched).toBe(true)
    }
    lang.phonotactics.notation = 'ipa'
    lang.classes[0].members = ['p', 't']
    lang.classes[1].members = ['a', 'i']
    lang.phonotactics.onsets = ['p']
    lang.phonotactics.nuclei = ['a']
    const words = generateCandidates(project, lang, {
      count: 1,
      minSyllables: 1,
      maxSyllables: 1,
      learn: false,
      seed: 42
    })
    expect(words.map((w) => w.ipa)).toEqual(['pa'])
  })
})

describe('orthography of named template classes in spelling mode', () => {
  it('converts IPA initials and whole rimes for checks and generation without changing the classes', () => {
    const lang = language()
    lang.classes[0].members = ['ʃ']
    lang.classes[1].members = ['əŋ']
    const primary = lang.orthographies[0]
    primary.rulesFromIpa = 'ʃ > sh\nə > e\nŋ > ng'
    primary.rulesToIpa = 'sh > ʃ\nng > ŋ\ne > ə'
    lang.phonotactics.notation = 'spelling'
    lang.phonotactics.spelling = {
      onsets: ['sh'],
      nuclei: ['eng'],
      codas: [],
      illegal: [],
      weights: {},
      minSyllables: 1,
      maxSyllables: 2
    }
    const before = JSON.stringify(lang.classes)
    expect(checkGenerationWord(lang, 'sheng').violations).toEqual([])
    expect(checkGenerationWord(lang, 'engsheng').violations).toEqual([])
    expect(checkGenerationWord(lang, 'shengk').violations.length).toBeGreaterThan(0)
    const project = createProject({ name: 'Template QA', template: 'blank', uiLocale: 'en' })
    project.languages = [lang]
    expect(
      generateCandidates(project, lang, {
        count: 16,
        minSyllables: 1,
        maxSyllables: 1,
        learn: false,
        seed: 4
      }).map((w) => w.spelt)
    ).toContain('sheng')
    expect(JSON.stringify(lang.classes)).toBe(before)
    primary.rulesFromIpa = ''
    expect(checkGenerationWord(lang, 'sheng').violations).toEqual([])
    lang.phonotactics.notation = 'ipa'
    expect(
      prepareGenerationAnalysis(lang).limits.classTemplate?.slots.map((slot) => slot.members)
    ).toEqual([['ʃ'], ['əŋ']])
  })
})
