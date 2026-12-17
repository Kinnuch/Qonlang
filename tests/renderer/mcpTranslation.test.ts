/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest'
import { createLanguage, createLexeme, createMorpheme, createProject } from '$lib/core/factory'
import type { Project } from '$lib/core/model'
import type { McpContext } from '$lib/mcp/tools'
import { translationTools } from '$lib/mcp/translationTools'

const [tool] = translationTools()
function fixture(): {
  p: Project
  ctx: McpContext
  id: string
  word: string
  other: string
  marker: string
  call: (args: Record<string, unknown>) => any
} {
  const p = createProject({ name: '译文', template: 'blank', appVersion: 'test', uiLocale: 'zh' })
  const id = p.languages[0].id
  const other = createLanguage({ name: '副本', abbr: 'x' })
  p.languages.push(other)
  const a = createLexeme(id, 'omi'),
    b = createLexeme(id, 'tala')
  a.senses[0].definition = { zh: '门', en: 'door' }
  b.senses[0].definition = { zh: '水', en: 'water' }
  const suffix = createMorpheme(id, 'suffix')
  suffix.form = '-i'
  suffix.gloss = 'PL'
  suffix.meaning = { zh: '群' }
  p.lexemes = [a, b, createLexeme(other.id, 'omi')]
  p.morphemes = [suffix]
  const ctx: McpContext = {
    project: () => p,
    edit: vi.fn(() => {
      throw Error('意外写入')
    }),
    currentLanguageId: () => id
  }
  return {
    p,
    ctx,
    id,
    word: a.id,
    other: b.id,
    marker: 'm:' + suffix.id,
    call: (args) => tool.run(args, ctx)
  }
}

describe('translation_workbench', () => {
  it('只在草稿上自动拼接、附着、排版及钉选分析，最终工程不变', () => {
    const { p, ctx, call, word, marker } = fixture()
    const snapshot = JSON.stringify(p)
    ctx.project = () => new Proxy(p, {})
    expect(tool.name).toBe('translation_workbench')
    expect(tool.write).toBeFalsy()
    const r = call({ translation: '门群，水。' })
    expect(r.text).toBe('Omii, tala.')
    expect(r.words[0]).toMatchObject({ lexemeId: word, markerKeys: [marker] })
    expect(r.focus.markers.items[0]).toMatchObject({ key: marker, mode: 'suffix', selected: true })
    expect(r.analysis.items[0]).toMatchObject({ pinned: true, selected: { lexemeId: word } })
    expect(r.gaps.total).toBe(0)
    expect(r.needsReview).toBe(true)
    expect(JSON.stringify(p)).toBe(snapshot)
    expect(ctx.edit).not.toHaveBeenCalled()
  })
  it('区分同形词的重复位置，候选可以分页并重排，空 words 只查询', () => {
    const { call, other, marker } = fixture()
    const translation = '门门水'
    const r = call({ translation, limit: 2, words: [] })
    expect(r.text).toBe('')
    expect(r.candidates.nextOffset).toBe(2)
    const [a, b] = r.candidates.items
    expect(a.id).not.toBe(b.id)
    expect(call({ translation, offset: 2 }).candidates.items[0].lexemeId).toBe(other)
    const manual = call({
      translation,
      kind: 'phrase',
      words: [{ lexemeId: other, markerKeys: [marker] }, { candidateId: b.id }]
    })
    expect(manual.text).toBe('talai omi')
    expect(manual.automatic).toBe(false)
    expect(() =>
      call({ translation, words: [{ candidateId: a.id }, { candidateId: a.id }] })
    ).toThrow(/重复/)
  })
  it('无命中时不补写译文，含模糊匹配时须明确挑选', () => {
    const { call } = fixture()
    const r = call({ translation: 'watter', glossLanguage: 'en' })
    expect(r.candidates.items[0].approximate.kind).toBe('typo')
    expect(r.text).toBe('')
    expect(
      call({
        translation: 'watter',
        glossLanguage: 'en',
        words: [{ candidateId: r.candidates.items[0].id }]
      }).text
    ).toBe('Tala.')
    expect(call({ translation: 'unknown' })).toMatchObject({
      text: '',
      gaps: { items: [{ text: 'unknown' }] },
      candidates: { total: 0 }
    })
  })
  it('从已有构形选择形式键并使用实际生成结果', () => {
    const { p, word, call } = fixture()
    p.categories = [
      { id: 'cat', name: { zh: '类别' }, values: [{ id: 'x', name: { zh: '复数' }, abbr: 'PL' }] }
    ]
    p.paradigms = [
      {
        id: 'p',
        name: { zh: '测试' },
        dimensionIds: ['cat'],
        variants: [],
        disabledSlots: [],
        inheritsFrom: null,
        generators: {
          x: { kind: 'pipeline', stem: 'lemma', steps: [{ kind: 'suffix', id: 's', text: 'ka' }] }
        }
      }
    ]
    p.lexemes[0].paradigmId = 'p'
    const slot = call({ translation: '门' }).focus.slots.items[0]
    expect(slot.paradigmId).toBe('p')
    const r = call({ translation: '门', words: [{ lexemeId: word, slotKey: slot.key }] })
    expect(r.words[0].form).toBe('omika')
  })
  it('逐字项目遵循分词选项，拒绝越界和跨语言的选择', () => {
    const { p, call, word, ctx } = fixture()
    p.settings.tokenizer = 'character'
    expect(call({ translation: '门水', kind: 'phrase' }).text).toBe('omitala')
    const invalid = [
      { words: [{ lexemeId: p.lexemes[2].id }] },
      { words: [{ lexemeId: word, slotKey: '不存在' }] },
      { words: [{ lexemeId: word, markerKeys: ['bad'] }] },
      { focusIndex: 4 },
      { words: [{}] },
      { limit: 100 }
    ]
    for (const options of invalid) expect(() => call({ translation: '门', ...options })).toThrow()
    ctx.currentLanguageId = () => null
    expect(() => call({ translation: '门' })).toThrow(/languageId/)
    expect(() => call({ translation: 'x'.repeat(2001) })).toThrow(/2000/)
    expect(ctx.edit).not.toHaveBeenCalled()
  })
})

it('独立成词的附着标记保留位置与语素身份', () => {
  const { p, id, call, word } = fixture()
  const marker = createMorpheme(id, 'clitic')
  marker.form = '=zu'
  marker.gloss = 'M'
  p.morphemes.push(marker)
  const result = call({
    translation: '门',
    kind: 'phrase',
    words: [{ lexemeId: word, markerKeys: ['m:' + marker.id] }]
  })
  expect(result.text).toBe('omi zu')
  expect(result.analysis.items[1]).toMatchObject({
    pinned: true,
    selected: { morphs: [{ morphemeId: marker.id }] }
  })
})
