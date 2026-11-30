import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { parseProject } from '$lib/core/serialize'
import { analyzeWord } from '$lib/engine/phon'
import { createLanguage } from '$lib/core/factory'
import { spellToIpa } from '$lib/core/pronounce'
import { prepareGenerationAnalysis } from '$lib/core/wordGeneration'
import { localizeExampleDocs, type ExampleDocsEn } from '$lib/core/exampleDocs'
import {
  addClassSyllableHints,
  CLASS_TEMPLATE_HEADING_ZH,
  CLASS_TEMPLATE_HEADING_EN
} from '../../scripts/exampleClassSyllables'

describe('public class-template walkthrough', () => {
  it.each([
    ['Aelith', 'aelith'],
    ['Tsahun', 'tsahun']
  ])(
    '%s keeps every default model and ID while explaining a reproducible temporary exercise',
    (name, key) => {
      const project = parseProject(
        readFileSync(join(__dirname, '../../examples', name + '.laim.json'), 'utf8')
      )
      const language = structuredClone(project.languages[0]),
        before = JSON.stringify(project),
        about = project.docs.find((doc) => doc.title === '关于这个示例')!
      addClassSyllableHints(project)
      expect(JSON.stringify(project)).toBe(before)
      expect(about.markdown).toContain(CLASS_TEMPLATE_HEADING_ZH)
      expect(about.markdown).toContain('原有「配列与造词」')
      const en = JSON.parse(
        readFileSync(join(__dirname, '../../examples/docs-en.json'), 'utf8')
      ) as ExampleDocsEn
      const id = about.id
      localizeExampleDocs(project, key, en, 'en')
      expect(project.docs.find((doc) => doc.id === id)?.markdown).toContain(
        CLASS_TEMPLATE_HEADING_EN
      )
      language.syllable = { enabled: true, strategy: 'template', template: '{I}{F}' }
      language.classes.push(
        { id: 'temp-initial', name: 'I', members: ['k', 'tʰ'], featureQuery: null },
        { id: 'temp-final', name: 'F', members: ['ai', 'aŋ'], featureQuery: null }
      )
      language.prosody.type = 'none'
      expect(analyzeWord(language, 'kaitʰaŋ').text).toBe('kai.tʰaŋ')
      expect(analyzeWord(language, 'ai').templateMatched).toBe(false)
      language.syllable.template = '(I)F'
      expect(analyzeWord(language, 'aikai').text).toBe('ai.kai')
      expect(analyzeWord(language, 'ai').templateMatched).toBe(true)
    }
  )
  it('keeps the published ai placeholder exercise distinct from an actual IPA replacement', () => {
    const language = createLanguage({ name: 'Public alias walkthrough' }),
      ortho = language.orthographies[0]
    language.digraphs = []
    language.phonemes = []
    ortho.rulesToIpa = 'ai|â'
    expect(spellToIpa(language, ortho, 'ai')).toBe('ai')
    expect(prepareGenerationAnalysis(language).display('ai')).toBe('â')
    ortho.rulesToIpa = 'ai > â'
    expect(spellToIpa(language, ortho, 'ai')).toBe('â')
  })
})
