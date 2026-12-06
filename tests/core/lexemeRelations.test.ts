import { describe, expect, it } from 'vitest'
import { createLanguage, createLexeme, createProject } from '$lib/core/factory'
import { createLexemeGraph, collectLexemeGraph } from '$lib/core/lexemeGraph'
import { syncReciprocalRelations, updateLexemeRelation } from '$lib/core/lexemeRelations'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { languageAncestors } from '$lib/core/languageTree'
import { referenceOptions } from '$lib/core/referenceSearch'
import { formFromSearch, parseQuery } from '$lib/core/query'
import { SEARCH_FIELDS } from '$lib/core/searchFields'

function fixture() {
  const project = createProject({
    name: 'QA',
    template: 'blank',
    appVersion: '1.2.1',
    uiLocale: 'zh'
  })
  const lang = project.languages[0]
  const [a, b, c] = ['a', 'b', 'c'].map((form) => createLexeme(lang.id, form))
  project.lexemes.push(a, b, c)
  return { project, lang, a, b, c }
}
describe('词库关系与搜索', () => {
  it('旧工程的单向同义关系补齐反向，关系图只画一条无向边', () => {
    const { project, a, b } = fixture()
    a.relations.push({ kind: 'synonym', lexemeId: b.id })
    const restored = parseProject(serializeProject(project))
    expect(restored.lexemes.find((l) => l.id === b.id)?.relations).toEqual([
      { kind: 'synonym', lexemeId: a.id }
    ])
    const graph = collectLexemeGraph(createLexemeGraph(restored, ['zh']), 'l:' + b.id, { depth: 1 })
    expect(graph.edges.filter((e) => e.type === 'relation')).toMatchObject([{ directed: false }])
  })
  it('从反向条目修改关系、目标或删除时，两边保持同步', () => {
    const { project, a, b, c } = fixture()
    a.relations.push({ kind: 'synonym', lexemeId: b.id })
    syncReciprocalRelations(project, [a])
    updateLexemeRelation(project, b, 0, { kind: 'antonym', lexemeId: a.id })
    expect(a.relations).toEqual([{ kind: 'antonym', lexemeId: b.id }])
    updateLexemeRelation(project, b, 0, { kind: 'antonym', lexemeId: c.id })
    expect(a.relations).toEqual([])
    expect(c.relations).toEqual([{ kind: 'antonym', lexemeId: b.id }])
    updateLexemeRelation(project, c, 0, null)
    expect(b.relations).toEqual([])
    expect(c.relations).toEqual([])
  })
  it('继承词源只提供严格祖语，并支持层级超过一代的语谱', () => {
    const { project, lang } = fixture()
    const child = createLanguage({ name: 'Child', parentId: lang.id })
    const grandchild = createLanguage({ name: 'Grandchild', parentId: child.id })
    const cousin = createLanguage({ name: 'Sibling', parentId: lang.id })
    project.languages.push(child, grandchild, cousin)
    for (const l of [child, grandchild, cousin]) project.lexemes.push(createLexeme(l.id, l.name))
    const allowedLanguageIds = new Set(
      languageAncestors(project, grandchild.id)
        .slice(1)
        .map((l) => l.id)
    )
    const options = referenceOptions(project, {
      kind: 'lexeme',
      languageId: grandchild.id,
      allowedLanguageIds,
      glossLangs: ['zh'],
      typeName: (v) => v
    })
    expect(new Set(options.map((o) => o.languageId))).toEqual(new Set([lang.id, child.id]))
  })
  it('保留搜索词的原始拼写，不把正则或释义条件建成词头', () => {
    const form = (q: string) => formFromSearch(parseQuery(q, SEARCH_FIELDS.lexicon), 'word')
    expect(form('Jón')).toBe('Jón')
    expect(form('word=="Two Words"')).toBe('Two Words')
    expect(form('/^j/')).toBe('')
    expect(form('gloss=sun')).toBe('')
  })
})
