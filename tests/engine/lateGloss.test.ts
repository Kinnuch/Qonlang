import { describe, it, expect, vi } from 'vitest'
import {
  createProject,
  createLanguage,
  createLexeme,
  createSentence,
  createPhrase,
  createMorpheme,
  createRuleSet,
  newId
} from '$lib/core/factory'
import { PatchHistory } from '$lib/core/patchHistory'
import { parseProject } from '$lib/core/serialize'
import type { Project, Token } from '$lib/core/model'
import { analyzeSentence, glossIndexFor, wordCharsFor } from '$lib/engine/gloss'
import { glossHistory, refreshStoredGloss } from '$lib/engine/gloss/refresh'
const stage = (form: string) => ({ id: newId(), type: '', form, notes: '' })
const gloss = (t: Token) => t.analyses[t.chosen]?.morphs[0]?.gloss
const ref = (t: Token) => t.analyses[t.chosen]?.lexemeId
function setup(text = 'bei bek blek') {
  const root = createProject({
    name: 'test',
    template: 'blank',
    appVersion: 'test',
    uiLocale: 'zh'
  })
  const id = root.languages[0].id
  const raw = analyzeSentence(root, { ...createSentence(id), text })
  root.sentences.push(raw)
  root.phrasebook.push({ ...createPhrase(id), text, tokens: structuredClone(raw.tokens) })
  const onMutation = vi.fn()
  const h: PatchHistory<Project> = new PatchHistory(
    root,
    glossHistory(root, () => h.value, { onMutation })
  )
  const p = h.value
  const w = createLexeme(id, 'bek')
  w.senses[0].definition.zh = '白色'
  return { root, id, h, p, w, onMutation, s: p.sentences[0], phrase: p.phrasebook[0] }
}
describe('先有语料后建词条', () => {
  it('词条、中间态和释义分批写入，同一时间戳且已热缓存时也按最终内容更新，撤销重做一次生效', () => {
    const { p, id, h, w, s, phrase, onMutation } = setup()
    p.lexemes.push(w)
    h.commit()
    expect(s.tokens.map(gloss)).toEqual([undefined, '白色', undefined])
    const stamp = p.meta.updatedAt
    const first = glossIndexFor(p, id)
    const word = p.lexemes[0]
    word.etymology.stages.push(stage('b'))
    word.etymology.stages[0].form = 'bei'
    word.senses[0].definition.zh = '浅色'
    h.commit()
    expect(p.meta.updatedAt).toBe(stamp)
    expect(glossIndexFor(p, id)).not.toBe(first)
    for (const row of [s, phrase])
      expect(row.tokens!.map(gloss)).toEqual(['浅色', '浅色', undefined])
    const edited = h.serialize()
    expect(onMutation).toHaveBeenCalled()
    expect(h.undo()).toBe(true)
    expect(s.tokens.map(gloss)).toEqual([undefined, '白色', undefined])
    expect(phrase.tokens!.map(gloss)).toEqual([undefined, '白色', undefined])
    expect(h.redo()).toBe(true)
    expect(h.serialize()).toBe(edited)
    word.etymology.stages[0].form = 'blek'
    h.commit()
    expect(s.tokens.map(ref)).toEqual([undefined, w.id, w.id])
    expect(parseProject(h.serialize()).phrasebook[0].tokens!.map(ref)).toEqual([
      undefined,
      w.id,
      w.id
    ])
    word.etymology.stages.splice(0)
    h.commit()
    expect(s.tokens.map(ref)).toEqual([undefined, w.id, undefined])
  })
  it('不同词源的不同义项、同词重复出现和已有空分词', () => {
    const { p, id, h, w, s } = setup('bei bei blek')
    w.etymology.stages = [stage('bei')]
    w.etymology.senseIds = [w.senses[0].id]
    w.senses.push({ ...createLexeme(id).senses[0], definition: { zh: '让' } })
    w.alternativeEtymologies = [
      {
        type: 'unknown',
        stages: [stage('*blek')],
        notes: '',
        sources: [],
        senseIds: [w.senses[1].id]
      }
    ]
    p.sentences.push({ ...createSentence(id), text: 'blek' })
    p.lexemes.push(w)
    h.commit()
    expect(s.tokens.map(gloss)).toEqual(['白色', '白色', '让'])
    expect(p.sentences[1].tokens.map(gloss)).toEqual(['让'])
    p.lexemes[0].alternativeEtymologies![0].stages[0].form = 'blak'
    h.commit()
    expect(s.tokens.map(gloss)).toEqual(['白色', '白色', undefined])
  })
  it('更新词干、屈折形、词素以及正字法撇号等分词字符，并排除其它语言', () => {
    const { p, h, w, id, s } = setup("'bei beki baza bon")
    const second = createLanguage({ name: 'other', parentId: null })
    p.languages.push(second)
    p.sentences.push({
      ...createSentence(second.id),
      text: s.text,
      tokens: JSON.parse(JSON.stringify(s.tokens))
    })
    expect(wordCharsFor(p, id)).not.toContain("'")
    p.lexemes.push(w)
    h.commit()
    const word = p.lexemes[0]
    word.etymology.stages.push(stage("'bei"))
    word.stems.A = 'beki'
    word.forms.p = { surface: 'baza', override: true, derived: false, trace: [] }
    const m = createMorpheme(id)
    m.form = 'bon'
    m.gloss = '小'
    p.morphemes.push(m)
    h.commit()
    expect(s.tokens[0].surface).toBe("'bei")
    expect(s.tokens.map(ref)).toEqual([w.id, w.id, w.id, null])
    expect(s.tokens[3].analyses[0].morphs[0].morphemeId).toBe(m.id)
    expect(p.sentences[1].tokens.every((t) => !ref(t))).toBe(true)
    word.languageId = second.id
    h.commit()
    expect(s.tokens.every((t) => !ref(t))).toBe(true)
    expect(p.sentences[1].tokens.map(ref)).toEqual([w.id, w.id, w.id, undefined])
  })
  it('合并多词形式时不吞掉手填、已确认和外部句法，切分顺序变动时也保留原文', () => {
    const { p, h, w, s } = setup('ar bei. bek blek')
    w.etymology.stages.push(stage('ar bei'))
    w.stems.a = 'blek'
    s.tokens[2].confirmed = true
    const a = {
      lexemeId: null,
      slot: null,
      morphs: [{ form: 'blek', gloss: '手动', morphemeId: null }]
    }
    Object.assign(s.tokens[3], { customIdx: 0, analyses: [a] })
    p.lexemes.push(w)
    h.commit()
    expect(s.text).toBe('ar bei. bek blek')
    expect(s.tokens.map((t) => t.surface)).toEqual(['ar bei', 'bek', 'blek'])
    expect(s.tokens.map(gloss)).toEqual(['白色', undefined, '手动'])
    expect(s.tokens[1].confirmed).toBe(true)
    expect(s.tokens[2]).toHaveProperty('customIdx', 0)
    s.tokens[0].syntax = { head: 0, pos: 'N', relation: 'root' }
    p.lexemes[0].etymology.stages[0].form = 'different'
    h.commit()
    expect(s.tokens[0].syntax?.head).toBe(0)
  })
  it('旧工程补齐未识别词，优先于旧的自动猜测，不因重复检查产生写入', () => {
    const { p, w, s, phrase, root } = setup()
    w.etymology.stages.push(stage('bei'))
    root.lexemes.push(w)
    s.tokens[0].analyses = [
      {
        lexemeId: null,
        slot: null,
        guess: 'split',
        morphs: [{ form: 'bei', gloss: '错', morphemeId: null }]
      }
    ]
    expect(refreshStoredGloss(p, s)).toBe(true)
    expect(s.tokens.map(ref)).toEqual([w.id, w.id, undefined])
    expect(refreshStoredGloss(p, s)).toBe(false)
    p.meta.readOnly = true
    expect(refreshStoredGloss(p, phrase)).toBe(false)
    expect(phrase.tokens!.map(ref)).toEqual([undefined, undefined, undefined])
  })
  it('手选非首项、外部句法和未改动位置不改写；假如旧匹配只是拆词猜测则优先新整词', () => {
    const { p, h, w, s } = setup('bei bek bek blek')
    const a = {
      lexemeId: null,
      slot: null,
      morphs: [{ form: 'bek', gloss: '手写', morphemeId: null }]
    }
    s.tokens[0].analyses = [{ ...a, guess: 'split' }]
    s.tokens[1].analyses = [a, a]
    s.tokens[1].chosen = 1
    s.tokens[2].syntax = { pos: 'n', head: 0, relation: 'root' }
    const last = s.tokens[3]
    w.etymology.stages.push(stage('bei'))
    p.lexemes.push(w)
    h.commit()
    expect(s.tokens.map(gloss)).toEqual(['白色', '手写', undefined, undefined])
    expect(s.tokens[1].chosen).toBe(1)
    expect(s.tokens[2].syntax).toMatchObject({ head: 0 })
    expect(s.tokens[3]).toBe(last)
  })
  it('新词的音变链与随后修改的阶段规则均能补齐旧例句，末项不再相符时解除旧关联', () => {
    const { p, w, h, id, s } = setup('kada kaða')
    const old = createLanguage({ name: 'Old', parentId: null }),
      mid = createLanguage({ name: 'Mid', parentId: old.id })
    p.languages.push(old, mid)
    const rules = createRuleSet(
      'r',
      ['-* O', 't > d / a_a', '-* M', 'd > ð / a_a', '-* N'].join('\n')
    )
    rules.stageLanguages = { O: old.id, M: mid.id, N: id }
    p.ruleSets.push(rules)
    const source = createLexeme(old.id, 'kata')
    w.lemma = 'kaða'
    w.etymology.sources = [{ kind: 'lexeme', id: source.id }]
    p.lexemes.push(source, w)
    h.commit()
    expect(s.tokens.map(ref)).toEqual([w.id, w.id])
    p.lexemes[0].lemma = 'bata'
    h.commit()
    expect(s.tokens.map(ref)).toEqual([undefined, w.id])
    p.lexemes[0].lemma = 'kata'
    h.commit()
    expect(s.tokens.map(ref)).toEqual([w.id, w.id])
    p.ruleSets[0].text = rules.text.replace('d > ð', 'd > r')
    h.commit()
    expect(s.tokens.map(ref)).toEqual([undefined, w.id])
  })
})
