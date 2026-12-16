import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseProject } from '$lib/core/serialize'
import { lexemeScript } from '$lib/script/render'
import { documentScriptFamily, documentScriptLookup } from '$lib/core/documentScripts'
function example(): ReturnType<typeof parseProject> {
  return parseProject(readFileSync('examples/Aelith.laim.json', 'utf8'))
}
describe('document typography', () => {
  it('uses the same contextual, insertion and exception rules as the lexicon', () => {
    const project = example(),
      lang = project.languages.find((l) => l.scripts.length)!,
      script = lang.scripts[0]
    script.rules = 'nn > nx / V_\n > x / #[AaÁá]_ - _[eé]\nzz > s\n@glyphs'
    const lookup = documentScriptLookup({
      project,
      languageId: lang.id,
      overrides: { [script.id]: 'Theme font' }
    })
    const word = project.lexemes.find((w) => w.languageId === lang.id)!
    for (const lemma of ['ezza', 'anna', 'ae', 'aa']) {
      const expected = lexemeScript(lang, script, { ...word, lemma, scriptForms: {} })
      for (const name of [
        script.name,
        script.font.family,
        documentScriptFamily(script),
        'Theme font',
        'qy-script-' + script.id
      ]) {
        expect(lookup('"' + name + '", serif')?.convert(lemma), name).toBe(expected)
      }
    }
    expect(lookup('Unknown typeface')).toBeUndefined()
    expect(lookup(script.name)?.convert('aa')).toContain('x')
    expect(lookup(script.name)?.convert('ae')).not.toContain('x')
  })
  it('never picks one of two scripts sharing a typeface without a unique match', () => {
    const project = example(),
      lang = project.languages.find((l) => l.scripts.length)!,
      first = lang.scripts[0]
    const second = { ...first, id: 'second', name: 'Second' }
    lang.scripts.push(second)
    const lookup = documentScriptLookup({ project, languageId: lang.id })
    expect(lookup(first.font.family)).toBeUndefined()
    expect(lookup(documentScriptFamily(second))?.script).toBe(second)
    const word = project.lexemes.find((w) => w.languageId === lang.id)!
    word.scriptForms = { [first.id]: 'manual' }
    expect(lookup(documentScriptFamily(first))?.convert(word.lemma, word.id)).toBe('manual')
  })
})
