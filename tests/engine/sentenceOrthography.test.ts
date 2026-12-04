import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createProject, createLexeme, createSentence, createOrthography } from '$lib/core/factory'
import { parseProject, serializeProject } from '$lib/core/serialize'
import {
  sentencesToJson,
  importSentencesJson,
  importSentenceRecords
} from '$lib/importers/corpusIO'
import { WordResolver } from '$lib/engine/gloss/resolve'
import { findDuplicateSentences } from '$lib/core/sentenceDedup'
import { analyzeSentence, prepareSentenceAnalysis } from '$lib/engine/gloss'

function fixture(words = ['Fhipoka']) {
  const project = createProject({
    name: 'Orthography',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.2.0-local'
  })
  const lang = project.languages[0],
    primary = createOrthography('A', true),
    other = createOrthography('B')
  primary.rulesFromIpa = 'f > fh'
  primary.rulesToIpa = 'fh > f'
  other.rulesFromIpa = 'f > fj'
  other.rulesToIpa = 'fj > f'
  lang.orthographies = [primary, other]
  const entries = words.map((w) => createLexeme(lang.id, w))
  project.lexemes = entries
  const sentence = createSentence(lang.id)
  sentence.text = 'Fjipoka, Fjipoka!'
  project.sentences = [sentence]
  return { project, lang, other, primary, entries, sentence }
}
describe('source orthography in corpus analysis', () => {
  it('preserves source casing and punctuation while resolving all primary homographs', () => {
    const { project, sentence, other, entries } = fixture(['Fhipoka', 'Fhipoka'])
    sentence.sourceOrthographyId = other.id
    const prep = prepareSentenceAnalysis(project, sentence)
    expect(prep.lookupWords).toEqual(['Fhipoka', 'Fhipoka'])
    prep.finish()
    expect(sentence.text).toBe('Fjipoka, Fjipoka!')
    expect(sentence.tokens.map((t) => t.surface)).toEqual(['Fjipoka', 'Fjipoka'])
    for (const token of sentence.tokens)
      expect(token.analyses.map((a) => a.lexemeId)).toEqual(
        expect.arrayContaining(entries.map((e) => e.id))
      )
    sentence.tokens[0].confirmed = true
    sentence.tokens[1].chosen = sentence.tokens[1].analyses.findIndex(
      (a) => a.lexemeId === entries[1].id
    )
    sentence.tokens[1].confirmed = true
    const before = structuredClone(sentence.tokens)
    analyzeSentence(project, sentence)
    expect(sentence.tokens).toEqual(before)
    expect(parseProject(serializeProject(project)).sentences[0].sourceOrthographyId).toBe(other.id)
  })
  it('matches multiword and discontinuous primary entries without rewriting token surfaces', () => {
    const { project, sentence, other, entries } = fixture(['Fhipoka la', 'ko…fhipoka'])
    sentence.sourceOrthographyId = other.id
    sentence.text = 'Fjipoka la ko da fjipoka'
    analyzeSentence(project, sentence)
    expect(sentence.tokens[0].surface).toBe('Fjipoka la')
    expect(sentence.tokens[0].analyses[0].lexemeId).toBe(entries[0].id)
    expect(sentence.tokens.at(-1)?.analyses[0]).toMatchObject({
      lexemeId: entries[1].id,
      part: { i: 1, n: 2 }
    })
  })
  it('uses the base unchanged for missing, primary and stale IDs', () => {
    const { project, sentence, primary, other, lang } = fixture()
    for (const id of [undefined, primary.id, 'missing']) {
      sentence.sourceOrthographyId = id
      expect(prepareSentenceAnalysis(project, sentence).lookupWords[0]).toBe('Fjipoka')
    }
    lang.orthographies = [other]
    sentence.sourceOrthographyId = other.id
    expect(prepareSentenceAnalysis(project, sentence).lookupWords[0]).toBe('Fjipoka')
  })
  it('resolves the shipped Aelith alternate sentence to the primary inflection', () => {
    const p = parseProject(readFileSync('examples/Aelith.laim.json', 'utf8'))
    const s = p.sentences.find((item) => item.id === 'example-alternate-spelling')!
    const prepared = prepareSentenceAnalysis(p, s)
    expect(prepared.lookupWords.at(-1)).toBe('gölde')
    const token = prepared.finish().tokens.at(-1)!
    expect(token.surface).toBe('goelde')
    expect(
      token.analyses.some((a) => p.lexemes.find((w) => w.id === a.lexemeId)?.lemma === 'göl')
    ).toBe(true)
  })
  it('round trips a non-primary sentence, keeps same-spelling source orthographies distinct', () => {
    const { project, sentence, other, lang } = fixture()
    sentence.sourceOrthographyId = other.id
    const data = sentencesToJson([sentence])
    project.sentences = []
    expect(importSentencesJson(project, lang.id, data)?.created).toBe(1)
    expect(project.sentences[0].sourceOrthographyId).toBe(other.id)
    expect(
      importSentenceRecords(project, lang.id, [{ text: sentence.text, sourceOrthography: 'A' }])
        .created
    ).toBe(1)
    expect(
      importSentenceRecords(project, lang.id, [{ text: sentence.text, sourceOrthography: 'B' }])
        .skipped
    ).toBe(1)
    expect(findDuplicateSentences(project)).toHaveLength(0)
  })
  it('keeps stored lexical stress first and ignores only newly assigned stress during lookup', () => {
    const { project, lang, sentence, other } = fixture(['Fhipoka'])
    other.rulesToIpa += '\nV=aoie\nˈ = 1'
    sentence.sourceOrthographyId = other.id
    expect(prepareSentenceAnalysis(project, sentence).lookupWords[0].toLowerCase()).toBe('fhipoka')
    const accent = createLexeme(lang.id, 'ˈfhipoka')
    project.lexemes.push(accent)
    expect(prepareSentenceAnalysis(project, sentence).lookupWords[0].toLowerCase()).toBe('ˈfhipoka')
    expect(analyzeSentence(project, sentence).tokens[0].analyses[0].lexemeId).toBe(accent.id)
    project.lexemes.pop()
    sentence.text = 'ˈFjipoka'
    expect(prepareSentenceAnalysis(project, sentence).lookupWords[0]).toContain('ˈ')
  })
  it('uses the base spelling for hover and refresh when another lemma matches the literal sentence text', () => {
    const { project, lang, other, sentence, entries } = fixture(['Fhipoka', 'Fjipoka'])
    sentence.sourceOrthographyId = other.id
    analyzeSentence(project, sentence)
    const tk = sentence.tokens[0]
    expect(tk.lookupSurface).toBe('Fhipoka')
    const resolver = new WordResolver(project, lang.id)
    expect(resolver.resolveWord(tk)).toEqual({ lexemeId: entries[0].id })
    expect(resolver.candidatesOf(tk, sentence)).toEqual([{ lexemeId: entries[0].id }])
    delete sentence.sourceOrthographyId
    analyzeSentence(project, sentence, { force: true })
    expect(sentence.tokens[0].lookupSurface).toBeUndefined()
    expect(resolver.resolveWord(sentence.tokens[0])).toEqual({ lexemeId: entries[1].id })
  })
})
