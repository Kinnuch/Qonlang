import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createLanguage,
  createLexeme,
  createMorpheme,
  createProject,
  createRuleSet,
  createScript,
  createSentence
} from '$lib/core/factory'
import type { Project, Token } from '$lib/core/model'
import { parseProject } from '$lib/core/serialize'
import { checkAnalysisBudget, projectIssues, validateRecord } from '$lib/mcp/recordChecks'
import { applyChanges } from '$lib/mcp/recordChanges'
import { collection } from '$lib/mcp/collections'

function fixture() {
  const p = createProject({
    name: 'MCP 完整性',
    template: 'blank',
    uiLocale: 'zh',
    appVersion: 'test'
  })
  const a = p.languages[0],
    b = createLanguage({ name: 'B' })
  p.languages.push(b)
  const word = createLexeme(a.id, 'fa'),
    morph = createMorpheme(b.id)
  morph.form = 'b'
  p.lexemes.push(word)
  p.morphemes.push(morph)
  const script = createScript('一')
  a.scripts.push(script)
  const edit = vi.fn((fn: (p: Project) => void) => fn(p))
  const ctx = { project: () => p, currentLanguageId: () => a.id, edit }
  const update = (collection: string, id: string, data: unknown) =>
    applyChanges(ctx, { operations: [{ action: 'update', collection, id, data }] }, true)
  return { p, a, b, word, morph, script, edit, update, ctx }
}
const all = (p: Project) => [...projectIssues(p)].join('\n')

