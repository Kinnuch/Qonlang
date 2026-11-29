import { describe, expect, it } from 'vitest'
import { createLanguage, createLexeme, createMorpheme, createProject } from '$lib/core/factory'
import {
  createExternalFormResolver,
  findLanguageByName,
  resolveFormInLanguage,
  etymologyText
} from '$lib/core/etymology'
import { createLexemeGraph, collectLexemeGraph, externalGraphKey } from '$lib/core/lexemeGraph'
import { compareContext, sourceParts, ancestorsOf, compareGroups } from '$lib/core/compare'
import { applyCsvImport, defaultMapping } from '$lib/importers/csvImport'
import {
  parseProject,
  serializeProject,
  projectToFolder,
  projectFromFolder
} from '$lib/core/serialize'
function fixture() {
  const project = createProject({
      name: 'External source QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.1.4'
    }),
    home = project.languages[0]
  home.name = 'Home'
  home.abbr = 'HM'
  const ear = createLexeme(home.id, 'en')
  ear.id = 'home-ear'
  ear.senses[0].definition = { en: 'ear' }
  const borrowed = createLexeme(home.id, 'an')
  borrowed.id = 'home-borrowed'
  borrowed.senses[0].definition = { en: 'in' }
  borrowed.etymology = {
    type: 'borrowing',
    sources: [{ kind: 'external', language: 'French', form: 'en', meaning: 'in / from' }],
    stages: [],
    notes: 'Keep the foreign label'
  }
  project.lexemes.push(ear, borrowed)
  const french = () => {
    const lang = createLanguage({ name: 'French', abbr: 'FR' })
    project.languages.push(lang)
    return lang
  }
  const add = (languageId: string, lemma: string, id = lemma) => {
    const word = createLexeme(languageId, lemma)
    word.id = id
    project.lexemes.push(word)
    return word
  }
  return { project, home, ear, borrowed, french, add }
}
function importSource(
  project: ReturnType<typeof fixture>['project'],
  language: string | undefined,
  lemma = 'imported-an'
) {
  const mapping = defaultMapping(project.languages[0].id, 2)
  mapping.columns = [
    { kind: 'lemma' },
    { kind: 'protoForm', ...(language !== undefined ? { language } : {}) }
  ]
  applyCsvImport(
    project,
    [
      ['lemma', 'source'],
      [lemma, 'en']
    ],
    mapping
  )
  return project.lexemes.find((word) => word.lemma === lemma)!
}
describe('external source language and unique-object boundaries', () => {
  it('keeps French en external when the only local en means ear, across graph and compare', () => {
    const { project, borrowed, ear } = fixture(),
      before = serializeProject(project),
      graph = createLexemeGraph(project, ['en']),
      ctx = compareContext(project, ['en'])
    const node = graph.nodes.get(externalGraphKey('French', 'en'))!
    expect(node).toMatchObject({
      kind: 'external',
      label: 'en',
      languageLabel: 'French',
      languageId: null,
      lexemeId: null
    })
    expect(node.sub).toContain('in / from')
    expect(graph.linksOf('l:' + borrowed.id).map((link) => link.node.key)).toEqual([node.key])
    expect(
      collectLexemeGraph(graph, 'l:' + borrowed.id, { depth: 2 }).byKey.has('l:' + ear.id)
    ).toBe(false)
    expect(sourceParts(ctx, borrowed.etymology)[0].ref).toMatchObject({
      kind: 'external',
      languageName: 'French',
      label: 'en'
    })
    expect(ancestorsOf(ctx, 'l:' + borrowed.id).has('l:' + ear.id)).toBe(false)
    expect(
      compareGroups(ctx, ear)
        .flatMap((group) => group.lexemes)
        .some((word) => word.id === borrowed.id)
    ).toBe(false)
    expect(resolveFormInLanguage(project, 'French', 'en')).toBeNull()
    expect(serializeProject(project)).toBe(before)
  })
  it('resolves only the unique object of the explicitly corresponding project language', () => {
    const { project, borrowed, french, add } = fixture(),
      fr = french(),
      foreign = add(fr.id, 'en', 'french-en')
    const resolver = createExternalFormResolver(project)
    expect(resolver.resolve('French', 'en')).toEqual({ kind: 'lexeme', id: foreign.id })
    expect(resolver.resolve('fr', 'en')).toEqual({ kind: 'lexeme', id: foreign.id })
    expect(
      createLexemeGraph(project, ['en'])
        .linksOf('l:' + borrowed.id)
        .map((link) => link.node.key)
    ).toEqual(['l:' + foreign.id])
    expect(sourceParts(compareContext(project, ['en']), borrowed.etymology)[0].ref.id).toBe(
      foreign.id
    )
    expect(borrowed.etymology.sources[0].kind).toBe('external')
  })
  it('does not fall back to the home language when a known foreign language has no matching object', () => {
    const { project, french, borrowed } = fixture(),
      fr = french(),
      graph = createLexemeGraph(project, ['en'])
    expect(graph.linksOf('l:' + borrowed.id)[0].node).toMatchObject({
      kind: 'external',
      languageId: fr.id,
      languageLabel: 'FR'
    })
    expect(resolveFormInLanguage(project, 'FR', 'en')).toBeNull()
  })
  it('retains the empty-language legacy fallback only for an actually unique project-wide object', () => {
    const { project, ear, french, add } = fixture()
    expect(resolveFormInLanguage(project, '', 'en')).toEqual({ kind: 'lexeme', id: ear.id })
    expect(resolveFormInLanguage(project, 'Unknown', 'en')).toBeNull()
    add(french().id, 'en', 'other-en')
    expect(resolveFormInLanguage(project, '', 'en')).toBeNull()
  })
  it('does not choose among same-language homographs or between a word and morpheme', () => {
    const { project, home, ear, add } = fixture()
    add(home.id, 'en', 'another-ear')
    expect(resolveFormInLanguage(project, 'Home', 'en')).toBeNull()
    project.lexemes = project.lexemes.filter((word) => word.id !== 'another-ear')
    const morpheme = createMorpheme(home.id)
    morpheme.form = 'en'
    project.morphemes.push(morpheme)
    expect(resolveFormInLanguage(project, 'Home', 'en')).toBeNull()
    expect(resolveFormInLanguage(project, '', 'en')).toBeNull()
    expect(project.lexemes.find((word) => word.id === ear.id)).toBe(ear)
  })
  it('treats repeated language names and name/abbreviation collisions as ambiguous', () => {
    const { project, french, add } = fixture(),
      one = french(),
      two = french()
    add(one.id, 'en', 'one-en')
    add(two.id, 'en', 'two-en')
    expect(findLanguageByName(project, 'French')).toBeNull()
    expect(resolveFormInLanguage(project, 'French', 'en')).toBeNull()
    two.name = 'Other'
    two.abbr = 'French'
    expect(createExternalFormResolver(project).language('French')).toBeNull()
  })
  it('keeps exact/NFC preference and unique loose matching within the right language', () => {
    const { project, french, add } = fixture(),
      fr = french(),
      plain = add(fr.id, 'en', 'french-en'),
      accent = add(fr.id, 'én', 'french-accent')
    fr.name = 'Français'
    fr.matchIgnore = '1.'
    const root = createMorpheme(fr.id)
    root.id = 'french-root'
    root.form = 'h₁.a'
    project.morphemes.push(root)
    const resolver = createExternalFormResolver(project)
    expect(resolver.resolve('Franc\u0327ais', 'en')).toEqual({ kind: 'lexeme', id: plain.id })
    expect(resolver.resolve('FR', 'e\u0301n')).toEqual({ kind: 'lexeme', id: accent.id })
    expect(resolver.resolve('FR', 'ha')).toEqual({ kind: 'morpheme', id: root.id })
    expect(resolver.resolve('Unknown', 'ha')).toBeNull()
  })
  it('keeps outside accented forms and different source languages as separate identities', () => {
    const { project, borrowed, add, home } = fixture(),
      german = add(home.id, 'second', 'german-loan'),
      accented = add(home.id, 'third', 'accented-loan')
    german.etymology.sources = [{ kind: 'external', language: 'German', form: 'en', meaning: '' }]
    accented.etymology.sources = [{ kind: 'external', language: 'French', form: 'én', meaning: '' }]
    const graph = createLexemeGraph(project, ['en'])
    expect(graph.nodes.has(externalGraphKey('French', 'en'))).toBe(true)
    expect(graph.nodes.has(externalGraphKey('French', 'én'))).toBe(true)
    expect(graph.nodes.has(externalGraphKey('German', 'en'))).toBe(true)
    expect(
      graph
        .linksOf('l:' + borrowed.id)
        .some((link) => link.group === 'cognates' && link.node.key === german.id)
    ).toBe(false)
  })
  it('does not merge cognates of different foreign languages while same-language g glyphs still agree', () => {
    const { project, borrowed, home, add } = fixture(),
      other = add(home.id, 'other', 'other')
    borrowed.etymology.sources = [
      { kind: 'external', language: 'Outside A', form: 'ɡa', meaning: '' }
    ]
    other.etymology.sources = [{ kind: 'external', language: 'Outside B', form: 'ga', meaning: '' }]
    expect(
      createLexemeGraph(project, ['en'])
        .linksOf('l:' + borrowed.id)
        .some((link) => link.group === 'cognates')
    ).toBe(false)
    other.etymology.sources[0] = {
      kind: 'external',
      language: 'Outside A',
      form: 'ga',
      meaning: ''
    }
    expect(
      createLexemeGraph(project, ['en'])
        .linksOf('l:' + borrowed.id)
        .some((link) => link.group === 'cognates' && link.node.key === 'l:other')
    ).toBe(true)
  })
  it('never rewrites an explicit saved record ID based on inferred language or surface', () => {
    const { project, ear, borrowed, french, add } = fixture()
    add(french().id, 'en', 'french-en')
    borrowed.etymology.sources = [{ kind: 'lexeme', id: ear.id }]
    expect(createLexemeGraph(project, ['en']).linksOf('l:' + borrowed.id)[0].node.lexemeId).toBe(
      ear.id
    )
    expect(sourceParts(compareContext(project, ['en']), borrowed.etymology)[0].ref.id).toBe(ear.id)
  })
  it('keeps a compound foreign source scoped separately for every component', () => {
    const { project, borrowed } = fixture()
    borrowed.etymology.sources = [
      { kind: 'external', language: 'French', form: 'en + mot', meaning: 'in + word' }
    ]
    const nodes = createLexemeGraph(project, ['en'])
      .linksOf('l:' + borrowed.id)
      .map((link) => link.node)
    expect(nodes.map((node) => node.kind)).toEqual(['external', 'external'])
    expect(nodes.every((node) => node.languageLabel === 'French')).toBe(true)
  })
  it('preserves raw external source fields through JSON and folder projects', () => {
    const { project, borrowed } = fixture(),
      original = structuredClone(borrowed.etymology)
    for (const restored of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      const word = restored.lexemes.find((word) => word.id === borrowed.id)!
      expect(word.etymology).toEqual(original)
      expect(createLexemeGraph(restored, ['en']).linksOf('l:' + word.id)[0].node.kind).toBe(
        'external'
      )
    }
  })
  it('can display an outside language on a plain morpheme card without changing export formatting', () => {
    const { project, borrowed } = fixture()
    expect(etymologyText(project, borrowed.etymology, 'an', true)).toBe('French en > an')
    expect(etymologyText(project, borrowed.etymology, 'an')).toBe('en > an')
  })
})
describe('CSV source resolution remains conservative', () => {
  it('preserves an unknown foreign language instead of importing a home-language homograph ID', () => {
    const { project } = fixture(),
      imported = importSource(project, 'French')
    expect(imported.etymology.sources).toEqual([
      { kind: 'external', language: 'French', form: 'en', meaning: '' }
    ])
  })
  it('links a unique exact foreign source by language name, abbreviation or explicit language ID', () => {
    for (const mode of ['name', 'abbr', 'id']) {
      const { project, french, add } = fixture(),
        fr = french(),
        source = add(fr.id, 'en', 'french-source')
      expect(
        importSource(project, mode === 'name' ? fr.name : mode === 'abbr' ? fr.abbr : fr.id)
          .etymology.sources
      ).toEqual([{ kind: 'lexeme', id: source.id }])
    }
  })
  it('does not pick a homograph, type or ambiguous language by import row order', () => {
    for (const mode of ['two-words', 'word-and-morpheme', 'two-languages']) {
      const { project, french, add } = fixture(),
        fr = french()
      add(fr.id, 'en', 'french-one')
      if (mode === 'two-words') add(fr.id, 'en', 'french-two')
      else if (mode === 'word-and-morpheme') {
        const morpheme = createMorpheme(fr.id)
        morpheme.form = 'en'
        project.morphemes.push(morpheme)
      } else add(french().id, 'en', 'french-two')
      expect(importSource(project, 'French').etymology.sources[0].kind).toBe('external')
    }
  })
  it('keeps unnamed legacy imports external and does not add new approximate CSV matching', () => {
    const { project, french, add } = fixture()
    add(french().id, 'én', 'accented')
    expect(importSource(project, undefined, 'unnamed').etymology.sources[0]).toMatchObject({
      kind: 'external',
      language: ''
    })
    expect(importSource(project, 'French', 'unaccented').etymology.sources[0]).toMatchObject({
      kind: 'external',
      language: 'French',
      form: 'en'
    })
  })
})
