import { describe, expect, it } from 'vitest'
import { createProject, createSentence } from '$lib/core/factory'
import {
  renderSentenceBatch,
  sentenceFileName,
  sentenceExtensions
} from '$lib/export/sentenceBatch'
import { zipFiles } from '$lib/export/zip'
import { interlinear, toLatex, toHtml, toLeipzig, toMarkdown } from '$lib/engine/gloss'
import { sentencesToText } from '$lib/importers/corpusIO'

function fixture() {
  const p = createProject({
    name: 'Export',
    template: 'blank',
    appVersion: '1.4.0',
    uiLocale: 'zh'
  })
  p.settings.glossLanguages = ['zh', 'en']
  for (const text of ['alpha', 'beta']) {
    const s = createSentence(p.languages[0].id)
    s.text = text
    s.translation = { en: 'EN-' + text, zh: 'ZH-' + text }
    s.tokens = [
      {
        surface: text,
        chosen: 0,
        confirmed: true,
        analyses: [
          {
            lexemeId: null,
            slot: null,
            morphs: [{ form: text, gloss: text.toUpperCase(), morphemeId: null }]
          }
        ]
      }
    ]
    p.sentences.push(s)
  }
  return p
}

/** 从 ZIP 目录查找每个条目，独立核对本地头和 UTF-8 文件名。 */
function unzip(bytes: Uint8Array): Map<string, Buffer> {
  const src = Buffer.from(bytes)
  const end = src.length - 22
  expect(src.readUInt32LE(end)).toBe(0x06054b50)
  const count = src.readUInt16LE(end + 10)
  let cursor = src.readUInt32LE(end + 16)
  expect(cursor + src.readUInt32LE(end + 12)).toBe(end)
  const files = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    expect(src.readUInt32LE(cursor)).toBe(0x02014b50)
    const offset = src.readUInt32LE(cursor + 42)
    const size = src.readUInt32LE(cursor + 24)
    const length = src.readUInt16LE(cursor + 28)
    const name = src.toString('utf8', cursor + 46, cursor + 46 + length)
    expect(src.readUInt32LE(offset)).toBe(0x04034b50)
    expect(src.readUInt16LE(offset + 6)).toBe(0x800)
    expect(src.readUInt16LE(offset + 8)).toBe(0)
    expect(src.readUInt32LE(offset + 14)).toBe(src.readUInt32LE(cursor + 16))
    expect(src.readUInt32LE(offset + 18)).toBe(size)
    expect(src.toString('utf8', offset + 30, offset + 30 + length)).toBe(name)
    const start = offset + 30 + length
    files.set(name, src.subarray(start, start + size))
    cursor += 46 + length
  }
  expect(cursor).toBe(end)
  expect(files.size).toBe(count)
  return files
}

describe('逐例与合并导出', () => {
  const render = { leipzig: toLeipzig, markdown: toMarkdown, html: toHtml, latex: toLatex }
  it.each(['leipzig', 'markdown', 'html', 'latex'] as const)(
    '%s 沿用单句内容，合并留空行，分开导出不混入其他例句',
    (format) => {
      const p = fixture()
      const before = JSON.stringify(p)
      const entries = [...p.sentences].reverse()
      const parts = entries.map((s) => render[format](interlinear(p, s, 'en'), p))
      const combined = renderSentenceBatch(p, entries, format, 'combined', 'en')
      if (!('text' in combined)) throw Error('text expected')
      expect(combined.extension).toBe(sentenceExtensions[format])
      expect(combined.text).toContain(parts.join('\n\n'))
      expect(sentencesToText(p, entries, format, 'en')).toBe(parts.join('\n\n'))
      if (format === 'latex') {
        expect(combined.text.match(/\\begin\{document\}/g)).toHaveLength(1)
        expect(combined.text.match(/\\begin\{exe\}/g)).toHaveLength(2)
      }
      if (format === 'html') {
        expect(combined.text.match(/<html>/g)).toHaveLength(1)
        expect(combined.text).toContain('.gloss+.gloss')
      }
      const split = renderSentenceBatch(p, entries, format, 'separate', 'en')
      if (!('data' in split)) throw Error('ZIP expected')
      const files = unzip(split.data)
      expect([...files.keys()]).toEqual([
        '001-beta.' + combined.extension,
        '002-alpha.' + combined.extension
      ])
      for (const [i, buf] of [...files.values()].entries()) {
        expect(buf.toString()).toContain(parts[i])
        expect(buf.toString()).not.toContain(parts[1 - i])
        if (format === 'latex') expect(buf.toString()).toContain('\\end{document}')
        if (format === 'html') expect(buf.toString()).toContain('</html>')
      }
      expect(JSON.stringify(p)).toBe(before)
    }
  )
  it('未分析例句保留原文，导出不改动分析，LaTeX 内的命令按文字处理', () => {
    const p = fixture(),
      s = p.sentences[0]
    s.tokens = []
    s.text = 'foo bar'
    s.translation.zh = '甲\\input{x}%~^'
    expect(sentencesToText(p, [s], 'leipzig')).toMatch(/foo\s+bar/)
    const tex = sentencesToText(p, [s], 'latex')
    expect(tex).toContain('\\textbackslash{}input\\{x\\}\\%')
    expect(tex).not.toContain('\\input{x}')
    expect(s.tokens).toHaveLength(0)
  })
  it.each(['json', 'csv'] as const)('%s 分文件均保留结构', (format) => {
    const p = fixture()
    const split = renderSentenceBatch(p, p.sentences, format, 'separate')
    if (!('data' in split)) throw Error('ZIP expected')
    for (const buf of unzip(split.data).values()) {
      if (format === 'json') expect(JSON.parse(buf.toString()).sentences).toHaveLength(1)
      else expect(buf.toString()).toContain('text,translation:zh,translation:en')
    }
  })
  it('重名、设备名、路径分隔符和超长字符均生成安全的独立文件名', () => {
    expect(sentenceFileName(0, 1000, 'CON', 'txt')).toBe('0001-CON.txt')
    expect(sentenceFileName(4, 12, 'a/b:c    d.', 'tex')).toBe('005-a b c d.tex')
    expect(sentenceFileName(0, 9, '😀'.repeat(90), 'md')).toBe('001-' + '😀'.repeat(48) + '.md')
    expect(sentenceFileName(1, 2, '../\\', 'txt')).toBe('002.txt')
  })
})
describe('通用 ZIP 封装', () => {
  it('UTF-8 路径与二进制文件的 CRC、原始数据及偏移均有效', () => {
    const bytes = zipFiles({
      '演示/测试.txt': '123456789',
      'raw.bin': Uint8Array.from([0xff, 0, 1])
    })
    expect(Buffer.from(bytes).readUInt32LE(14)).toBe(0xcbf43926)
    const files = unzip(bytes)
    expect(files.get('演示/测试.txt')!.toString()).toBe('123456789')
    expect([...files.get('raw.bin')!]).toEqual([255, 0, 1])
  })
  it.each(['../x', '/abs', './data', 'dir//sub', 'C:\\x', 'A:a', 'a\u0000b', 'a'.repeat(65536)])(
    '拒绝不安全或超长文件名 %#',
    (name) => {
      expect(() => zipFiles({ [name]: 'bad' })).toThrow(RangeError)
    }
  )
})
