import { describe, expect, it } from 'vitest'
import { createLexeme, createProject } from '$lib/core/factory'
import type { Paradigm, SlotGenerator } from '$lib/core/model'
import {
  deriveForms,
  deriveLexemeForms,
  lexemeSlots,
  makeContext,
  paradigmSlots
} from '$lib/engine/morph'
import {
  parseProject,
  projectFromFolder,
  projectToFolder,
  serializeProject
} from '$lib/core/serialize'
function fixture() {
  const project = createProject({
      name: 'Dimension migration',
      template: 'blank',
      appVersion: '1.1.3',
      uiLocale: 'en'
    }),
    language = project.languages[0]
  project.settings.glossLanguages = ['en']
  project.categories.push(
    {
      id: 'case',
      name: { en: 'Case' },
      values: [
        { id: 'a', name: { en: 'Alpha' }, abbr: 'A' },
        { id: 'b', name: { en: 'Beta' }, abbr: 'B' }
      ]
    },
    {
      id: 'number',
      name: { en: 'Number' },
      values: [
        { id: 'one', name: { en: 'One' }, abbr: 'SG' },
        { id: 'many', name: { en: 'Many' }, abbr: 'PL' }
      ]
    }
  )
  const suffix = (text: string): SlotGenerator => ({
    kind: 'pipeline',
    stem: '',
    steps: [{ id: text, kind: 'suffix', text }]
  })
  const paradigm: Paradigm = {
    id: 'main',
    name: { en: 'Main' },
    variants: [],
    dimensionIds: ['case'],
    disabledSlots: [],
    generators: { a: suffix('x'), b: suffix('y') },
    inheritsFrom: null
  }
  project.paradigms.push(paradigm)
  const word = createLexeme(language.id, 'stem')
  word.paradigmId = paradigm.id
  project.lexemes.push(word)
  return { project, language, paradigm, word, suffix }
}
describe('obsolete derived form cleanup after dimension extension', () => {
  it.each([true, false])(
    '1→2 dimensions drops obsolete automatic keys and does not regenerate them (new metadata: %s)',
    (metadata) => {
      const { project, language, paradigm, word } = fixture(),
        ctx = makeContext(project, language)
      const oldSlots = paradigmSlots(paradigm, project.categories, ['en'])
      deriveForms(ctx, word, paradigm)
      if (!metadata) for (const form of Object.values(word.forms)) delete form.generatedBy
      const firstGenerator = paradigm.generators.a
      paradigm.dimensionIds.push('number')
      deriveForms(ctx, word, paradigm)
      expect(Object.keys(word.forms).sort()).toEqual([
        'Alpha.Many',
        'Alpha.One',
        'Beta.Many',
        'Beta.One'
      ])
      expect(word.forms['Alpha.One'].surface).toBe('stemx')
      expect(word.forms['Alpha.One'].generatedBy).toEqual({ paradigmId: 'main', slotKey: 'a|one' })
      expect(paradigm.generators.a).toBe(firstGenerator)
      expect(deriveForms(ctx, word, paradigm)).toBe(0)
      expect(deriveForms(ctx, word, paradigm, oldSlots)).toBe(0)
      expect(word.forms.Alpha).toBeUndefined()
    }
  )
  it('retains manual, overridden, unproven loose forms and valid manual current cells', () => {
    const { project, language, paradigm, word } = fixture(),
      ctx = makeContext(project, language)
    deriveForms(ctx, word, paradigm)
    word.forms.Alpha = { surface: 'manual old', derived: false, override: false, trace: [] }
    word.forms.Beta.override = true
    word.forms.Unproven = {
      surface: 'old unknown generated',
      derived: true,
      override: false,
      trace: []
    }
    paradigm.dimensionIds.push('number')
    word.forms['Alpha.One'] = {
      surface: 'manual current',
      derived: false,
      override: false,
      trace: []
    }
    deriveForms(ctx, word, paradigm)
    expect(word.forms.Alpha.surface).toBe('manual old')
    expect(word.forms.Beta.surface).toBe('stemy')
    expect(word.forms.Unproven.surface).toBe('old unknown generated')
    expect(word.forms['Alpha.One'].surface).toBe('manual current')
  })
  it('keeps inherited one-dimensional generators available for new complete slots', () => {
    const { project, language, paradigm: parent, word } = fixture()
    const child: Paradigm = {
      ...parent,
      id: 'child',
      name: { en: 'Child' },
      generators: {},
      dimensionIds: ['case'],
      inheritsFrom: parent.id
    }
    project.paradigms.push(child)
    word.paradigmId = child.id
    deriveForms(makeContext(project, language), word, child)
    for (const form of Object.values(word.forms)) delete form.generatedBy
    child.dimensionIds.push('number')
    deriveForms(makeContext(project, language), word, child)
    expect(word.forms.Alpha).toBeUndefined()
    expect(word.forms['Alpha.Many'].surface).toBe('stemx')
    expect(parent.generators.a.kind).toBe('pipeline')
  })
  it('preserves explicitly locked subset slots and advanced-mode subset slots', () => {
    for (const mode of ['locked', 'advanced']) {
      const { project, language, paradigm, word } = fixture()
      deriveForms(makeContext(project, language), word, paradigm)
      paradigm.dimensionIds.push('number')
      if (mode === 'locked') paradigm.lockedSlots = ['a']
      else project.settings.complexSlots = true
      deriveForms(makeContext(project, language), word, paradigm)
      expect(word.forms.Alpha.surface).toBe('stemx')
      expect(lexemeSlots(project, word).some((slot) => slot.key === 'Alpha')).toBe(true)
    }
  })
  it('retains and realigns other valid paradigms and both variants by their stable origin', () => {
    const { project, language, paradigm, word, suffix } = fixture()
    paradigm.variants = [{ id: 'alternate', name: 'Alt' }]
    paradigm.generators['a#alternate'] = suffix('v')
    const other: Paradigm = {
      ...paradigm,
      id: 'other',
      name: { en: 'Other' },
      variants: [],
      dimensionIds: ['case'],
      generators: { a: suffix('z'), b: suffix('w') }
    }
    project.paradigms.push(other)
    word.extraParadigms = [
      { paradigmId: paradigm.id, variantId: 'alternate' },
      { paradigmId: other.id }
    ]
    deriveLexemeForms(makeContext(project, language), word)
    const reference = createLexeme(language.id, 'reference')
    reference.etymology.sources = [
      { kind: 'lexeme', id: word.id, formKey: 'Other·Alpha', form: 'stemz' }
    ]
    reference.alternativeEtymologies = [structuredClone(reference.etymology)]
    project.lexemes.push(reference)
    paradigm.dimensionIds.push('number')
    deriveLexemeForms(makeContext(project, language), word)
    expect(word.forms['Alpha.One'].surface).toBe('stemx')
    expect(word.forms['Main·Alt·Alpha.One'].surface).toBe('stemv')
    expect(word.forms.Alpha.surface).toBe('stemz')
    expect(word.forms.Beta.surface).toBe('stemw')
    expect(word.forms['Other·Alpha']).toBeUndefined()
    expect(reference.alternativeEtymologies[0].sources[0]).toMatchObject({
      formKey: 'Alpha',
      form: 'stemz'
    })
    expect(reference.etymology.sources[0]).toEqual({
      kind: 'lexeme',
      id: word.id,
      formKey: 'Alpha',
      form: 'stemz'
    })
    expect(
      Object.values(word.forms).filter(
        (form) => form.generatedBy?.slotKey === 'a' && form.generatedBy.paradigmId === paradigm.id
      )
    ).toHaveLength(0)
  })
  it('survives JSON/folder save and reopening without old keys returning', () => {
    const { project, language, paradigm, word } = fixture()
    deriveLexemeForms(makeContext(project, language), word)
    for (const form of Object.values(word.forms)) delete form.generatedBy
    paradigm.dimensionIds.push('number')
    deriveLexemeForms(makeContext(project, language), word)
    for (const restored of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      const current = restored.lexemes[0]
      expect(deriveLexemeForms(makeContext(restored, restored.languages[0]), current)).toBe(0)
      expect(current.forms.Alpha).toBeUndefined()
      expect(Object.keys(current.forms)).toHaveLength(4)
    }
  })
  it('removes a provably owned automatic slot after its value is deleted, but never mutates read-only projects', () => {
    const { project, language, word } = fixture()
    deriveLexemeForms(makeContext(project, language), word)
    project.categories[0].values = project.categories[0].values.filter((value) => value.id !== 'a')
    deriveLexemeForms(makeContext(project, language), word)
    expect(word.forms.Alpha).toBeUndefined()
    project.meta.readOnly = true
    const before = JSON.stringify(project)
    expect(deriveLexemeForms(makeContext(project, language), word)).toBe(0)
    expect(JSON.stringify(project)).toBe(before)
  })
})
