import { describe, expect, it, vi } from 'vitest'
import {
  createLanguage,
  createLexeme,
  createMorpheme,
  createOrthography,
  createProject,
  createRuleSet,
  createScript
} from '$lib/core/factory'
import type { Project } from '$lib/core/model'
import { engineTools } from '$lib/mcp/engineTools'
import type { McpContext } from '$lib/mcp/tools'
import { inferFeatures } from '$lib/ipa/features'
import { buildScriptFontFull } from '$lib/script/fontBuild'

const tools = new Map(engineTools().map((tool) => [tool.name, tool]))

function fixture() {
  const p = createProject({
    name: 'MCP 试算',
    template: 'blank',
    uiLocale: 'zh',
    appVersion: 'test'
  })
  const lang = createLanguage({ name: 'A' }),
    target = createLanguage({ name: 'B' })
  p.languages = [lang, target]
  const ortho = lang.orthographies[0]
  ortho.rulesToIpa = 'f > ɸ'
  ortho.rulesFromIpa = 'ɸ > f'
  const secondary = createOrthography('B')
  secondary.rulesFromIpa = 'ɸ > ph'
  lang.orthographies.push(secondary)
  lang.syllable.enabled = true
  lang.prosody.type = 'stress'
  lang.phonemes = ['ɸ', 'a', 'i', 'l', 'k'].map((symbol, i) => ({
    id: 'p' + i,
    symbol,
    features: inferFeatures(symbol),
    graphemes: { [ortho.id]: symbol === 'ɸ' ? 'f' : symbol },
    notes: ''
  }))
  Object.assign(lang.phonotactics.spelling!, {
    onsets: ['f', 'k'],
    nuclei: ['a', 'i'],
    codas: ['l'],
    illegal: ['li']
  })
  const script = createScript('试写')
  script.glyphs = [
    {
      id: 'g',
      char: 'Ω',
      value: 'fa',
      category: '',
      name: '',
      notes: '',
      drawing: {
        advance: 650,
        strokes: [
          {
            points: [
              [70, 100],
              [290, 600],
              [480, 100]
            ],
            width: 20
          }
        ]
      }
    },
    { id: 'g2', char: 'α', value: 'a', category: '', name: '', notes: '' }
  ]
  lang.scripts.push(script)
  const word = createLexeme(lang.id, 'fala'),
    second = createLexeme(lang.id, 'fali')
  word.senses[0].definition = { zh: '测试' }
  second.pronunciations[ortho.id] = { ipa: 'X', irregular: true }
  p.lexemes = [word, second]
  const rule = createRuleSet('规则', '-* 甲\nf > h\n-* 乙\na > e')
  p.ruleSets = [rule]
  p.categories = [
    { id: 'n', name: { zh: '数' }, values: [{ id: 'pl', name: { zh: '复数' }, abbr: 'PL' }] }
  ]
  p.settings.glossLanguages = ['zh']
  p.paradigms = [
    {
      id: 'par',
      name: { zh: '构形' },
      variants: [],
      dimensionIds: ['n'],
      disabledSlots: [],
      inheritsFrom: null,
      generators: {
        pl: { kind: 'pipeline', stem: 'lemma', steps: [{ id: 's', kind: 'suffix', text: 'ni' }] }
      }
    }
  ]
  word.paradigmId = second.paradigmId = 'par'
  const edit = vi.fn((fn: (p: Project) => void) => fn(p))
  const ctx: McpContext = { project: () => p, edit, currentLanguageId: () => lang.id }
  function call(name: string, args: Record<string, unknown> = {}) {
    const result = tools.get(name)!.run(args, ctx)
    return JSON.parse(JSON.stringify(result))
  }
  return { p, lang, ortho, secondary, target, script, rule, word, second, edit, ctx, call }
}

