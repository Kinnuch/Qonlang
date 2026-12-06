import { describe, expect, it } from 'vitest'
import { createLexeme, createProject } from '$lib/core/factory'
import type { Paradigm } from '$lib/core/model'
import {
  orderedParadigmPos,
  paradigmLanguage,
  paradigmInLanguage,
  setParadigmLanguage,
  setParadigmGeneral,
  paradigmStemNames,
  setParadigmPosBound
} from '$lib/core/paradigmBindings'
import { ownParadigmIds } from '$lib/core/pos'
import { parseProject, serializeProject } from '$lib/core/serialize'
const createParadigm = (id: string): Paradigm => ({
  id,
  name: { zh: id },
  variants: [],
  dimensionIds: [],
  disabledSlots: [],
  generators: {},
  inheritsFrom: null
})

describe('构形测试台的词干', () => {
  it('uses the selected lexeme and its POS, leaving unrelated or renamed stems out', () => {
    const project = createProject({
      name: 'Stems',
      template: 'blank',
      uiLocale: 'zh',
      appVersion: '1.2.1'
    })
    const word = createLexeme(project.languages[0].id, 'word')
    const other = createLexeme(word.languageId, 'other')
    const pos = {
      id: 'p',
      name: {},
      abbr: 'P',
      paradigmId: null,
      stemSlots: [{ name: 'configured', notes: '' }]
    }
    project.posList = [pos]
    word.posId = pos.id
    word.stems = { 'strong (ABS.PL & ERG.PL)': 'x' }
    other.stems = { 'strong(ABS.PL)': 'y' }
    expect(paradigmStemNames(project, word, [pos], [word, other])).toEqual([
      'configured',
      'strong (ABS.PL & ERG.PL)'
    ])
    expect(paradigmStemNames(project, null, [pos], [word])).toEqual([
      'configured',
      'strong (ABS.PL & ERG.PL)'
    ])
  })
})

describe('构形绑定词类的列表顺序', () => {
  it('旧绑定置顶，之后保持实际勾选先后且不重排项目词类', () => {
    const project = createProject({
      name: 'Bindings',
      template: 'blank',
      uiLocale: 'zh',
      appVersion: '1.2.0'
    })
    const para = createParadigm('test')
    const positions = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      name: { zh: id },
      abbr: id,
      paradigmId: null
    }))
    project.posList = positions
    project.paradigms = [para]
    setParadigmPosBound(project, para, positions[2], true)
    setParadigmPosBound(project, para, positions[0], true)
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(project.posList.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd'])
    setParadigmPosBound(project, para, positions[2], false)
    setParadigmPosBound(project, para, positions[2], true)
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['a', 'c', 'b', 'd'])
    const saved = parseProject(serializeProject(project))
    expect(orderedParadigmPos(saved, saved.paradigms[0]).map((x) => x.id)).toEqual([
      'a',
      'c',
      'b',
      'd'
    ])
    expect(ownParadigmIds(positions[0])).toEqual([para.id])
  })
  it('忽略已失效或重复的顺序项，未配置的旧项目只沿原顺序排列已绑定项', () => {
    const project = createProject({
      name: 'Old',
      template: 'blank',
      uiLocale: 'zh',
      appVersion: '1.2.0'
    })
    const para = createParadigm('test')
    project.posList = ['a', 'b', 'c'].map((id) => ({
      id,
      name: {},
      abbr: id,
      paradigmId: id === 'b' ? null : para.id
    }))
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['a', 'c', 'b'])
    para.boundPosOrder = ['missing', 'c', 'c', 'b']
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('ordinary and all-word language scopes', () => {
  it('transfers the effective scope when toggled, without reviving historical unused metadata', () => {
    const p = createParadigm('scope')
    p.appliesToLanguageId = 'stale'
    expect(paradigmLanguage(p)).toBeNull()
    setParadigmGeneral(p, true)
    expect(p.appliesToLanguageId).toBeNull()
    setParadigmLanguage(p, 'A')
    expect(p.appliesToLanguageId).toBe('A')
    setParadigmGeneral(p, false)
    expect(p.languageId).toBe('A')
    expect(paradigmInLanguage(p, 'B')).toBe(false)
    setParadigmLanguage(p, 'B')
    setParadigmGeneral(p, true)
    expect(p.appliesToLanguageId).toBe('B')
    expect(p.languageId).toBeUndefined()
  })
  it('reads a legacy all-word scope and preserves it when converted to an ordinary paradigm', () => {
    const p = createParadigm('legacy')
    p.appliesToAll = true
    p.appliesToLanguageId = 'A'
    expect(paradigmLanguage(p)).toBe('A')
    setParadigmGeneral(p, false)
    expect(p.languageId).toBe('A')
    expect(paradigmInLanguage(p, 'A')).toBe(true)
    expect(paradigmInLanguage(p, 'B')).toBe(false)
  })
})
