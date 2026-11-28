import { describe, expect, it } from 'vitest'
import { createLexeme, createMorpheme, createProject, createSense } from '$lib/core/factory'
import { reorderEtymologySources, reorderLexemeSenses } from '$lib/core/recordOrder'
import {
  parseProject,
  serializeProject,
  projectFromFolder,
  projectToFolder
} from '$lib/core/serialize'
function fixture() {
  const p = createProject({
      name: 'Order QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.3'
    }),
    word = createLexeme(p.languages[0].id, 'owner'),
    m = createMorpheme(word.languageId)
  word.senses.push(createSense(), createSense())
  word.senses.forEach((sense, i) => {
    sense.definition.en = 'sense ' + i
    sense.examples = ['sentence-' + i]
    sense.registers = ['style-' + i]
  })
  word.etymology.sources = [
    { kind: 'lexeme', id: 'first', formKey: 'slot', form: 'stored' },
    { kind: 'morpheme', id: m.id },
    { kind: 'external', language: 'Other', form: 'hand-written', meaning: 'meaning' }
  ]
  p.lexemes.push(word)
  p.morphemes.push(m)
  return { p, word, m }
}
describe('stable record ordering', () => {
  it('moves the existing sense objects and leaves IDs, examples, fields and other references untouched', () => {
    const { p, word } = fixture(),
      before = [...word.senses],
      sources = JSON.stringify(word.etymology)
    expect(reorderLexemeSenses(p, word.id, 2, 0)).toBe(true)
    expect(word.senses).toEqual([before[2], before[0], before[1]])
    expect(word.senses[0]).toBe(before[2])
    expect(JSON.stringify(word.etymology)).toBe(sources)
  })
  it('reorders lexical, morpheme and external sources without recreating or retargeting them', () => {
    const { p, word } = fixture(),
      before = [...word.etymology.sources]
    expect(reorderEtymologySources(p, word.id, word.etymology, 2, 0)).toBe(true)
    expect(word.etymology.sources).toEqual([before[2], before[0], before[1]])
    expect(word.etymology.sources[1]).toBe(before[0])
  })
  it('works for a morpheme owner and refuses an unrelated stale etymology object', () => {
    const { p, word, m } = fixture()
    m.etymology.sources = [...word.etymology.sources]
    expect(reorderEtymologySources(p, m.id, m.etymology, 1, 0)).toBe(true)
    expect(reorderEtymologySources(p, m.id, word.etymology, 0, 1)).toBe(false)
  })
  it('refuses read-only projects, invalid indices, and missing owners', () => {
    const { p, word } = fixture(),
      before = JSON.stringify(p)
    expect(reorderLexemeSenses(p, 'missing', 0, 1)).toBe(false)
    expect(reorderLexemeSenses(p, word.id, -1, 1)).toBe(false)
    expect(reorderEtymologySources(p, word.id, word.etymology, 0, 20)).toBe(false)
    expect(JSON.stringify(p)).toBe(before)
    p.meta.readOnly = true
    expect(reorderLexemeSenses(p, word.id, 0, 1)).toBe(false)
    expect(reorderEtymologySources(p, word.id, word.etymology, 0, 1)).toBe(false)
  })
  it('roundtrips reordered arrays and inflected reference fields through both project formats', () => {
    const { p, word } = fixture()
    reorderLexemeSenses(p, word.id, 2, 0)
    reorderEtymologySources(p, word.id, word.etymology, 2, 0)
    for (const restored of [
      parseProject(serializeProject(p)),
      projectFromFolder(projectToFolder(p))
    ]) {
      const current = restored.lexemes.find((item) => item.id === word.id)!
      expect(current.senses).toEqual(word.senses)
      expect(current.etymology.sources).toEqual(word.etymology.sources)
    }
  })
})
