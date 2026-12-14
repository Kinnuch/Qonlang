import { describe, expect, it } from 'vitest'
import { createLexeme, createMorpheme, createProject, newId } from '$lib/core/factory'
import type { Allomorph, MorphStep, Paradigm, SlotGenerator } from '$lib/core/model'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { generateForm, makeContext, paradigmSlots, selectAllomorph } from '$lib/engine/morph'

const vowels = '[iyuɛɔa]'

function fixture(
  matchBy?: Allomorph['matchBy'],
  position: 'suffix' | 'prefix' | 'infix' = 'suffix'
) {
  const project = createProject({
    name: 'Allomorph notation',
    template: 'blank',
    uiLocale: 'zh',
    appVersion: '1.2.4-beta.3'
  })
  const language = project.languages[0]
  const ortho = language.orthographies[0]
  // /y/ 用 ü 写，拼写 y 本身读 /j/。顺序有意保留，防止对 IPA 再做一次转写。
  ortho.rulesToIpa = 'y > j\nü > y'
  const affix = createMorpheme(language.id, position)
  affix.form = 'id'
  affix.gloss = 'ADVZ'
  affix.allomorphs = [
    {
      form: 'di',
      environment: position === 'suffix' ? vowels + '_' : '_' + vowels,
      ...(matchBy === undefined ? {} : { matchBy })
    }
  ]
  project.morphemes.push(affix)
  project.categories = [
    {
      id: 'kind',
      name: { en: 'Kind' },
      values: [{ id: 'adv', name: { en: 'Adverb' }, abbr: 'ADV' }]
    }
  ]
  const step = (): MorphStep =>
    position === 'infix'
      ? { id: newId(), kind: 'infix', text: '@ADVZ', at: '1' }
      : { id: newId(), kind: position, text: '@ADVZ' }
  const paradigm: Paradigm = {
    id: 'adverb',
    name: { en: 'Adverbial' },
    variants: [],
    dimensionIds: ['kind'],
    disabledSlots: [],
    generators: {},
    inheritsFrom: null
  }
  const slot = paradigmSlots(paradigm, project.categories, ['en'])[0]
  const generator = {
    kind: 'pipeline',
    stem: '',
    steps: [step()],
    pron: { on: true, from: 'lemma', steps: [step()] }
  } satisfies SlotGenerator
  paradigm.generators[slot.key] = generator
  project.paradigms.push(paradigm)
  const ctx = makeContext(project, language)
  const derive = (lemma: string, stored?: string) => {
    const word = createLexeme(language.id, lemma)
    if (stored) word.pronunciations[ortho.id] = { ipa: stored, irregular: true }
    const form = generateForm(ctx, word, paradigm, slot)
    return [form?.surface, form?.ipa]
  }
  return { project, affix, ctx, derive, generator, step }
}

describe('异体形的拼写与 IPA 判定依据', () => {
  it('uses IPA in both pipelines without transcribing an existing /y/ twice', () => {
    const { derive } = fixture('ipa')
    expect(derive('bapiy')).toEqual(['bapiyid', 'bapijid'])
    expect(derive('dubü')).toEqual(['dubüdi', 'dubydi'])
    expect(derive('bapi')).toEqual(['bapidi', 'bapidi'])
  })

  it('uses the corresponding written stem even while generating pronunciation', () => {
    const { derive } = fixture('spelling')
    expect(derive('bapiy')).toEqual(['bapiydi', 'bapijdi'])
    expect(derive('dubü')).toEqual(['dubüid', 'dubyid'])
  })

  it('respects a stored exceptional pronunciation for the correct lexeme only', () => {
    const { derive } = fixture('ipa')
    expect(derive('bapiy', 'bapiy')).toEqual(['bapiydi', 'bapiydi'])
    expect(derive('bapiy')).toEqual(['bapiyid', 'bapijid'])
  })

  it.each([undefined, 'both'] as const)('keeps legacy matching for %s', (mode) => {
    const { derive } = fixture(mode)
    expect(derive('bapiy')).toEqual(['bapiydi', 'bapijid'])
    expect(derive('dubü')).toEqual(['dubüdi', 'dubydi'])
  })

  it('filters each row by its own notation before applying specificity and list order', () => {
    const { derive, affix } = fixture()
    affix.allomorphs = [
      { form: 'di', environment: 'y_', matchBy: 'ipa' },
      { form: 'tu', environment: 'y_', matchBy: 'spelling' },
      { form: 'wa', environment: '', matchBy: 'both' }
    ]
    expect(derive('bapiy')).toEqual(['bapiytu', 'bapijtu'])
    expect(derive('dubü')).toEqual(['dubüdi', 'dubydi'])
    expect(derive('kak')).toEqual(['kakwa', 'kakwa'])
    affix.allomorphs.unshift({ form: 'na', environment: 'j_', values: ['adv'], matchBy: 'ipa' })
    expect(derive('bapiy')).toEqual(['bapiyna', 'bapijna'])
  })

  it('uses the right-side context for prefixes and infixes', () => {
    const prefix = fixture('ipa', 'prefix')
    expect(prefix.derive('ya')).toEqual(['idya', 'idja'])
    expect(prefix.derive('üa')).toEqual(['diüa', 'diya'])
    const infix = fixture('spelling', 'infix')
    expect(infix.derive('ya')).toEqual(['ydia', 'jdia'])
    expect(infix.derive('üa')).toEqual(['üida', 'yida'])
  })

  it('matches repeated references against the written stem at each corresponding step', () => {
    const { affix, derive, generator, step } = fixture('spelling')
    affix.allomorphs[0].environment = 'y_'
    generator.steps.push(step())
    generator.pron.steps.push(step())
    expect(derive('bapiy')).toEqual(['bapiydiid', 'bapijdiid'])
    expect(derive('dubü')).toEqual(['dubüidid', 'dubyidid'])
    expect(derive('bapiy')).toEqual(['bapiydiid', 'bapijdiid'])
  })

  it('does not leak the previous choice into previews or later derivations', () => {
    const { affix, derive, ctx } = fixture('spelling')
    expect(derive('bapiy')[0]).toBe('bapiydi')
    affix.allomorphs[0].matchBy = 'ipa'
    expect(selectAllomorph(ctx, affix, 'bapiy', 'suffix').form).toBe('id')
    expect(derive('dubü')).toEqual(['dubüdi', 'dubydi'])
    affix.allomorphs[0].matchBy = 'spelling'
    expect(selectAllomorph(ctx, affix, 'dubü', 'suffix').form).toBe('id')
  })

  it('preserves explicit modes on disk and leaves legacy rows without a mode', () => {
    const { project, affix } = fixture()
    for (const matchBy of ['ipa', 'spelling', 'both'] as const)
      affix.allomorphs.push({ form: 'di', environment: 'y_', matchBy })
    const saved = parseProject(serializeProject(project)).morphemes[0].allomorphs
    expect(saved[0]).not.toHaveProperty('matchBy')
    expect(saved).toEqual(affix.allomorphs)
  })
})
