import { describe, expect, it } from 'vitest'
import { createProject, createLexeme } from '$lib/core/factory'
import { localizedSenseSuffix, senseMarker } from '$lib/core/displayLanguages'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { dictionaryHtml, dictionaryMarkdown } from '$lib/export/dictionary'

describe('多义词的编号符号', () => {
  it('preserves locale defaults, spaces and an explicitly empty suffix', () => {
    expect(senseMarker(0, undefined, localizedSenseSuffix('zh-Hant'))).toBe('1、')
    expect(senseMarker(1, undefined, localizedSenseSuffix('en'))).toBe('2. ')
    expect(senseMarker(11, '） ')).toBe('12） ')
    expect(senseMarker(0, '')).toBe('1')
  })
  it('round-trips the project setting and exports it as text', () => {
    const p = createProject({
      name: 'Sense QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.2.3'
    })
    const word = createLexeme(p.languages[0].id, 'sample')
    word.senses[0].definition = { en: 'one' }
    word.senses.push({ ...word.senses[0], id: 'second', definition: { en: 'two' } })
    p.lexemes.push(word)
    p.settings.senseNumberSuffix = '） '
    const project = parseProject(serializeProject(p))
    expect(project.settings.senseNumberSuffix).toBe('） ')
    const o = {
      title: 'QA',
      glossLangs: ['en'],
      includeForms: false,
      includeEtymology: false,
      includeNotes: false,
      includeScript: false,
      groupByInitial: false
    }
    expect(dictionaryMarkdown(project, project.languages[0], o)).toContain('2） two')
    expect(dictionaryHtml(project, project.languages[0], o)).toContain('data-sense-number="2） "')
    project.settings.senseNumberSuffix = '"><b>'
    expect(dictionaryHtml(project, project.languages[0], o)).toContain('1&quot;&gt;&lt;b&gt;')
    delete project.settings.senseNumberSuffix
    expect(dictionaryMarkdown(project, project.languages[0], o)).toContain('2. two')
  })
})
