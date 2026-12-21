import { describe, it, expect } from 'vitest'
import { createLexeme, createProject, createSense, createMorpheme } from '$lib/core/factory'
import { createLexemeGraph } from '$lib/core/lexemeGraph'
import { ancestorsOf, compareContext, compareGroups, wordPath } from '$lib/core/compare'
import { createRecordClipboard, pasteRecordClipboard } from '$lib/core/recordClipboard'
import { dictionaryHtml, dictionaryMarkdown, collectEntries } from '$lib/export/dictionary'

function fixture() {
  const p = createProject({ name: 'Paths', template: 'blank', uiLocale: 'en', appVersion: '1.4.1' })
  const lang = p.languages[0]
  const a = createLexeme(lang.id, 'alpha'),
    b = createLexeme(lang.id, 'beta'),
    word = createLexeme(lang.id, 'bek'),
    other = createLexeme(lang.id, 'peer')
  const affix = createMorpheme(lang.id, 'suffix')
  affix.form = '-x'
  p.morphemes.push(affix)
  p.lexemes = [a, b, word, other]
  word.senses.push(createSense())
  word.senses[0].definition.zh = '白色'
  word.senses[1].definition.zh = '让'
  word.etymology = {
    type: 'inherited',
    sources: [{ kind: 'lexeme', id: a.id }],
    stages: [{ id: 'stage1', form: 'bei', type: '', notes: '' }],
    notes: '',
    senseIds: [word.senses[0].id]
  }
  word.alternativeEtymologies = [
    {
      type: 'derivation',
      sources: [
        { kind: 'lexeme', id: b.id },
        { kind: 'morpheme', id: affix.id }
      ],
      stages: [{ id: 'stage2', form: 'blek', type: '', notes: '' }],
      notes: '',
      senseIds: [word.senses[1].id]
    }
  ]
  other.etymology.sources = [{ kind: 'lexeme', id: b.id }]
  return { p, lang, a, b, word, other, affix }
}
describe('平行词源的关联模块', () => {
  it('图谱显示两条路径的来源和中间态，旧反向标记只消除同类别的镜像', () => {
    const { p, word, a, b } = fixture()
    word.relations = [
      { kind: 'derivation', lexemeId: b.id },
      { kind: 'inherited', lexemeId: b.id }
    ]
    const links = createLexemeGraph(p, ['zh']).linksOf('l:' + word.id)
    expect(links.filter((l) => l.edge.type === 'source').map((l) => l.node.lexemeId)).toEqual(
      expect.arrayContaining([a.id, b.id])
    )
    expect(
      links
        .filter((l) => l.edge.type === 'stage')
        .map((l) => l.node.label)
        .sort()
    ).toEqual(['bei', 'blek'])
    expect(links.filter((l) => l.edge.type === 'relation').map((l) => l.edge.label.value)).toEqual([
      'inherited'
    ])
  })
  it('对比沿目标词根所在的路径回溯，不把平行的另一条当成复合成分', () => {
    const { p, word, a, b, other, affix } = fixture()
    const ctx = compareContext(p, ['zh']),
      key = 'l:' + b.id
    expect(ancestorsOf(ctx, 'l:' + word.id).get(key)).toBe(1)
    expect(
      compareGroups(ctx, word)
        .find((g) => g.root.key === key)
        ?.lexemes.map((l) => l.id)
    ).toContain(other.id)
    const path = wordPath(ctx, word, key)
    expect(path.steps.map((s) => s.type)).toEqual(['derivation'])
    expect(path.components.map((c) => c.ref.id)).toEqual([affix.id])
    expect(wordPath(ctx, word, 'l:' + a.id).components).toEqual([])
  })
  it('同一组同源词经过不同词根时也保留两个对比入口', () => {
    const { p, word, other, a, b } = fixture()
    other.alternativeEtymologies = [
      { type: 'borrowed', sources: [{ kind: 'lexeme', id: a.id }], stages: [], notes: '' }
    ]
    expect(compareGroups(compareContext(p, ['zh']), word).map((g) => g.root.key)).toEqual(
      expect.arrayContaining(['l:' + a.id, 'l:' + b.id])
    )
  })
  it('导出标出各自义项并保留并行关系，没有前身的中间态也能展示', () => {
    const { p, lang, word } = fixture()
    const opt = {
      title: 'test',
      glossLangs: ['zh'],
      includeForms: false,
      includeEtymology: true,
      includeScript: false,
      includeNotes: false,
      groupByInitial: false
    }
    expect(collectEntries(p, lang, opt).find((e) => e.lexeme === word)?.etymology).toBe(
      '[1] alpha > bei / [2] beta + -x > blek'
    )
    word.etymology.sources = []
    word.alternativeEtymologies![0].sources = []
    for (const text of [dictionaryHtml(p, lang, opt), dictionaryMarkdown(p, lang, opt)])
      expect(text).toContain('[1] bei / [2] blek')
  })
  it('复制后所有路径的阶段、内部来源和义项都重映射，原记录保持不变', () => {
    const { p, lang, a, b, word, affix } = fixture()
    const before = JSON.stringify(word)
    const payload = createRecordClipboard(p, 'lexeme', [a.id, b.id, word.id], 'copy')!
    const result = pasteRecordClipboard(p, payload, lang.id)
    if (!result.ok) throw Error(result.reason)
    const copy = p.lexemes.find((l) => l.id === result.ids[2])!
    for (const [i, path] of [copy.etymology, ...copy.alternativeEtymologies!].entries()) {
      expect(path.senseIds).toEqual([copy.senses[i].id])
      expect(path.senseIds).not.toContain(word.senses[i].id)
      expect(path.sources[0]).toEqual({ kind: 'lexeme', id: result.ids[i] })
      expect(['stage1', 'stage2']).not.toContain(path.stages[0].id)
    }
    expect(copy.alternativeEtymologies![0].sources[1]).toEqual({ kind: 'morpheme', id: affix.id })
    expect(JSON.stringify(word)).toBe(before)
  })
})
