import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { stressWord, transcribe } from '$lib/core/pronounce'
import { resolveWordTone, toneTier } from '$lib/core/toneFlow'
import { analyzeWord, languageParseOptions } from '$lib/engine/phon'
import { annotate, BOUNDARY, parseRuleText } from '$lib/engine/sca'
import { localizeExampleDocs, type ExampleDocsEn } from '$lib/core/exampleDocs'
import { addSyllablePitchExamples } from '../../scripts/exampleSyllablePitch'

const dir = join(__dirname, '..', '..', 'examples')
const load = (name: string) => parseProject(readFileSync(join(dir, name + '.laim.json'), 'utf8'))

describe('public syllable and pitch examples', () => {
  it('uses the existing Merun stress-test input to contrast the saved exception with the template default', () => {
    const project = load('Aelith'),
      merun = project.languages.find((language) => language.name === 'Merun')!
    expect(merun.id).toBe('3f5b8917-e62c-409d-8fc6-079d4e56c63c')
    expect(merun.syllable).toMatchObject({
      enabled: true,
      strategy: 'template',
      template: '(C)(C)V(C)(C)',
      clusterSplits: [{ id: 'example-merun-str-coda', cluster: 'str', after: 2 }]
    })
    expect(analyzeWord(merun, 'hasta').text).toBe('has.ta')
    expect(analyzeWord(merun, 'astra').text).toBe('ast.ra')
    const defaultLanguage = { ...merun, syllable: { ...merun.syllable, clusterSplits: [] } }
    expect(analyzeWord(defaultLanguage, 'hasta').text).toBe('has.ta')
    expect(analyzeWord(defaultLanguage, 'astra').text).toBe('as.tra')
    for (const language of [merun, defaultLanguage]) {
      const program = parseRuleText('', languageParseOptions(language, project))
      for (const word of ['hasta', 'astra']) {
        const annotated = annotate(word, program).text.replaceAll(BOUNDARY, '.')
        expect(annotated.replace(/[ˈˌ]/g, '')).toBe(analyzeWord(language, word).text)
      }
    }
    expect(stressWord(merun, 'hasta')).toBe('ˈhasta')
    expect(stressWord(merun, 'hasu')).toBe('haˈsu')
  })

  it('reads the existing five Tsahun tones for pitch overbars without changing entries', () => {
    const project = load('Tsahun'),
      language = project.languages[0],
      before = JSON.stringify(project.lexemes)
    expect(language.prosody.pitchDisplay).toBe('bars')
    expect(language.prosody.type).toBe('tone')
    expect(language.prosody.toneSystem).toMatchObject({
      enabled: true,
      unit: 'syllable',
      readWrittenTones: true,
      patterns: [],
      rules: []
    })
    expect(language.prosody.toneSystem!.phonemes.map((tone) => tone.id)).toEqual(
      language.prosody.tones.map((tone) => tone.id)
    )
    for (const [lemma, tier] of [
      ['wa55', 'H'],
      ['kwe51', 'HL']
    ]) {
      const word = project.lexemes.find((entry) => entry.lemma === lemma)!,
        ipa = transcribe(language, language.orthographies[0], word.lemma),
        tone = resolveWordTone(project, language, ipa, word)!
      expect(tone.diagnostics).toEqual([])
      expect(toneTier(tone.surface)).toBe(tier)
      expect(tone.units).toHaveLength(1)
    }
    expect(JSON.stringify(project.lexemes)).toBe(before)
    expect(parseProject(serializeProject(project)).languages[0].prosody.pitchDisplay).toBe('bars')
  })

  it('keeps Chinese and English walkthroughs on existing records and explains the transcription distinction', () => {
    const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
    for (const [name, key] of [
      ['Aelith', 'aelith'],
      ['Tsahun', 'tsahun']
    ] as const) {
      const project = load(name),
        original = { ...project.docs.find((doc) => doc.title === '关于这个示例')! }
      localizeExampleDocs(project, key, en, 'en')
      const about = project.docs.find((doc) => doc.id === original.id)!
      expect(about.id).toBe(original.id)
      expect(about.markdown).toContain(
        name === 'Aelith' ? 'Template clusters' : 'Lexicon display: pitch bars'
      )
      if (name === 'Aelith') {
        for (const text of ['`hasta`', 'qe.os.tist', 'qês.tist', 'eo → ê']) {
          expect(original.markdown).toContain(text)
          expect(about.markdown).toContain(text)
        }
      } else {
        for (const text of ['[[wa55]]', '[[kwe51]]']) {
          expect(original.markdown).toContain(text)
          expect(about.markdown).toContain(text)
        }
      }
    }
  })

  it.each(['Aelith', 'Tsahun'])(
    'does not duplicate the %s walkthrough on a repeated generator enrichment',
    (name) => {
      const project = load(name),
        before = JSON.stringify(project)
      addSyllablePitchExamples(project)
      expect(JSON.stringify(project)).toBe(before)
    }
  )
})
