import { describe, it, expect } from 'vitest'
import {
  createProject,
  createLanguage,
  createLexeme,
  createRuleSet,
  createDoc,
  createSentence,
  createPhrase,
  newId
} from '$lib/core/factory'
import { applyEtymologyMerge, planEtymologyMerge, etymologyPaths } from '$lib/core/etymologyPaths'
import {
  parseProject,
  serializeProject,
  projectFromFolder,
  projectToFolder
} from '$lib/core/serialize'
import { remapMergedReferences } from '$lib/core/mergeReferences'
import { removeLexemeSense, restoreLexemeSense } from '$lib/core/recordOrder'
import { analyzeToken, analyzeSentence, buildIndex } from '$lib/engine/gloss'
import { formatDocEmbed } from '$lib/core/docEmbeds'

function fixture() {
  const p = createProject({ name: 'test', template: 'blank', appVersion: '1.4.1', uiLocale: 'zh' })
  const lang = createLanguage({ name: 'Test', parentId: null })
  p.languages = [lang]
  p.settings.defaultLanguageId = lang.id
  const word = (stage: string, zh: string) => {
    const w = createLexeme(lang.id, 'bek')
    w.etymology.stages = [{ id: newId(), form: stage, type: '', notes: '' }]
    w.senses[0].definition = { zh }
    return w
  }
  const a = word('bei', '白色'),
    b = word('blek', '让')
  p.lexemes = [a, b]
  function merge() {
    const { paths } = planEtymologyMerge([a, b])
    a.senses.push(...b.senses)
    p.lexemes.splice(1, 1)
    applyEtymologyMerge(a, paths)
    remapMergedReferences(p, a, [b])
  }
  return { p, lang, a, b, merge }
}
describe('合并同形词的平行词源', () => {
  it('对照无副作用，保存为单文件和文件夹后仍各自对应原义项', () => {
    const { p, lang, a, b, merge } = fixture()
    const before = serializeProject(p)
    const preview = planEtymologyMerge([a, b])
    expect(preview.differentStages).toBe(true)
    expect(preview.paths).toHaveLength(2)
    expect(serializeProject(p)).toBe(before)
    merge()
    for (const project of [
      p,
      parseProject(serializeProject(p)),
      projectFromFolder(projectToFolder(p))
    ]) {
      const word = project.lexemes[0]
      expect(etymologyPaths(word).map((x) => x.stages.map((s) => s.form))).toEqual([
        ['bei'],
        ['blek']
      ])
      word.senses.reverse()
      const row = analyzeSentence(project, { ...createSentence(lang.id), text: 'Bei blek bek' })
      const glosses = row.tokens.map((t) =>
        t.analyses.filter((a) => a.lexemeId === word.id).map((a) => a.morphs[0].gloss)
      )
      expect(glosses).toEqual([['白色'], ['让'], ['让', '白色']])
      row.tokens[0].confirmed = true
      project.sentences.push(row)
      const idx = buildIndex(project, lang.id)
      expect(analyzeToken(idx, 'Bei', []).map((a) => a.morphs[0].gloss)).toEqual(['白色'])
    }
  })
  it('同路径忽略临时编号、规范化拼写，保留双方备注，不吞掉不同来源和阶段', () => {
    const { a, b } = fixture()
    const left = a.etymology.stages[0],
      right = b.etymology.stages[0]
    left.form = 'ɡé'
    right.form = 'ge\u0301 '
    left.notes = '甲'
    right.notes = '乙'
    a.etymology.notes = '来源一'
    b.etymology.notes = '来源二'
    const { paths, differentStages } = planEtymologyMerge([a, b])
    expect(paths).toHaveLength(1)
    expect(paths[0].notes).toBe('来源一\n来源二')
    expect(paths[0].stages[0].notes).toBe('甲\n乙')
    expect(differentStages).toBe(false)
    right.stage = '中期'
    expect(planEtymologyMerge([a, b]).differentStages).toBe(true)
    delete right.stage
    b.etymology.sources = [{ kind: 'external', language: 'Old', form: '*pa', meaning: '' }]
    expect(planEtymologyMerge([a, b]).paths).toHaveLength(2)
    expect(a.etymology.notes).toBe('来源一')
  })
  it('删除和恢复义项时管理关联，不用另一条路径的释义冒充原来的释义', () => {
    const { p, lang, a, merge } = fixture()
    merge()
    const removed = removeLexemeSense(p, a, a.senses[1].id)!
    const lookup = () =>
      analyzeToken(buildIndex(p, lang.id), 'blek', []).map((x) => x.morphs[0].gloss)
    expect(a.alternativeEtymologies![0].senseIds).toEqual([])
    expect(lookup()).toEqual(['bek'])
    expect(planEtymologyMerge([a]).paths[1].senseIds).toEqual([])
    expect(restoreLexemeSense(p, removed)).toBe(true)
    expect(lookup()).toEqual(['让'])
  })
  it('重连原有的例句、短语、来源和文档引用，保留代码示例，不产生自引用', () => {
    const { p, lang, a, b, merge } = fixture()
    const other = createLexeme(lang.id, 'beka')
    other.etymology.sources = [{ kind: 'lexeme', id: b.id }]
    p.lexemes.push(other)
    a.etymology.sources = [{ kind: 'lexeme', id: b.id }]
    const row = analyzeSentence(p, { ...createSentence(lang.id), text: 'blek' })
    row.tokens[0].confirmed = true
    row.tokens[0].analyses[0].morphs[0].lexemeId = b.id
    p.sentences.push(row)
    const phrase = { ...createPhrase(lang.id), text: 'blek', tokens: structuredClone(row.tokens) }
    p.phrasebook.push(phrase)
    const doc = createDoc(lang.id)
    const old = formatDocEmbed('lexeme', b.id)
    doc.markdown = old + ' `' + old + '`'
    p.docs.push(doc)
    merge()
    for (const record of [row, phrase])
      expect(record.tokens[0]).toMatchObject({
        confirmed: true,
        analyses: [{ lexemeId: a.id, morphs: [{ gloss: '让', lexemeId: a.id }] }]
      })
    expect(doc.markdown).toEqual(formatDocEmbed('lexeme', a.id) + ' `' + old + '`')
    expect(other.etymology.sources[0]).toMatchObject({ kind: 'lexeme', id: a.id })
    expect(a.etymology.sources[0]).toMatchObject({ kind: 'external', form: 'bek', meaning: '让' })
  })
  it('兼容只写了形式的旧中间态', () => {
    const { p } = fixture()
    const text = serializeProject(p)
    const raw = JSON.parse(text)
    raw.lexemes[0].etymology.stages = [{ form: 'bei' }]
    const loaded = parseProject(JSON.stringify(raw))
    expect(planEtymologyMerge(loaded.lexemes).differentStages).toBe(true)
    expect(loaded.lexemes[0].etymology.stages[0]).toMatchObject({
      form: 'bei',
      type: '',
      notes: ''
    })
  })
})
describe('语料与短语的中间形式索引', () => {
  it('识别星号、异写与多词中间态，保留同名现代词优先级并隔离语言', () => {
    const { p, lang, a } = fixture()
    a.etymology.stages[0].form = '*bei/bei ka, bej'
    const current = createLexeme(lang.id, 'bei')
    const other = createLanguage({ name: 'Other', parentId: null })
    p.languages.push(other)
    p.lexemes.push(current)
    const row = analyzeSentence(p, { ...createSentence(lang.id), text: 'Bei ka bej bei' })
    expect(row.tokens.map((t) => t.surface)).toEqual(['Bei ka', 'bej', 'bei'])
    expect(row.tokens.map((t) => t.analyses[0]?.lexemeId)).toEqual([a.id, a.id, current.id])
    expect(row.tokens[2].analyses.some((x) => x.lexemeId === a.id)).toBe(true)
    expect(analyzeToken(buildIndex(p, other.id), 'bej', [])).toEqual([])
  })
  it('仅收录完整且推到词头的历史链，跳过未绑定和末项不符的试算', () => {
    const { p, lang, a } = fixture()
    const old = createLanguage({ name: 'Old', parentId: null })
    const mid = createLanguage({ name: 'Mid', parentId: old.id })
    p.languages.push(old, mid)
    const rs = createRuleSet(
      '历史',
      ['-* OX', 't > d / a_a', '-* MX', 'd > ð / a_a', '-* X'].join('\n')
    )
    rs.stageLanguages = { OX: old.id, MX: mid.id, X: lang.id }
    p.ruleSets.push(rs)
    const origin = createLexeme(old.id, 'kata')
    p.lexemes.push(origin)
    a.lemma = 'kaða'
    a.etymology.sources = [{ kind: 'lexeme', id: origin.id }]
    a.etymology.stages = []
    const hits = () => analyzeToken(buildIndex(p, lang.id), 'kada', []).map((x) => x.lexemeId)
    expect(hits()).toEqual([a.id])
    a.lemma = 'mismatch'
    expect(hits()).toEqual([])
    a.lemma = 'kaða'
    rs.stageLanguages.MX = null
    expect(hits()).toEqual([])
  })
})
