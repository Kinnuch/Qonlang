import { describe, expect, it } from 'vitest'
import {
  pairSentenceLines,
  positionalTextLines,
  replacePositionalLine
} from '$lib/importers/pairedSentenceLines'
import { createProject, createSentence } from '$lib/core/factory'
import { importSentenceRecords } from '$lib/importers/corpusIO'

describe('按物理行配对原文和译文', () => {
  it('中间空译文留在原行，文件结尾换行不多造记录', () => {
    const result = pairSentenceLines('a\r\nb\r\nc\r\n', '甲\r\n\r\n丙\r\n', 'zh')
    expect(result.records).toEqual([
      { text: 'a', 'tr:zh': '甲' },
      { text: 'b' },
      { text: 'c', 'tr:zh': '丙' }
    ])
    expect(result.emptyTranslations).toBe(1)
    expect(result.orphanTranslations).toBe(0)
  })
  it('保留空原文的行号，明确列出没有原文的译文', () => {
    const r = pairSentenceLines('a\n\nc', '甲\n乙\n丙\n丁', 'en')
    expect(r.rows.map((row) => [row.line, row.text, row.translation])).toEqual([
      [1, 'a', '甲'],
      [2, '', '乙'],
      [3, 'c', '丙'],
      [4, '', '丁']
    ])
    expect(r.orphanTranslations).toBe(2)
  })
  it('译文不足时保留所有原文，空文件和各种换行都可预测', () => {
    expect(pairSentenceLines('a\nb\nc', '甲', 'zh').records).toEqual([
      { text: 'a', 'tr:zh': '甲' },
      { text: 'b' },
      { text: 'c' }
    ])
    expect(positionalTextLines('\uFEFFa\rb\u2028\u2029c\n')).toEqual(['a', 'b', '', 'c'])
    expect(pairSentenceLines('', '', 'zh').rows).toEqual([])
  })
  it('可在配对表补行、清空、修正，而不移动别的译文', () => {
    const text = replacePositionalLine('甲\n\n丙', 1, '乙')
    expect(positionalTextLines(text)).toEqual(['甲', '乙', '丙'])
    expect(positionalTextLines(replacePositionalLine(text, 1, ''))).toEqual(['甲', '', '丙'])
    expect(positionalTextLines(replacePositionalLine('甲', 2, ''))).toEqual(['甲', '', ''])
  })
  it('语言键支持带后缀代码，无效代码不构造危险字段', () => {
    expect(pairSentenceLines('a', 'A', 'zh-Hant').records[0]['tr:zh-Hant']).toBe('A')
    expect(pairSentenceLines('a', 'A', 'x-notes').validLanguage).toBe(true)
    expect(pairSentenceLines('a', 'A', '自定语言', ['自定语言']).validLanguage).toBe(true)
    expect(pairSentenceLines('a', 'A', 'constructor', ['constructor']).validLanguage).toBe(false)
    expect(pairSentenceLines('a', 'A', '__proto__', ['__proto__']).validLanguage).toBe(false)
    const invalid = pairSentenceLines('a', 'A', '__proto__')
    expect(invalid.validLanguage).toBe(false)
    expect(invalid.records).toEqual([{ text: 'a' }])
  })
  it('确认后的现有导入器保持译文和去重语义', () => {
    const p = createProject({
        name: 'Pair QA',
        template: 'blank',
        uiLocale: 'zh',
        appVersion: '1.1.3'
      }),
      id = p.languages[0].id
    const existing = createSentence(id)
    existing.text = 'old'
    p.sentences.push(existing)
    const records = pairSentenceLines('new\nold\nlast', '新\n旧\n末', 'zh').records
    const result = importSentenceRecords(p, id, records)
    expect(result.created).toBe(2)
    expect(p.sentences.find((s) => s.text === 'last')?.translation.zh).toBe('末')
    expect(existing.translation).toEqual({})
  })
})
