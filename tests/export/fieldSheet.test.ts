import { describe, expect, it } from 'vitest'
import { createProject, createLanguage, createLexeme, createSentence } from '$lib/core/factory'
import type { Sentence } from '$lib/core/model'
import { collectFieldSheet, fieldExample, fieldWorkbook } from '$lib/export/fieldSheet'
import { spreadsheet } from '$lib/export/spreadsheet'

function fixture() {
  const p = createProject({ name: 'QA', template: 'blank', appVersion: '1.4.0', uiLocale: 'zh' })
  const language = createLanguage({ name: 'A' }),
    other = createLanguage({ name: 'B' })
  p.languages = [language, other]
  p.settings.glossLanguages = ['zh', 'en']
  const word = createLexeme(language.id, 'cat')
  word.senses[0].definition = { en: 'cat', zh: '猫，猫科动物' }
  word.pronunciations[language.orthographies[0].id] = { ipa: 'kæt', irregular: true }
  word.forms.plural = { surface: 'cats', derived: false, override: false, trace: [] }
  const blank = createLexeme(other.id, 'cat')
  p.lexemes = [word, blank]
  const sentence = (text: string, id = language.id): Sentence => ({ ...createSentence(id), text })
  const plain = sentence('Two CATS!'),
    second = sentence('A cat.'),
    foreign = sentence('A caterpillar.', other.id)
  p.sentences = [plain, second, foreign]
  return { p, word, blank, plain, second, foreign, language, sentence }
}

describe('田野调查速查表', () => {
  it('全工程按语言收词，优先基准 IPA，首个义项取简释，整词匹配屈折形', () => {
    const { p, word, plain } = fixture()
    const before = JSON.stringify(p)
    const sheet = collectFieldSheet(p)
    expect(sheet.words).toHaveLength(2)
    expect(sheet.words[0]).toMatchObject({
      id: word.id,
      language: 'A',
      spelling: 'cat',
      ipa: 'kæt',
      meaning: '猫',
      suggested: { id: plain.id }
    })
    expect(sheet.words[1]).toMatchObject({ language: 'B', ipa: '', meaning: '', suggested: null })
    expect(sheet.corpus).toHaveLength(3)
    expect(JSON.stringify(p)).toBe(before)
  })
  it('同形词不靠拼写猜测，未确认的同形候选不自动关联', () => {
    const { p, word, plain, second, language } = fixture()
    const homograph = createLexeme(language.id, 'cat')
    word.forms = {}
    p.lexemes.push(homograph)
    second.tokens = [
      {
        surface: 'cat',
        chosen: 0,
        analyses: [{ lexemeId: word.id, slot: null, morphs: [] }],
        confirmed: false
      }
    ]
    const result = () => collectFieldSheet(p).words.map((w) => w.suggested?.id ?? null)
    expect(result()).toEqual([null, null, null])
    second.tokens[0].confirmed = true
    expect(result()).toEqual([second.id, null, null])
    word.senses[0].examples = [plain.id]
    expect(result()).toEqual([plain.id, null, null])
  })
  it('已确认的语素绑定优先于表面匹配，不将已确认词形分配给别的词条', () => {
    const { p, word, plain, second, language } = fixture()
    const whole = createLexeme(language.id, 'cats')
    p.lexemes.push(whole)
    plain.tokens = [
      {
        surface: 'cats',
        confirmed: true,
        chosen: 0,
        analyses: [{ lexemeId: word.id, slot: null, morphs: [] }]
      }
    ]
    second.tokens = [
      {
        surface: 'other',
        confirmed: true,
        chosen: 0,
        analyses: [
          {
            lexemeId: null,
            slot: null,
            morphs: [{ form: 'cats', morphemeId: null, lexemeId: whole.id, gloss: '' }]
          }
        ]
      }
    ]
    const sheet = collectFieldSheet(p)
    expect(sheet.words[0].suggested?.id).toBe(plain.id)
    expect(sheet.words[1].suggested?.id).toBe(second.id)
  })
  it('可以手选、留空和还原；失效引用与其他语言不会串入', () => {
    const { p, word, plain, second, foreign } = fixture()
    const sheet = collectFieldSheet(p)
    const pick = (choice: string | null) =>
      fieldExample(sheet, sheet.words[0], new Map([[word.id, choice]]))?.id ?? null
    expect(pick(second.id)).toBe(second.id)
    expect(pick(null)).toBeNull()
    expect(pick('removed')).toBe(plain.id)
    expect(pick(foreign.id)).toBe(plain.id)
  })
  it('输出两张带冻结和筛选的表，并把公式样文本当作普通文字', () => {
    const { p, word, second } = fixture()
    word.lemma = '=1+2'
    second.text = '⟨甲 & 𐐷⟩ <a> "\u001c'
    const data = fieldWorkbook(collectFieldSheet(p), new Map([[word.id, second.id]]), {
      lexicon: '词库',
      corpus: '语料',
      language: '语言',
      word: '拼写',
      meaning: '释义',
      sentence: '例句',
      translation: '译文',
      source: '出处'
    })
    const text = Buffer.from(data).toString('utf8')
    expect(text.startsWith('PK')).toBe(true)
    expect(text).toContain('xl/worksheets/sheet2.xml')
    expect(text).toContain('name="词库"')
    expect(text).toContain('name="语料"')
    expect(text).toContain('state="frozen"')
    expect(text).toContain('autoFilter ref="A1:G3"')
    expect(text).toContain('autoFilter ref="A1:D4"')
    expect(text).toContain('>=1+2</t>')
    expect(text).not.toContain('<f>')
    expect(text.match(/⟨甲 &amp; 𐐷⟩ &lt;a&gt; &quot;�/gu)).toHaveLength(2)
  })
  it('自定义界面提供重复或非法表名时生成合法名称，过长文本拒绝静默截断', () => {
    const sheet = { headings: ['A'], name: 'x/y', widths: [24], rows: [['z']] }
    const text = Buffer.from(spreadsheet([sheet, sheet])).toString('utf8')
    expect(text).toContain('name="x y (2)"')
    expect(() => spreadsheet([{ ...sheet, rows: [['X'.repeat(32768)]] }])).toThrow(RangeError)
  })
})
