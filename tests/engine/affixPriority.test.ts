import { describe, expect, it } from 'vitest'
import {
  createLanguage,
  createLexeme,
  createMorpheme,
  createProject,
  createSentence
} from '$lib/core/factory'
import type { AffixSearchKind } from '$lib/core/model'
import { analyzeToken, buildIndex, glossIndexFor } from '$lib/engine/gloss'
import {
  buildSpanDictionary,
  cpuSpanMask,
  maskFor,
  packSpanBatch
} from '$lib/engine/gloss/spanScreen'
import { parseProject } from '$lib/core/serialize'

function fixture(order?: AffixSearchKind[]) {
  const project = createProject({
    name: 'Affix order',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.2.1'
  })
  const language = project.languages[0]
  language.analysisAffixPriority = order
  const roots = ['tor', 'kat', 'kor', 'ato'].map((form) => createLexeme(language.id, form))
  project.lexemes.push(...roots)
  for (const [kind, form] of [
    ['prefix', 'ka'],
    ['suffix', 'or'],
    ['infix', 'at'],
    ['circumfix', 'k']
  ] as const) {
    const affix = createMorpheme(language.id, kind)
    affix.form = form
    affix.gloss = kind
    if (kind === 'circumfix') affix.form2 = 'r'
    project.morphemes.push(affix)
  }
  return { project, language, roots }
}

describe('per-language affix search priorities', () => {
  it('tries the requested candidate types in order; infixes and circumfixes require a full attested base', () => {
    const { project, language, roots } = fixture(['infix', 'circumfix', 'prefix', 'suffix'])
    const idx = buildIndex(project, language.id)
    const analyze = (word: string) => analyzeToken(idx, word, project.settings.morphemeBoundaries)
    const candidates = analyze('kator')
    expect(candidates.slice(0, 4).map((a) => a.lexemeId)).toEqual([
      roots[2].id,
      roots[3].id,
      roots[0].id,
      roots[1].id
    ])
    expect(candidates[0].morphs.map((m) => m.gloss)).toEqual(['kor', 'infix'])
    expect(analyze('xatyy').flatMap((a) => a.morphs.map((m) => m.gloss))).not.toContain('infix')
    expect(analyze('xkatoryy').flatMap((a) => a.morphs.map((m) => m.gloss))).not.toContain(
      'circumfix'
    )
    const batch = packSpanBatch(['kator'], [])!
    const mask = maskFor(batch, cpuSpanMask(buildSpanDictionary(idx), batch), 'kator')
    expect(analyzeToken(idx, 'kator', [], undefined, mask)).toEqual(candidates)
  })
  it('keeps confirmed and exact whole words ahead of a preferred split and persists independently per language', () => {
    const { project, language, roots } = fixture(['suffix', 'prefix'])
    const other = createLanguage({ name: 'Other' })
    other.analysisAffixPriority = ['prefix', 'suffix']
    project.languages.push(other)
    const stored = parseProject(JSON.stringify(project))
    expect(glossIndexFor(stored, language.id).affixPriority).toEqual(['suffix', 'prefix'])
    expect(glossIndexFor(stored, other.id).affixPriority).toEqual(['prefix', 'suffix'])
    const exact = createLexeme(language.id, 'kator')
    project.lexemes.push(exact)
    expect(analyzeToken(buildIndex(project, language.id), 'kator', [])[0].lexemeId).toBe(exact.id)
    const sentence = createSentence(language.id)
    sentence.text = 'kator'
    sentence.tokens = [
      {
        surface: 'kator',
        chosen: 0,
        confirmed: true,
        analyses: [
          {
            lexemeId: roots[0].id,
            slot: null,
            morphs: [{ form: 'kator', gloss: 'confirmed', morphemeId: null }]
          }
        ]
      }
    ]
    project.sentences.push(sentence)
    expect(analyzeToken(buildIndex(project, language.id), 'kator', [])[0].morphs[0].gloss).toBe(
      'confirmed'
    )
  })
  it('still offers attested infix analyses when no explicit priority has been set', () => {
    const { project, language, roots } = fixture()
    expect(
      analyzeToken(buildIndex(project, language.id), 'kator', []).some(
        (a) => a.lexemeId === roots[2].id
      )
    ).toBe(true)
  })
})
