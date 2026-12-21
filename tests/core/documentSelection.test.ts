import { projectLink } from '$lib/core/markdown'
import { createEmbeddedRecord } from '$lib/core/docEmbedCreation'
import { WordResolver } from '$lib/engine/gloss/resolve'
import { describe, expect, it } from 'vitest'
import { createLanguage, createLexeme, createProject, createSentence } from '$lib/core/factory'
import { lookupDocumentSelection } from '$lib/core/documentSelection'

function fixture() {
  const project = createProject({
    name: 'Selection',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.2.2'
  })
  const language = project.languages[0]
  const homographs = ['sense A', 'sense B'].map((gloss) => {
    const word = createLexeme(language.id, 'sola')
    word.senses[0].definition = { en: gloss }
    return word
  })
  const phrase = createLexeme(language.id, 'ar mae')
  const other = createLanguage({ name: 'Other' })
  const second = createLexeme(other.id, 'sola')
  project.languages.push(other)
  project.lexemes.push(...homographs, phrase, second)
  const sentence = createSentence(language.id)
  sentence.text = 'sola sola'
  sentence.tokens = homographs.map((l) => ({
    surface: 'sola',
    confirmed: true,
    chosen: 0,
    analyses: [
      {
        lexemeId: l.id,
        slot: null,
        morphs: [{ form: 'sola', gloss: l.senses[0].definition.en, morphemeId: null }]
      }
    ]
  }))
  project.sentences.push(sentence)
  return { project, language, homographs, phrase, other, second }
}

describe('document selection lookup', () => {
  it('selects the actual occurrence in an already analysed line and uses the document language', () => {
    const { project, language, homographs, other, second } = fixture()
    const line = 'sola sola'
    const hit = lookupDocumentSelection(project, language.id, line, 5, 9)
    expect(hit?.token.analyses[0].lexemeId).toBe(homographs[1].id)
    expect(lookupDocumentSelection(project, other.id, line, 5, 9)?.token.analyses[0].lexemeId).toBe(
      second.id
    )
    expect(
      lookupDocumentSelection(project, language.id, line, 0, 5)?.token.analyses[0].lexemeId
    ).toBe(homographs[0].id)
  })
  it('recognises selected multi-word entries and leaves unrelated words, punctuation and cross-line copy selections alone', () => {
    const { project, language, phrase } = fixture()
    const lookup = (line: string, start = 0, end = line.length) =>
      lookupDocumentSelection(project, language.id, line, start, end)
    const hit = lookup('  ar mae.  ')
    expect(hit?.token.analyses[0].lexemeId).toBe(phrase.id)
    expect(lookup('sola sola')).toBeNull()
    expect(lookup('sola\nsola')).toBeNull()
    expect(lookup('…. ')).toBeNull()
    expect(lookup('sola', 2, 2)).toBeNull()
    expect(lookup('sola', -1, 4)).toBeNull()
  })
})

describe('文档悬浮快捷新建', () => {
  it('缺词标记携带真实词头，显示别名不替换词头，导出剥离界面操作属性', () => {
    const resolve = () => ({ text: 'name', missingWord: 'x"<&', title: 'missing' })
    const html = projectLink('word|display', { resolve })
    expect(html).toContain('data-doc-missing-word="x&quot;&lt;&amp;"')
    expect(html).toContain('>display</span>')
    expect(projectLink('word|display', { resolve, exportLinks: true })).not.toContain(
      'data-doc-missing-word'
    )
    expect(projectLink('word', { resolve: () => ({ text: 'ambiguous' }) })).not.toContain(
      'data-doc-missing-word'
    )
  })
  it('创建出的单词在原文语言里立即命中，不修改正文和同形词', () => {
    const { project, language, other } = fixture()
    const lemma = 'zùrava'
    const foreign = createLexeme(other.id, lemma)
    project.lexemes.push(foreign)
    const before = JSON.stringify(project.docs)
    const first = lookupDocumentSelection(project, language.id, lemma, 0, lemma.length)!
    expect(new WordResolver(project, language.id).resolveWord(first.token)).toBeNull()
    const result = createEmbeddedRecord(project, {
      kind: 'lexeme',
      languageId: language.id,
      text: lemma,
      localized: { en: 'definition' }
    })
    expect('token' in result).toBe(true)
    const hit = lookupDocumentSelection(project, language.id, lemma, 0, lemma.length)!
    expect(new WordResolver(project, language.id).resolveWord(hit.token)?.lexemeId).toBe(
      project.lexemes.at(-1)!.id
    )
    expect(project.lexemes.at(-1)!.id).not.toBe(foreign.id)
    expect(JSON.stringify(project.docs)).toBe(before)
  })
})