describe('MCP 音系与文字', () => {
  it('按两个方向运行，并支持通过 IPA 桥接正字法及临时试写', () => {
    const { call, secondary, script, p, edit } = fixture()
    const initial = JSON.stringify(p)
    expect(call('convert_orthography', { texts: ['fa  fa!'] }).results[0].output).toBe('ɸa  ɸa!')
    expect(
      call('convert_orthography', { direction: 'fromIpa', texts: ['ɸa'] }).results[0].output
    ).toBe('fa')
    expect(
      call('convert_orthography', {
        direction: 'between',
        targetOrthographyId: secondary.id,
        texts: ['fa']
      }).results[0]
    ).toMatchObject({ input: 'fa', ipa: 'ɸa', output: 'pha' })
    expect(call('glyph_mapping', { scriptId: script.id, limit: 1 })).toMatchObject({
      total: 2,
      rows: [{ from: 'fa', to: 'Ω' }]
    })
    expect(
      call('transcribe_script', { scriptId: script.id, texts: ['faa'] }).results[0].output
    ).toBe('Ωα')
    expect(
      call('transcribe_script', { scriptId: script.id, texts: ['fa'], rules: 'f > k\n@glyphs' })
        .results[0].output
    ).toBe('kα')
    expect(
      call('transcribe_script', { scriptId: script.id, texts: ['faa'], trace: true }).results[0]
    ).toMatchObject({
      output: 'Ωα',
      spans: [
        { start: 0, end: 1, sourceRanges: [{ start: 0, end: 2 }] },
        { start: 1, end: 2, sourceRanges: [{ start: 2, end: 3 }] }
      ]
    })
    expect(JSON.stringify(p)).toBe(initial)
    expect(edit).not.toHaveBeenCalled()
  })
  it('按字节分块返回可复原的 TTF，拒绝无字形和越界', () => {
    const { call, script } = fixture()
    const expected = buildScriptFontFull(script, { timestamp: 0 })
    const parts: Uint8Array[] = []
    let byteOffset: number | null = 0
    while (byteOffset !== null) {
      const result = call('export_script_font', {
        scriptId: script.id,
        byteOffset,
        byteLength: 173
      })
      expect(result.totalBytes).toBe(expected.data.byteLength)
      parts.push(Buffer.from(result.base64, 'base64'))
      byteOffset = result.nextOffset
    }
    expect(parts.length).toBeGreaterThan(1)
    expect(Buffer.concat(parts)).toEqual(Buffer.from(expected.data))
    expect(() =>
      call('export_script_font', { scriptId: script.id, byteOffset: expected.data.byteLength })
    ).toThrow(/位置/)
    script.glyphs = []
    expect(() => call('export_script_font', { scriptId: script.id })).toThrow(/字形/)
  })
  it('计算音节、主重音及声调，不把分析写入词条', () => {
    const { call, lang, word, edit } = fixture()
    const r = call('analyze_phonology', { input: 'spelling', words: ['fala'] }).results[0]
    expect(r.ipa).toBe('ɸala')
    expect(r.syllables).toHaveLength(2)
    expect(r.stress).toBe(0)
    lang.prosody.type = 'tone'
    lang.prosody.toneSystem = {
      enabled: true,
      unit: 'syllable',
      phonemes: [
        { id: 'H', name: 'H', levels: [5] },
        { id: 'L', name: 'L', levels: [1] }
      ],
      patterns: [{ id: 'w', name: 'pattern', tones: ['H', 'L'], repeat: 'none' }],
      defaultPatternId: 'w',
      defaultToneId: 'L',
      rules: [],
      constraints: []
    }
    const tone = call('analyze_tones', { lexemeIds: [word.id] }).results[0]
    expect(tone.tone.surface).toEqual([[5], [1]])
    expect(tone.markedIpa).toContain('˥')
    expect(edit).not.toHaveBeenCalled()
  })
  it('按项目配列检查非法组合，按种子复现候选词，避免写入和重复', () => {
    const { p, call } = fixture()
    const initial = JSON.stringify(p)
    expect(call('check_phonotactics', { words: ['fali'] }).results[0].violations).toContainEqual({
      kind: 'illegal',
      detail: 'li'
    })
    const opts = { count: 6, learn: false, seed: 12 }
    const result = call('generate_words', opts)
    expect(result.generated).toBeGreaterThan(0)
    expect(result).toEqual(call('generate_words', opts))
    const spellings = result.candidates.map((c: { spelt: string }) => c.spelt)
    expect(new Set(spellings).size).toEqual(spellings.length)
    expect(spellings).not.toContain('fala')
    expect(JSON.stringify(p)).toEqual(initial)
  })
  it('发音预览和写回一致，保留手标不规则读音，无变化不 edit', () => {
    const { call, word, second, ortho, edit } = fixture()
    const args = { lexemeIds: [word.id, second.id] }
    const r = call('preview_pronunciations', args)
    expect(r.changed).toBe(1)
    expect(word.pronunciations).toEqual({})
    expect(call('apply_pronunciations', args)).toEqual(r)
    expect(word.pronunciations[ortho.id].ipa).toBe('ɸala')
    expect(second.pronunciations[ortho.id].ipa).toBe('X')
    expect(call('apply_pronunciations', args).changed).toBe(0)
    expect(edit).toHaveBeenCalledTimes(1)
  })
})

