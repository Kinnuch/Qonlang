import { describe, expect, it } from 'vitest'
import { createLexeme, createProject, createSentence } from '$lib/core/factory'
import { needsInitialAnalysis } from '$lib/engine/gloss/autoAnalyze'
import { analyzeSentence, clearGlossCaches } from '$lib/engine/gloss'
import { tokenSpans, tokenize } from '$lib/engine/gloss/tokens'
import { tokenizeOptionsFor } from '$lib/engine/gloss/assign'
import { parseProject, serializeProject } from '$lib/core/serialize'

function fixture(text: string) {
  const project = createProject({
    name: 'Parentheses QA',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.1.4'
  })
  const sentence = createSentence(project.languages[0].id)
  sentence.text = text
  project.sentences.push(sentence)
  return { project, sentence }
}
/** 模拟自动effect在写回后再次被调度；实际UI还由桌面回归覆盖。 */
function settle(
  project: ReturnType<typeof fixture>['project'],
  sentence: ReturnType<typeof fixture>['sentence']
): number {
  let attempts = 0
  while (needsInitialAnalysis(project, sentence)) {
    if (++attempts > 2) throw new Error('Automatic empty-analysis feedback did not settle')
    analyzeSentence(project, sentence)
    project.meta.updatedAt = `${project.meta.updatedAt}:${attempts}`
  }
  return attempts
}

describe('automatic analysis accepts a legitimate zero-word result', () => {
  it.each([
    '(',
    ')',
    '()',
    '((',
    '))',
    '(())',
    '（',
    '）',
    '（）',
    '[',
    ']',
    '[]',
    '「」',
    '“”',
    ',',
    '、',
    '...',
    '(\n)\n()',
    '',
    '   '
  ])('does not retrigger for punctuation-only input %j', (text) => {
    const { project, sentence } = fixture(text),
      before = serializeProject(project)
    expect(settle(project, sentence)).toBe(0)
    expect(sentence.tokens).toEqual([])
    expect(serializeProject(project)).toBe(before)
  })
  it.each([
    'a',
    '(hello',
    'hello)',
    '(hello)',
    'hello(world)',
    'hello (world)',
    '中文(',
    ')中文',
    '中文(说明)后文',
    '（中文）',
    '(a',
    'a)'
  ])('initializes real words once with %j', (text) => {
    const { project, sentence } = fixture(text)
    expect(settle(project, sentence)).toBe(1)
    expect(sentence.tokens.length).toBeGreaterThan(0)
    expect(sentence.text).toBe(text)
  })
  it('a normal scanner result is finite and preserves punctuation as raw spans', () => {
    for (const text of ['(', ')', '()', '(hello', '中文(说明)']) {
      const { project, sentence } = fixture(text),
        options = tokenizeOptionsFor(project, sentence.languageId)
      const expected = tokenize(text, options)
      expect(
        tokenSpans(text, options)
          .map((s) => s.text)
          .join('')
      ).toBe(text)
      analyzeSentence(project, sentence)
      expect(sentence.tokens.map((t) => t.surface)).toEqual(expected)
    }
  })
  it('deleting analyzed text down to a parenthesis settles after the explicit change analysis', () => {
    const { project, sentence } = fixture('hello')
    settle(project, sentence)
    for (const text of ['(', ')', '()', '']) {
      sentence.text = text
      analyzeSentence(project, sentence)
      expect(sentence.tokens).toEqual([])
      expect(settle(project, sentence)).toBe(0)
      expect(sentence.text).toBe(text)
    }
  })
  it.each(['whitespace', 'character', 'custom'] as const)(
    'uses the configured %s tokenizer rather than a bracket special case',
    (mode) => {
      const { project, sentence } = fixture('()')
      project.settings.tokenizer = mode
      project.settings.tokenizerPattern = '[,;]'
      expect(needsInitialAnalysis(project, sentence)).toBe(false)
      project.settings.tokenizerLetters = '()'
      expect(settle(project, sentence)).toBe(1)
      expect(sentence.tokens.map((t) => t.surface)).toEqual(
        mode === 'character' ? ['(', ')'] : ['()']
      )
    }
  )
  it('continues to initialize a dictionary apostrophe counted as a letter', () => {
    const { project, sentence } = fixture("'")
    project.lexemes.push(createLexeme(sentence.languageId, "'"))
    clearGlossCaches()
    expect(settle(project, sentence)).toBe(1)
    expect(sentence.tokens[0].surface).toBe("'")
  })
  it('does not overwrite an existing chosen analysis on automatic initialization', () => {
    const { project, sentence } = fixture('hello')
    settle(project, sentence)
    sentence.tokens[0].confirmed = true
    const before = JSON.stringify(sentence.tokens)
    expect(settle(project, sentence)).toBe(0)
    expect(JSON.stringify(sentence.tokens)).toBe(before)
  })
  it('roundtrips punctuation-only sentences and leaves them valid with no automatic edits', () => {
    const { project, sentence } = fixture('('),
      reopened = parseProject(serializeProject(project))
    expect(reopened.sentences[0].text).toBe(sentence.text)
    expect(needsInitialAnalysis(reopened, reopened.sentences[0])).toBe(false)
    expect(reopened.sentences[0].tokens).toEqual([])
  })
})