describe('MCP 记录完整性与计算边界', () => {
  it.each(['Aelith', 'Tsahun'])('示例工程可用于后续编辑 %s', (name) => {
    const p = parseProject(
      readFileSync(join(__dirname, '..', '..', 'examples', name + '.laim.json'), 'utf8')
    )
    expect([...projectIssues(p)]).toEqual([])
  })
  it('拒绝跨语言的阶段、正字法、文字和构形，沿用词类默认时仍检查变体', () => {
    const { p, a, b, word, script } = fixture()
    const rs = createRuleSet('变化', '-* 甲')
    p.ruleSets = [rs]
    b.stages = [{ id: 'otherStage', name: '乙', abbr: '', notes: '' }]
    rs.stageLanguages = { 甲: a.id }
    rs.stageLanguageStages = { 甲: 'otherStage' }
    script.from = 'pron:' + b.orthographies[0].id
    word.hiddenPronunciationIds = [b.orthographies[0].id]
    word.forms.extra = {
      surface: 'x',
      override: true,
      derived: false,
      trace: [],
      scriptForms: { badScript: 'x' }
    }
    p.paradigms.push({
      id: 'para',
      name: { zh: '构形' },
      languageId: b.id,
      variants: [],
      dimensionIds: [],
      generators: {},
      inheritsFrom: null,
      disabledSlots: []
    })
    word.extraParadigms = [{ paradigmId: 'para' }]
    word.paradigmVariantId = 'wrongVariant'
    const issues = all(p)
    for (const text of [
      'otherStage',
      b.orthographies[0].id,
      'badScript',
      '不适用于该词条',
      'wrongVariant'
    ])
      expect(issues).toContain(text)
  })
  it('防止跨语言声调绑定、无效调值、调核、变调条件和位置范围，同时允许边界和特殊条件', () => {
    const { p, a, word, morph } = fixture()
    a.prosody.type = 'tone'
    a.prosody.toneSystem = {
      enabled: true,
      unit: 'syllable',
      phonemes: [{ id: 'high', name: 'H', levels: [5] }],
      patterns: [{ id: 'default', name: 'H', tones: ['high'], repeat: 'none' }],
      defaultPatternId: 'default',
      defaultToneId: 'high',
      rules: [
        {
          id: 'rule',
          name: '变调',
          enabled: true,
          target: '@H',
          when: { before: '@boundary', after: '@toned' },
          outputToneId: null
        }
      ],
      constraints: []
    }
    expect(all(p)).toEqual('')
    const sys = a.prosody.toneSystem
    sys.rules[0].when.before = 'foreign'
    sys.phonemes[0].levels = [0, 6]
    sys.defaultLevel = 1.2
    word.wordTone = {
      nucleus: 0,
      patternId: 'absent',
      units: { '0': 'foreign' },
      morphemes: [{ id: 'binding', morphemeId: morph.id, start: 0, count: 999 }]
    }
    const issues = all(p)
    for (const text of [
      '声层点',
      '调核位置',
      '声调条件',
      '承调单位序号',
      '语素声调位置',
      '无效语素',
      'absent'
    ])
      expect(issues).toContain(text)
  })
  it('处理旧失效引用时仍可编辑别的记录，禁止新增问题，整批不会部分保存', () => {
    const { p, word, a, update, edit, ctx } = fixture()
    word.stageId = 'old-stale-reference'
    expect(() => update('lexemes', word.id, { notes: '保留旧工程' })).not.toThrow()
    const before = JSON.stringify(p)
    expect(() =>
      applyChanges(
        ctx,
        {
          operations: [
            { action: 'update', collection: 'lexemes', id: word.id, data: { notes: '本次应回滚' } },
            {
              action: 'update',
              collection: 'languages',
              id: a.id,
              data: { phonotactics: { minSyllables: 4, maxSyllables: 1 } }
            }
          ]
        },
        true
      )
    ).toThrow(/音节数/)
    expect(() => update('languages', a.id, { phonotactics: { maxSyllables: 1e20 } })).toThrow(
      /音节数/
    )
    expect(() =>
      update('languages', a.id, { phonotactics: { spelling: { weights: { a: -1 } } } })
    ).toThrow(/权重/)
    expect(() => update('lexemes', word.id, { hiddenPronunciationIds: ['missing'] })).toThrow(
      /missing/
    )
    expect(JSON.stringify(p)).toEqual(before)
    expect(edit).toHaveBeenCalledTimes(1)
  })
  it('字距、字偶端点、绘图坐标和辅音串切分有界', () => {
    const { p, a, script, update } = fixture()
    expect(() => update('scripts', script.id, { letterSpacing: 4 })).toThrow(/字距/)
    expect(() =>
      update('scripts', script.id, {
        kerningPairs: [{ left: 'missing', leftGroup: true, right: 'a', adjustment: 0.2 }]
      })
    ).toThrow(/字偶群组/)
    script.glyphs = [
      {
        id: 'g',
        char: 'a',
        name: '',
        value: '',
        category: '',
        notes: '',
        drawing: { strokes: [{ points: [[1000000, 0]], width: -1 }], advance: 1e8 }
      }
    ]
    a.syllable.clusterSplits = [{ id: 'split', cluster: 'tt', after: -1 }]
    expect(all(p)).toContain('笔画')
    expect(all(p)).toContain('分界位置')
  })
  it('检测词类与继承环，在实际展开前拒绝过大的维度笛卡尔积', () => {
    const { p } = fixture()
    p.posList = [
      { id: 'a', name: { zh: '甲' }, abbr: '', components: ['b'], paradigmId: null },
      { id: 'b', name: { zh: '乙' }, abbr: '', components: ['a'], paradigmId: null }
    ]
    p.categories = Array.from({ length: 6 }, (_, n) => ({
      id: 'c' + n,
      name: { zh: '维度' + n },
      values: Array.from({ length: 10 }, (_, i) => ({
        id: n + '-' + i,
        name: { zh: '值' },
        abbr: ''
      }))
    }))
    p.paradigms = [
      {
        id: 'p',
        name: { zh: '构形' },
        dimensionIds: p.categories.map((c) => c.id),
        variants: [],
        generators: {},
        inheritsFrom: 'p',
        disabledSlots: []
      }
    ]
    expect(() => checkAnalysisBudget(p)).toThrow(/维度组合/)
    const issues = all(p)
    expect(issues).toContain('复合词类 循环')
    expect(issues).toContain('paradigms 存在循环')
    expect(issues).toContain('维度组合')
  })
  it('检查句法根、循环、序号和不连续词分段', () => {
    const { p, a } = fixture()
    const sentence = createSentence(a.id)
    sentence.text = 'fa fi ka'
    const tokens: Token[] = sentence.text.split(' ').map((surface, i) => ({
      surface,
      chosen: 0,
      confirmed: false,
      analyses: [],
      syntax: { head: i === 0 ? 0 : 1, pos: '', relation: '' }
    }))
    const check = () => validateRecord(p, collection('sentences'), { ...sentence, tokens })
    expect(check).not.toThrow()
    tokens[1].syntax!.head = 3
    tokens[2].syntax!.head = 2
    expect(check).toThrow(/循环/)
    tokens[2].syntax!.head = 1
    tokens[1].analyses = [{ lexemeId: null, slot: null, morphs: [], part: { i: 2, n: 2 } }]
    expect(check).toThrow(/分段/)
  })
})