describe('MCP 音变与演化', () => {
  it('校验错误，转换格式，展示新旧结果、逐行轨迹和阶段', () => {
    const { call, rule, edit } = fixture()
    const invalid = call('validate_sound_rules', { rules: '-@ missing' })
    expect(invalid.valid).toBe(false)
    expect(invalid.diagnostics.length).toBeGreaterThan(0)
    const converted = call('convert_sound_rules', { format: 'sca2', text: 'f/t/_' })
    expect(converted.rules).toBe('f > t / _')
    const r = call('preview_sound_changes', {
      ruleSetId: rule.id,
      rules: converted.rules,
      words: ['fa']
    })
    expect(r.results[0]).toMatchObject({ input: 'fa', before: 'he', output: 'ta', changed: true })
    expect(r.results[0].trace).toHaveLength(1)
    expect(
      call('preview_sound_changes', { ruleSetId: rule.id, toStage: '乙', words: ['fa'] }).results[0]
        .output
    ).toBe('ha')
    expect(() =>
      call('preview_sound_changes', {
        ruleSetId: rule.id,
        fromStage: '乙',
        toStage: '甲',
        words: ['fa']
      })
    ).toThrow(/阶段/)
    expect(edit).not.toHaveBeenCalled()
  })
  it('按音段来源追踪音变链，并限制单页结果', () => {
    const { call } = fixture()
    const graph = call('sound_chain', { rules: 'f > h', words: ['fa', 'fi'], limit: 1 })
    expect(graph.totalEdges).toBeGreaterThan(1)
    expect(graph.edges).toHaveLength(1)
    expect(graph.edges[0].evidence).toHaveLength(1)
    expect(graph.nodes.map((n: { id: string }) => n.id)).toContain(graph.edges[0].source)
    expect(() =>
      call('sound_chain', { rules: 'f > h', words: ['fa'], stageIds: ['input', 'invalid'] })
    ).toThrow(/阶段/)
  })
  it('只演化指定的词，建词源链接，默认不覆盖已派生词和无链接的同形词', () => {
    const { call, p, lang, target, rule, word, second, edit } = fixture()
    const collision = createLexeme(target.id, 'heli')
    p.lexemes.push(collision)
    const args = {
      sourceLanguageId: lang.id,
      targetLanguageId: target.id,
      ruleSetId: rule.id,
      sourceIds: [word.id, second.id]
    }
    const preview = call('preview_evolution', args)
    expect(preview.results.map((r: { action: string }) => r.action)).toEqual(['create', 'skip'])
    expect(p.lexemes).toHaveLength(3)
    const result = call('apply_evolution', args)
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 1 })
    const created = p.lexemes.find((w) => w.id === result.createdIds[0])!
    expect(created.lemma).toBe('hele')
    expect(created.senses[0].definition).toEqual(word.senses[0].definition)
    expect(created.etymology.sources).toContainEqual({ kind: 'lexeme', id: word.id })
    word.lemma = 'fa'
    expect(call('apply_evolution', args).updated).toBe(0)
    expect(call('apply_evolution', { ...args, updateExisting: true }).updated).toBe(1)
    expect(created.lemma).toBe('he')
    expect(edit).toHaveBeenCalledTimes(2)
  })
  it('已有合并词通过另一条演化路径关联时不重复建词，也不任意覆盖其他路径', () => {
    const { call, p, lang, target, rule, word, edit } = fixture()
    const merged = createLexeme(target.id, '合并词')
    merged.alternativeEtymologies = [
      { ...merged.etymology, sources: [{ kind: 'lexeme', id: word.id }] }
    ]
    p.lexemes.push(merged)
    const args = {
      sourceLanguageId: lang.id,
      targetLanguageId: target.id,
      ruleSetId: rule.id,
      sourceIds: [word.id]
    }
    expect(call('preview_evolution', args).results[0]).toMatchObject({
      action: 'skip',
      existingId: merged.id
    })
    expect(call('apply_evolution', args)).toMatchObject({ created: 0, updated: 0, skipped: 1 })
    expect(() => call('apply_evolution', { ...args, updateExisting: true })).toThrow(/多条演化路径/)
    expect(edit).not.toHaveBeenCalled()
  })
  it('同批新词重名时默认跳过，显式允许重名才另建，拒绝覆盖多来源合成词', () => {
    const { call, word, second, lang, target, rule, p, edit } = fixture()
    second.lemma = word.lemma
    const args = {
      sourceLanguageId: lang.id,
      targetLanguageId: target.id,
      ruleSetId: rule.id,
      sourceIds: [word.id, second.id]
    }
    const preview = call('preview_evolution', args)
    expect(preview.results[1]).toMatchObject({ action: 'skip', collisionSourceId: word.id })
    expect(call('preview_evolution', { ...args, createOnCollision: true }).results[1].action).toBe(
      'create'
    )
    expect(call('apply_evolution', args)).toMatchObject({ created: 1, skipped: 1 })
    p.lexemes.at(-1)!.etymology.sources.push({ kind: 'lexeme', id: second.id })
    expect(() => call('apply_evolution', { ...args, updateExisting: true })).toThrow(/多个来源/)
    expect(edit).toHaveBeenCalledTimes(1)
  })
  it('允许语素或词干输入，并在任一源 id 无效时拒绝整批', () => {
    const { call, p, lang, target, rule, word, edit } = fixture()
    const m = createMorpheme(lang.id)
    m.form = 'fa'
    p.morphemes.push(m)
    word.stems.base = 'fi'
    const args = { sourceLanguageId: lang.id, targetLanguageId: target.id, ruleSetId: rule.id }
    expect(
      call('preview_evolution', { ...args, sourceIds: [m.id], input: 'morpheme' }).results[0].output
    ).toBe('he')
    expect(
      call('preview_evolution', { ...args, sourceIds: [word.id], input: 'stem', stemName: 'base' })
        .results[0].output
    ).toBe('hi')
    expect(() => call('apply_evolution', { ...args, sourceIds: [word.id, 'bad'] })).toThrow()
    expect(edit).not.toHaveBeenCalled()
  })
})

