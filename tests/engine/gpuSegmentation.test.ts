import { describe, it, expect, vi, afterEach } from 'vitest'
import { createLexeme, createMorpheme, createProject, createSentence } from '$lib/core/factory'
import { analyzeSentence, analyzeToken, glossIndexFor, surfaceNorm } from '$lib/engine/gloss'
import {
  analyzeSentenceAdaptive,
  analyzeSentenceBatchAdaptive
} from '$lib/engine/gloss/accelerated'
import {
  buildSpanDictionary,
  cpuSpanMask,
  maskFor,
  mayMatchSpan,
  packSpanBatch
} from '$lib/engine/gloss/spanScreen'
import {
  balancedThreshold,
  computeState,
  discreteAdapter,
  chooseSpanMasks,
  setGpuMode
} from '$lib/engine/gloss/computeBalance'
import { matchNativeAdapter } from '../../src/shared/gpu-adapters'

const project = () =>
  createProject({ name: 'GPU test', template: 'blank', appVersion: '1.2', uiLocale: 'en' })
afterEach(() => vi.restoreAllMocks())
describe('无损的分词候选区间筛选', () => {
  it('确切或去附标的词干、同形多义、虚拟词形和习得块保留原排序', async () => {
    const p = project(),
      l = p.languages[0].id
    const forms = ['gó', 'go', 'gõ', 'čé', '𐐨a', 'क', '각', 'kana', 'm', 'ka']
    for (const [i, str] of forms.entries()) {
      const a = createLexeme(l, str)
      a.senses[0].definition.en = 'meaning ' + i
      p.lexemes.push(a)
    }
    const sf = createMorpheme(l, 'suffix')
    sf.form = 'na'
    sf.gloss = 'X'
    p.morphemes.push(sf)
    const saved = createSentence(l)
    saved.text = 'gonaka'
    saved.tokens = [
      {
        surface: 'gonaka',
        chosen: 0,
        confirmed: true,
        analyses: [
          {
            lexemeId: null,
            slot: null,
            morphs: [
              { form: 'go', gloss: 'go', morphemeId: null },
              { form: 'naka', gloss: 'two', morphemeId: null }
            ]
          }
        ]
      }
    ]
    p.sentences.push(saved)
    const idx = glossIndexFor(p, l),
      words = [
        'gonaka',
        'ɡõnaka',
        'čéna',
        '𐐨ana',
        'x\u0338a',
        'कna',
        '각na',
        'ka-na',
        'unseen',
        ...forms
      ]
    const batch = packSpanBatch(words.map(surfaceNorm), [])!,
      bits = cpuSpanMask(buildSpanDictionary(idx), batch)
    for (const w of words)
      expect(analyzeToken(idx, w, ['-'], undefined, maskFor(batch, bits, surfaceNorm(w)))).toEqual(
        analyzeToken(idx, w, ['-'])
      )
    const text = [
      ...words,
      ...words,
      ...Array.from({ length: 80 }, (_, i) => 'gonaka' + i.toString(36) + 'naka')
    ].join(' ')
    const a = { ...createSentence(l), text },
      b = { ...createSentence(l), text }
    expect((await analyzeSentenceAdaptive(p, b)).tokens).toEqual(analyzeSentence(p, a).tokens)
    const same = b.tokens.filter((t) => t.surface === 'gonaka')
    expect(same[0].analyses).not.toBe(same[1].analyses)
    expect(same[0].analyses[0].morphs[0]).not.toBe(same[1].analyses[0].morphs[0])
  })
  it('保留跨32位的合法范围，不能安全折叠或含反推触发项时走旧路径', () => {
    const p = project(),
      l = p.languages[0].id,
      long = 'a'.repeat(42)
    p.lexemes.push(createLexeme(l, long))
    const b = packSpanBatch([long, 'xyz', 'x\u035fa', '각'], ['xy'])!
    const m = maskFor(b, cpuSpanMask(buildSpanDictionary(glossIndexFor(p, l)), b), long)!
    expect(mayMatchSpan(m, 0, 42)).toBe(true)
    expect([...b.words.keys()]).toEqual([long])
    expect(packSpanBatch(['abc'], [''])).toBeUndefined()
  })
  it('联合筛选的不同例句分别按其译文重新排序，确认项可独立保留', async () => {
    const p = project(),
      l = p.languages[0].id
    const words = Array.from({ length: 48 }, (_, i) => 'maka' + i + 'i')
    for (const text of words) p.lexemes.push(createLexeme(l, text))
    const drafts = [words.slice(0, 24), words.slice(24)].map((list, i) => ({
      ...createSentence(l),
      text: list.join(' '),
      translation: { en: 'group ' + i }
    }))
    const expected = drafts.map((d) => analyzeSentence(p, { ...d, tokens: [] }))
    expect((await analyzeSentenceBatchAdaptive(p, drafts)).map((d) => d.tokens)).toEqual(
      expected.map((d) => d.tokens)
    )
  })
  it('已取消的分析不写入已有词，硬件不可用时与CPU回退一致', async () => {
    const p = project(),
      l = p.languages[0].id,
      s = createSentence(l)
    s.text = 'abcd'
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(analyzeSentenceAdaptive(p, s, { signal: ctrl.signal })).rejects.toThrow()
    expect(s.tokens).toEqual([])
    const b = packSpanBatch(['abcd'], [])!,
      t = new Uint32Array(128)
    setGpuMode('off')
    expect((await chooseSpanMasks(t, b)).bits).toEqual(cpuSpanMask(t, b))
    setGpuMode('auto')
  })
})
describe('按硬件校准', () => {
  it('仅连续的大批量测量支持GPU时启用，尾延迟不稳定则保留CPU', () => {
    const point = (spans: number, cpuMs: number, gpuMs: number, gpuP90 = gpuMs) => ({
      spans,
      cpuMs,
      gpuMs,
      cpuP90: cpuMs * 1.2,
      gpuP90
    })
    expect(balancedThreshold([point(1, 1, 3), point(2, 4, 3), point(3, 8, 3)])).toBe(2)
    expect(balancedThreshold([point(1, 1, 3), point(2, 4, 3), point(3, 8, 3, 12)])).toBeNull()
  })
  it('区分独显、核显和未知型号，匹配同厂牌多卡时避免认错独显', () => {
    expect(discreteAdapter('nvidia', 'blackwell', 'NVIDIA GeForce RTX 5060 Ti')).toBe(true)
    expect(discreteAdapter('amd', '', 'AMD Radeon RX 6800')).toBe(true)
    expect(discreteAdapter('intel', '', 'Intel Arc A770')).toBe(true)
    expect(discreteAdapter('intel', '', 'Intel Arc Integrated Graphics')).toBe(false)
    expect(discreteAdapter('amd', '', 'AMD Radeon RX Vega 10 Graphics')).toBe(false)
    expect(discreteAdapter('apple', '', 'Apple M4')).toBe(false)
    const adapters = [1, 2].map((deviceId) => ({
      deviceId,
      active: deviceId === 1,
      vendorId: 0x10de,
      name: 'NVIDIA',
      driver: '1'
    }))
    expect(matchNativeAdapter('nvidia', '', adapters)).toBeUndefined()
    expect(matchNativeAdapter('nvidia', '0002', adapters)?.deviceId).toBe(2)
    expect(typeof computeState.checked).toBe('boolean')
  })
})
