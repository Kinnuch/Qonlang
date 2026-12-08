import { describe, it, expect } from 'vitest'
import {
  createCustomField,
  createLexeme,
  createProject,
  createScript,
  createSentence
} from '$lib/core/factory'
import {
  scriptSpacing,
  hasScriptClusterSpacing,
  scriptClusterGap,
  setScriptKerning,
  projectReadingHeight
} from '$lib/script/spacing'
import {
  parseProject,
  serializeProject,
  projectToFolder,
  projectFromFolder
} from '$lib/core/serialize'
import { textScript, sentenceScriptText } from '$lib/script/lexiconScript'
import { analyzeSentence } from '$lib/engine/gloss'
describe('自造文字的空格展示', () => {
  it('默认保留所有字符，仅明确false移除间隔空白并保留换行和连接控制', () => {
    const p = createProject({ name: 'x', template: 'blank', appVersion: '1.1.0', uiLocale: 'zh' }),
      input = '木 水\t火\u3000土\n山\r\n河\u200d海'
    expect(scriptSpacing(p, input)).toBe(input)
    p.settings.scriptShowSpaces = false
    expect(scriptSpacing(p, input)).toBe('木水火土\n山\r\n河\u200d海')
  })
  it('映射后再去空格，原拼写与实际分词、确认分析和词条不变', () => {
    const p = createProject({ name: 'x', template: 'blank', appVersion: '1.1.0', uiLocale: 'zh' }),
      l = p.languages[0],
      sc = createScript('QA')
    sc.glyphs = [
      { id: 'g', char: '木', value: 'grof', name: '', category: 'glyph', notes: '' },
      { id: 'u', char: '水', value: 'ue', name: '', category: 'glyph', notes: '' }
    ]
    l.scripts = [sc]
    for (const form of ['grof', 'ue']) {
      const lex = createLexeme(l.id, form)
      lex.senses[0].definition.zh = form
      p.lexemes.push(lex)
    }
    const s = createSentence(l.id)
    s.text = 'grof ue'
    p.sentences.push(s)
    analyzeSentence(p, s)
    const original = JSON.stringify({ text: s.text, tokens: s.tokens, lexemes: p.lexemes })
    expect(sentenceScriptText(p, l, sc, s)).toBe('木 水')
    p.settings.scriptShowSpaces = false
    expect(sentenceScriptText(p, l, sc, s)).toBe('木水')
    expect(textScript(p, l, sc, 'grof  ue')).toBe('木水')
    expect(JSON.stringify({ text: s.text, tokens: s.tokens, lexemes: p.lexemes })).toBe(original)
    p.settings.scriptShowSpaces = true
    expect(sentenceScriptText(p, l, sc, s)).toBe('木 水')
  })
  it('逐词自定义字段与手填覆盖也只改变输出展示', () => {
    const p = createProject({ name: 'x', template: 'blank', appVersion: '1.1.0', uiLocale: 'zh' }),
      l = p.languages[0],
      field = createCustomField({ zh: '字码' }),
      sc = createScript('QA')
    p.customFields.push(field)
    sc.from = 'custom:' + field.id
    sc.glyphs = [
      { id: 'a', char: '日', value: 'aa', name: '', category: 'glyph', notes: '' },
      { id: 'b', char: '月', value: 'bb', name: '', category: 'glyph', notes: '' }
    ]
    const lex = createLexeme(l.id, 'demo')
    lex.custom = { [field.id]: 'aa bb' }
    p.lexemes.push(lex)
    p.settings.scriptShowSpaces = false
    expect(textScript(p, l, sc, 'demo demo')).toBe('日月日月')
    const s = createSentence(l.id)
    s.text = 'demo'
    s.scriptForms[sc.id] = 'aa bb'
    expect(sentenceScriptText(p, l, sc, s)).toBe('日月')
    expect(s.scriptForms[sc.id]).toBe('aa bb')
    expect(lex.custom[field.id]).toBe('aa bb')
  })
})

describe('每套文字的排版参数', () => {
  it('旧工程沿用原字距，字对按阅读顺序修正普通字距，换行处不插入间距', () => {
    const s = createScript('spacing')
    expect(hasScriptClusterSpacing(s)).toBe(false)
    expect(scriptClusterGap(s, 'A', 'V')).toBe(0)
    s.letterSpacing = 0.2
    setScriptKerning(s, 'A', 'V', -0.08)
    expect(scriptClusterGap(s, 'A', 'V')).toBeCloseTo(0.12)
    expect(scriptClusterGap(s, 'V', 'A')).toBeCloseTo(0.2)
    expect(scriptClusterGap(s, 'A', '\n')).toBe(0)
    expect(scriptClusterGap(s, '', 'V')).toBe(0)
  })
  it('重复录入更新同一字对，兼容等价 Unicode 形式，可以删除', () => {
    const s = createScript('spacing')
    setScriptKerning(s, 'é', '𐠀', -0.1)
    setScriptKerning(s, 'e\u0301', '𐠀', 0.15)
    expect(s.kerningPairs).toHaveLength(1)
    expect(scriptClusterGap(s, 'e\u0301', '𐠀')).toBe(0.15)
    setScriptKerning(s, 'é', '𐠀', 0)
    expect(hasScriptClusterSpacing(s)).toBe(false)
    expect(s.kerningPairs).toBeUndefined()
  })
  it('两种工程存储均保留设置，非法数据沿用默认排版', () => {
    const p = createProject({
      name: 'spacing',
      template: 'blank',
      appVersion: '1.2.2',
      uiLocale: 'zh'
    })
    const sc = createScript('spacing')
    sc.letterSpacing = 0.12
    setScriptKerning(sc, '甲', '乙', -0.2)
    p.languages[0].scripts = [sc]
    p.settings.readingLineHeight = 1.85
    for (const saved of [
      parseProject(serializeProject(p)),
      projectFromFolder(projectToFolder(p))
    ]) {
      expect(saved.settings.readingLineHeight).toBe(1.85)
      expect(scriptClusterGap(saved.languages[0].scripts[0], '甲', '乙')).toBeCloseTo(-0.08)
    }
    expect(hasScriptClusterSpacing({ letterSpacing: Infinity })).toBe(false)
    expect(projectReadingHeight(0)).toBeUndefined()
    expect(projectReadingHeight(NaN)).toBeUndefined()
    expect(projectReadingHeight(undefined)).toBeUndefined()
  })
})
