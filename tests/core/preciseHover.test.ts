import { describe, expect, it } from 'vitest'
import { createLexeme, createMorpheme, createProject, createSentence } from '$lib/core/factory'
import type { Analysis, Token } from '$lib/core/model'
import { WordResolver } from '$lib/engine/gloss/resolve'
import { analyzeToken, buildIndex } from '$lib/engine/gloss'
import { compareContext, sourceParts } from '$lib/core/compare'
import { resolveFormInLanguage } from '$lib/core/etymology'
import { createLexemeGraph } from '$lib/core/lexemeGraph'
function fixture() {
  const p = createProject({
      name: 'Precise hover QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.3'
    }),
    lang = p.languages[0]
  const add = (form: string) => {
    const word = createLexeme(lang.id, form)
    word.senses[0].definition = { en: 'same meaning', zh: '同义' }
    p.lexemes.push(word)
    return word
  }
  const accent = add('śed'),
    plain = add('sed')
  return { p, lang, add, accent, plain, resolver: new WordResolver(p, lang.id) }
}
const token = (surface: string, analyses: Analysis[] = [], confirmed = false): Token => ({
  surface,
  analyses,
  confirmed,
  chosen: 0
})
const analysis = (form: string, lexemeId: string | null = null): Analysis => ({
  lexemeId,
  slot: null,
  morphs: [{ form, gloss: '同义', morphemeId: null }]
})
describe('precise hover and fragment references', () => {
  it.each(['sed', 's\u0301ed'])(
    'compares both record types before any folded lexical fallback: %s',
    (surface) => {
      const { p, lang, accent, plain } = fixture()
      const expectedWord = surface === 'sed' ? accent : plain,
        form = surface === 'sed' ? 'sed' : 'śed'
      p.lexemes = [expectedWord]
      const morpheme = createMorpheme(lang.id)
      morpheme.form = form
      p.morphemes.push(morpheme)
      const resolver = new WordResolver(p, lang.id)
      expect(resolver.resolveWord(token(surface))).toEqual({ morphemeId: morpheme.id })
      const automatic = analyzeToken(buildIndex(p, lang.id), surface, [])
      expect(resolver.resolveWord(token(surface, automatic))).toEqual({ morphemeId: morpheme.id })
      expect(resolver.candidatesOf(token(surface, automatic), createSentence(lang.id))).toEqual([
        { morphemeId: morpheme.id }
      ])
      const a = analysis(surface)
      a.morphs.push({ form: 'other', gloss: '', morphemeId: null })
      expect(resolver.hoverParts(token(surface + 'other', [a], true))[0].morphemeId).toBe(
        morpheme.id
      )
      expect(
        resolver.resolveWord(token(surface, [analysis(surface, expectedWord.id)], true))
      ).toEqual({ lexemeId: expectedWord.id })
    }
  )
  it('keeps the existing lexical preference when both types really have the same exact form', () => {
    const { p, lang, plain } = fixture(),
      morpheme = createMorpheme(lang.id)
    morpheme.form = 'sed'
    p.morphemes.push(morpheme)
    expect(new WordResolver(p, lang.id).resolveWord(token('sed'))).toEqual({ lexemeId: plain.id })
  })
  it('compares exact case across record types before a case-insensitive fallback', () => {
    const { p, lang, plain } = fixture()
    p.lexemes = [plain]
    plain.lemma = 'Sed'
    const morpheme = createMorpheme(lang.id)
    morpheme.form = 'sed'
    p.morphemes.push(morpheme)
    expect(new WordResolver(p, lang.id).resolveWord(token('sed'))).toEqual({
      morphemeId: morpheme.id
    })
  })
  it('prefers exact forms despite folded index insertion order and an unconfirmed wrong automatic analysis', () => {
    const { p, lang, accent, plain, resolver } = fixture()
    expect(resolver.resolveWord(token('sed'))).toEqual({ lexemeId: plain.id })
    expect(resolver.resolveWord(token('śed'))).toEqual({ lexemeId: accent.id })
    expect(resolver.resolveWord(token('sed', [analysis('sed', accent.id)]))).toEqual({
      lexemeId: plain.id
    })
    const s = createSentence(lang.id)
    expect(
      resolver.candidatesOf(token('sed', analyzeToken(buildIndex(p, lang.id), 'sed', [])), s)
    ).toEqual([{ lexemeId: plain.id }])
  })
  it('treats decomposed spelling as NFC exact before any unaccented alternative', () => {
    const { resolver, accent, p, lang } = fixture()
    expect(resolver.resolveWord(token('s\u0301ed'))).toEqual({ lexemeId: accent.id })
    expect(resolveFormInLanguage(p, lang.name, 's\u0301ed')).toEqual({
      kind: 'lexeme',
      id: accent.id
    })
  })
  it('prefers exact case before the case-insensitive tier', () => {
    const { p, lang, add, plain } = fixture(),
      upper = add('Sed'),
      resolver = new WordResolver(p, lang.id)
    expect(resolver.resolveWord(token('Sed'))).toEqual({ lexemeId: upper.id })
    expect(resolver.resolveWord(token('sed'))).toEqual({ lexemeId: plain.id })
  })
  it('preserves a valid confirmed explicit choice even when its spelling differs from the token', () => {
    const { resolver, accent } = fixture()
    expect(resolver.resolveWord(token('sed', [analysis('sed', accent.id)], true))).toEqual({
      lexemeId: accent.id
    })
  })
  it('does not return dangling explicit IDs and keeps a valid unique diacritic fallback', () => {
    const { p, lang, plain } = fixture()
    p.lexemes = [plain]
    expect(
      new WordResolver(p, lang.id).resolveWord(token('séd', [analysis('séd', 'missing')], true))
    ).toEqual({ lexemeId: plain.id })
  })
  it('does not silently select a homograph when exact or folded fallback has several records', () => {
    const { p, lang, add } = fixture()
    add('sed')
    const resolver = new WordResolver(p, lang.id)
    expect(resolver.resolveWord(token('sed'))).toBeNull()
    expect(resolver.resolveWord(token('séd'))).toBeNull()
    expect(resolver.candidatesOf(token('sed'), createSentence(lang.id))).toHaveLength(2)
  })
  it('resolves each bare segment precisely and preserves explicit 1:1 segment references', () => {
    const { resolver, accent, plain } = fixture(),
      a = analysis('sed')
    a.morphs.push({ form: 'śed', gloss: '同义', morphemeId: null })
    expect(resolver.hoverParts(token('sedśed', [a], true)).map((part) => part.lexemeId)).toEqual([
      plain.id,
      accent.id
    ])
    a.morphs[0].lexemeId = accent.id
    expect(resolver.hoverParts(token('sedśed', [a], true))[0].lexemeId).toBe(accent.id)
  })
  it('does not pick the first of two same-form morphemes, while confirmed explicit morphemes remain valid', () => {
    const { p, lang } = fixture()
    for (let i = 0; i < 2; i++) {
      const m = createMorpheme(lang.id)
      m.form = 'suffix'
      p.morphemes.push(m)
    }
    const resolver = new WordResolver(p, lang.id),
      a = analysis('suffix')
    expect(resolver.resolveWord(token('suffix', [a]))).toBeNull()
    a.morphs[0].morphemeId = p.morphemes[1].id
    expect(resolver.resolveWord(token('suffix', [a], true))).toEqual({
      morphemeId: p.morphemes[1].id
    })
  })
  it('resolves external source pieces and graph reverse links using the actual accented form', () => {
    const { p, lang, accent, plain, add } = fixture(),
      owner = add('owner')
    owner.etymology.sources = [
      { kind: 'external', language: lang.name, form: 'sed + s\u0301ed', meaning: '' }
    ]
    expect(
      sourceParts(compareContext(p, ['en']), owner.etymology).map((part) => part.ref.id)
    ).toEqual([plain.id, accent.id])
    const plainM = createMorpheme(lang.id),
      accentM = createMorpheme(lang.id)
    plainM.form = 'sed'
    accentM.form = 'śed'
    p.morphemes.push(accentM, plainM)
    owner.etymology.sources = [{ kind: 'external', language: lang.name, form: 'sed', meaning: '' }]
    const graph = createLexemeGraph(p, ['en'])
    const links = graph
      .linksOf('l:' + owner.id)
      .filter((link) => link.edge.type === 'source')
      .map((link) => link.node.key)
    expect(links).not.toContain('l:' + plain.id)
    expect(links).not.toContain('m:' + plainM.id)
    expect(links).toContain('x:' + lang.name.toLowerCase() + '|sed')
    expect(links).not.toContain('m:' + accentM.id)
  })
})
