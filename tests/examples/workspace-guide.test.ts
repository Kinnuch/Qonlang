import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { languageParseOptions } from '$lib/engine/phon'
import { parseProject } from '$lib/core/serialize'
import { parseRuleText, runRules } from '$lib/engine/sca'
import { addWorkspaceExamples } from '../../scripts/exampleWorkspaces'

const root = resolve('examples')
describe('1.2.0 example projects', () => {
  it('ships working intersection and simultaneous-group examples in Aelith', () => {
    const p = parseProject(readFileSync(resolve(root, 'Aelith.laim.json'), 'utf8'))
    const sample = p.sentences.find((s) => s.id === 'example-alternate-spelling')!
    expect(sample.text).toBe('ilen ve dovar goelde')
    expect(
      p.languages
        .find((l) => l.id === sample.languageId)
        ?.orthographies.find((o) => o.id === sample.sourceOrthographyId)?.name
    ).toBe('学术转写')
    const before = p.ruleSets.length
    addWorkspaceExamples(p)
    expect(p.ruleSets).toHaveLength(before)
    const set = p.ruleSets.find((r) => r.id === 'example-sound-class-intersection')!
    const language = p.languages.find((item) => item.name === 'Aelith')!
    expect(language.features?.filter((item) => item.name === 'back')).toEqual([
      { id: 'example-feature-back', name: 'back', sign: '+', members: ['a', 'o', 'u'] }
    ])
    const options = languageParseOptions(language)
    const program = parseRuleText(set.text, options)
    const local = parseRuleText('[+back] = o\n' + set.text, options)
    expect(runRules(local, 'kaso').output).toBe('kasu')
    expect(program.diagnostics.filter((x) => x.severity === 'error')).toEqual([])
    expect(set.testWords.split('\n').map((w) => runRules(program, w).output)).toEqual([
      'kusu',
      'ilen',
      'pp',
      'pt',
      'bd'
    ])
  })
  it.each(['Aelith', 'Tsahun'])(
    'describes detached windows or restored positions in %s in both languages',
    (name) => {
      const p = parseProject(readFileSync(resolve(root, name + '.laim.json'), 'utf8'))
      const zh = p.docs.find((d) => d.title === '关于这个示例')
      const en = JSON.parse(readFileSync(resolve(root, 'docs-en.json'), 'utf8'))[
        name.toLowerCase()
      ]['关于这个示例'].markdown
      expect(zh?.markdown).toMatch(/新窗口|光标/)
      expect(en).toMatch(/another window|the caret/)
    }
  )
})