describe('MCP 构形与参数约束', () => {
  it('保留旧值并迁移引用，也支持对账、反推和选择性替换', () => {
    const { p, call, word, second, edit } = fixture()
    word.forms['复数'] = { surface: 'old', derived: false, override: true, trace: [] }
    second.etymology.sources = [{ kind: 'lexeme', id: word.id, formKey: '复数' }]
    const args = { lexemeIds: [word.id, second.id], paradigmId: 'par' }
    const before = JSON.stringify(p)
    expect(call('reconcile_paradigm', args).results[0]).toMatchObject({ diff: 1, missing: 1 })
    expect(call('reverse_derive', { words: ['falani'] }).results[0].hit.lexemeId).toBe(word.id)
    expect(call('preview_paradigm', args).results[0].preserved).toBe(1)
    expect(JSON.stringify(p)).toBe(before)
    const applied = call('apply_paradigm', args)
    expect(applied.changed).toBe(2)
    expect(word.forms['复数'].surface).toBe('falani')
    const to = applied.results[0].moves[0][1]
    expect(word.forms[to].surface).toBe('old')
    expect(second.etymology.sources[0]).toMatchObject({ formKey: to })
    expect(call('apply_paradigm', { ...args, retention: 'replace-matching' }).changed).toBe(0)
    expect(edit).toHaveBeenCalledTimes(1)
  })
  it('只读工程仍可试算，写操作全部拒绝，输入异常不写入', () => {
    const { p, word, call, edit } = fixture()
    const args = { lexemeIds: [word.id], paradigmId: 'par' }
    p.meta.readOnly = true
    expect(call('preview_paradigm', args).results[0].generated).toBe(1)
    expect(() => call('apply_paradigm', args)).toThrow(/只读/)
    expect(() => call('apply_pronunciations', { lexemeIds: [word.id] })).toThrow(/只读/)
    p.meta.readOnly = false
    expect(() => call('apply_paradigm', { ...args, lexemeIds: [word.id, 'missing'] })).toThrow()
    expect(() => call('apply_paradigm', { ...args, lexemeIds: [word.id, word.id] })).toThrow(/重复/)
    expect(() => call('apply_paradigm', { ...args, retention: 'invalid' })).toThrow(/retention/)
    expect(() => call('apply_paradigm', { ...args, additional: true })).toThrow(/additional/)
    expect(() => call('generate_words', { count: 101 })).toThrow(/count/)
    expect(() => call('generate_words', { count: '5' })).toThrow(/count/)
    expect(() => call('analyze_phonology', { words: [' '] })).toThrow()
    expect(() => call('analyze_tones', { words: ['fa'], lexemeIds: [word.id] })).toThrow()
    expect(edit).not.toHaveBeenCalled()
  })
  it('批量写回可以核对预览的项目和版本，预览后编辑则拒绝覆盖', () => {
    const { ctx, call, word, edit, p } = fixture()
    const args = { lexemeIds: [word.id], paradigmId: 'par' }
    ctx.revision = () => 'first'
    const before = call('preview_paradigm', args)
    expect(before).toMatchObject({ projectId: p.meta.id, revision: 'first' })
    ctx.revision = () => 'second'
    expect(() => call('apply_paradigm', { ...args, revision: before.revision })).toThrow(/版本/)
    expect(() => call('apply_paradigm', { ...args, projectId: 'another' })).toThrow(/切换/)
    expect(edit).not.toHaveBeenCalled()
  })
  it('所有工具声明边界，仅写回需要确认', () => {
    expect(
      [...tools.values()]
        .filter((t) => t.write)
        .map((t) => t.name)
        .sort()
    ).toEqual(['apply_evolution', 'apply_paradigm', 'apply_pronunciations'])
    const { ctx } = fixture()
    for (const tool of tools.values()) {
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      const props = tool.inputSchema.properties as Record<string, { description: string }>
      for (const prop of Object.values(props)) expect(prop.description).toBeTruthy()
      expect(() =>
        tool.run(
          { unknown: 'x' },
          {
            ...ctx,
            project() {
              throw new Error('未打开项目')
            }
          }
        )
      ).toThrow(/未打开项目/)
    }
  })
})
