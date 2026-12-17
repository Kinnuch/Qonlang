/** 引擎调用与记录编辑分开。预览只读，批量写回先算完整批次，再交给一次 edit。 */
import { now } from '$lib/core/factory'
import type { Language, Orthography } from '$lib/core/model'
import {
  customStressProgram,
  derivePronunciations,
  hasOrthographyRules,
  orthoProgram,
  runOrthographyOnText,
  spellToIpa,
  stressWord
} from '$lib/core/pronounce'
import {
  generateCandidates,
  generationLists,
  generationNotation,
  prepareGenerationAnalysis
} from '$lib/core/wordGeneration'
import { analyzeWord, checkWord } from '$lib/engine/phon'
import type { RuleProgram } from '$lib/engine/sca'
import { drawnGlyphs } from '$lib/script/drawnFont'
import { buildScriptFontFull } from '$lib/script/fontBuild'
import { SourceText } from '$lib/script/sourceTrace'
import { autoMappingRows, renderScript, scriptProgram, traceScript } from '$lib/script/render'
import { lexemePitchIpa } from '$lib/core/pitchAccent'
import { resolveToneFlow, resolveWordTone, toneMarkedIPA } from '$lib/core/toneFlow'
import { soundTools } from './engineSound'
import { morphologyTools } from './engineMorph'
import type { McpToolDef } from './tools'
import {
  bounded,
  byId,
  choice,
  engineTool,
  entries,
  flag,
  integer,
  language,
  languageId,
  lexemeIds,
  limit,
  list,
  offset,
  stringField,
  words
} from './engineArgs'

function orthography(lang: Language, id: string): Orthography {
  if (id) return byId(lang.orthographies, id, '正字法')
  const o = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
  if (!o) throw new Error('这门语言还没有正字法。')
  return o
}

function checkProgram(program: RuleProgram | null): void {
  const d = program?.diagnostics.find((d) => d.severity === 'error')
  if (d) throw new Error(`第 ${d.line} 行规则有误：${d.message}`)
}

const orthographyId = stringField('正字法 id，省略时采用主正字法')
const scriptId = stringField('这门语言中的文字 id，见 project_info')
const texts = list('要转换的文本，保留原文空白', 20, 2000)
const notation = choice('按项目当前配列设置检查或生成，也可以临时选拼写或 IPA', [
  'project',
  'spelling',
  'ipa'
])

function withNotation(lang: Language, mode: 'project' | 'spelling' | 'ipa'): Language {
  if (mode === 'project' || mode === generationNotation(lang)) return lang
  if (mode === 'spelling' && !lang.phonotactics.spelling) throw new Error('请先设置拼写配列表。')
  return { ...lang, phonotactics: { ...lang.phonotactics, notation: mode } }
}

function pronunciationTool(write: boolean): McpToolDef {
  return engineTool(
    write ? 'apply_pronunciations' : 'preview_pronunciations',
    (write ? '按当前规则重算并写回' : '预览重算结果，不写入') +
      '指定词条在各套正字法下的 IPA。保留手填的不规则读音，跳过没有标音规则的正字法。',
    { languageId, lexemeIds },
    ['lexemeIds'],
    ({ languageId, lexemeIds }, ctx, p) => {
      const lang = language(p, ctx, languageId)
      for (const o of lang.orthographies) checkProgram(orthoProgram(lang, o))
      const changes = entries(p, lang, lexemeIds).flatMap((word) => {
        const draft = { ...word, pronunciations: { ...word.pronunciations } }
        if (!derivePronunciations(lang, draft, p)) return []
        return [{ word, next: draft.pronunciations }]
      })
      const result = bounded({
        languageId: lang.id,
        changed: changes.length,
        requested: lexemeIds.length,
        results: changes.map(({ word, next }) => ({
          id: word.id,
          lemma: word.lemma,
          changes: lang.orthographies
            .filter(({ id }) => next[id] !== word.pronunciations[id])
            .map(({ id }) => ({
              orthographyId: id,
              before: word.pronunciations[id]?.ipa ?? null,
              after: next[id].ipa
            }))
        }))
      })
      if (write && changes.length)
        ctx.edit((current) => {
          if (current !== p) throw new Error('当前项目已切换，请重新计算。')
          for (const { word, next } of changes) {
            word.pronunciations = next
            word.updatedAt = now()
          }
        })
      return result
    },
    write ? 'write' : 'preview'
  )
}

function phonologyTools(): McpToolDef[] {
  return [
    engineTool(
      'convert_orthography',
      '正字法与 IPA 双向转换。between 先按源正字法转 IPA，再转为目标拼写。按词处理并保留标点与空白。缺少转 IPA 规则时采用音位表的写法。',
      {
        languageId,
        orthographyId,
        texts,
        direction: choice('转换方向，默认拼写转 IPA', ['toIpa', 'fromIpa', 'between']),
        targetOrthographyId: stringField('between 模式必填的目标正字法 id')
      },
      ['texts'],
      ({ languageId, orthographyId, texts, direction, targetOrthographyId }, ctx, p) => {
        const lang = language(p, ctx, languageId)
        const ortho = orthography(lang, orthographyId)
        if ((direction === 'between') !== !!targetOrthographyId)
          throw new Error('请只在 between 模式指定 targetOrthographyId。')
        const target = direction === 'between' ? orthography(lang, targetOrthographyId) : ortho
        if (direction !== 'fromIpa') checkProgram(orthoProgram(lang, ortho))
        if (direction !== 'toIpa') {
          if (!hasOrthographyRules(target, 'fromIpa'))
            throw new Error('目标正字法尚未设置 IPA 转拼写规则。')
          checkProgram(orthoProgram(lang, target, 'fromIpa'))
        }
        return bounded({
          languageId: lang.id,
          orthographyId: ortho.id,
          direction,
          targetOrthographyId: targetOrthographyId || undefined,
          results: texts.map((input) => {
            const ipa = direction === 'fromIpa' ? input : spellToIpa(lang, ortho, input)
            return {
              input,
              ipa,
              output:
                direction === 'toIpa' ? ipa : runOrthographyOnText(lang, target, 'fromIpa', ipa)
            }
          })
        })
      }
    ),
    engineTool(
      'analyze_phonology',
      '按音位表和韵律设置切分音段、音节、声母、韵核和韵尾，计算重音。stress 从 0 计数，-1 表示无主重音。未启用音节划分时沿用项目设置。',
      { languageId, words, input: choice('输入为 IPA 或拼写', ['ipa', 'spelling']), orthographyId },
      ['words'],
      ({ languageId, words, input, orthographyId }, ctx, p) => {
        const lang = language(p, ctx, languageId)
        if (input === 'ipa' && orthographyId) throw new Error('拼写输入才需要指定正字法。')
        const ortho = input === 'spelling' ? orthography(lang, orthographyId) : null
        if (ortho) checkProgram(orthoProgram(lang, ortho))
        checkProgram(customStressProgram(lang, p))
        return bounded({
          languageId: lang.id,
          syllabification: lang.syllable.enabled,
          results: words.map((word) => {
            const ipa = stressWord(lang, spellToIpa(lang, ortho, word), undefined, p)
            return { input: word, ipa, ...analyzeWord(lang, ipa, p) }
          })
        })
      }
    ),
    engineTool(
      'check_phonotactics',
      '按造词页使用的配列表、音节模板和禁用组合逐词检查，返回违规类型与具体内容。',
      { languageId, words, notation },
      ['words'],
      ({ languageId, words, notation }, ctx, p) => {
        const lang = withNotation(language(p, ctx, languageId), notation)
        const prep = prepareGenerationAnalysis(lang)
        return bounded({
          languageId: lang.id,
          notation: generationNotation(lang),
          results: words.map((input) => {
            const { segments, syllables } = prep.analyze(input)
            return {
              input,
              text: prep.display(input),
              violations: checkWord(segments, syllables, prep.phonotactics, prep.limits)
            }
          })
        })
      }
    ),
    engineTool(
      'generate_words',
      '按配列、模板和权重生成候选词，自动去重并避开已有词。可学习现有词库。种子相同且输入不变时可复现。条件不足时可能少于请求数，不自动建词。',
      {
        languageId,
        notation,
        count: integer('候选词数量', 1, 100, 20),
        learn: flag('词库样本充足时学习已有词的分布', true),
        seed: integer('随机种子，省略时自动生成', 0, 4294967295),
        minSyllables: integer('最少音节数，默认读配列表', 1, 16),
        maxSyllables: integer('最多音节数，默认读配列表', 1, 16)
      },
      [],
      (a, ctx, p) => {
        const lang = withNotation(language(p, ctx, a.languageId), a.notation)
        const lists = generationLists(lang)
        const minSyllables = a.minSyllables ?? (lists.minSyllables || 1)
        const maxSyllables = a.maxSyllables ?? (lists.maxSyllables || 3)
        if (minSyllables < 1 || minSyllables > maxSyllables || maxSyllables > 16)
          throw new Error('请指定有效的音节数范围，最少 1 个，最多 16 个。')
        const options = {
          count: a.count,
          minSyllables,
          maxSyllables,
          learn: a.learn,
          seed: a.seed ?? Date.now() >>> 0
        }
        const candidates = generateCandidates(p, lang, options)
        return bounded({
          languageId: lang.id,
          notation: generationNotation(lang),
          ...options,
          generated: candidates.length,
          candidates
        })
      }
    ),
    engineTool(
      'analyze_tones',
      '按声调系统或音高重音设置，分析底层调、表层调和变调过程。提供 IPA 列表或词条 id 列表之一。使用词条时会读取逐词声调、语素和不规则发音。',
      {
        languageId,
        words,
        lexemeIds,
        before: stringField('前一单位的声调音位 id'),
        after: stringField('后一单位的声调音位 id'),
        trace: flag('返回声调推导过程', true)
      },
      [],
      (a, ctx, p) => {
        const lang = language(p, ctx, a.languageId)
        if (!!a.words.length === !!a.lexemeIds.length)
          throw new Error('请在 words 和 lexemeIds 中选择一项。')
        const system = lang.prosody.toneSystem
        for (const id of [a.before, a.after])
          if (id) {
            if (!system?.enabled) throw new Error('启用声调系统后才能指定相邻声调。')
            byId(system.phonemes, id, '声调音位')
          }
        const selected = entries(p, lang, a.lexemeIds)
        const ipas = selected.length
          ? selected.map((word) => lexemePitchIpa(lang, word, p))
          : a.words
        return bounded({
          languageId: lang.id,
          results: ipas.map((ipa, i) => {
            const word = selected[i]
            const tone = system?.enabled
              ? resolveToneFlow(
                  p,
                  lang,
                  ipa,
                  word,
                  { before: a.before || undefined, after: a.after || undefined },
                  { trace: a.trace }
                )
              : resolveWordTone(p, lang, ipa, word)
            return { id: word?.id, ipa, tone, markedIpa: tone ? toneMarkedIPA(ipa, tone) : ipa }
          })
        })
      }
    ),
    pronunciationTool(false),
    pronunciationTool(true)
  ]
}

function writingTools(): McpToolDef[] {
  return [
    engineTool(
      'transcribe_script',
      '把一段或多段转写文本转换成项目文字，使用文字页的字形、规则、括号处理和拼合设置。可以临时试用新规则。',
      {
        languageId,
        scriptId,
        texts,
        rules: stringField('临时替换文字规则，可用 @glyphs 插入字形表', 16000),
        manual: flag('按手填文字的逗号处理方式转写'),
        trace: flag(
          '按输出字形返回原文对应区域，范围为从 0 开始、右端不含的 UTF-16 偏移量。与 manual 互斥'
        )
      },
      ['scriptId', 'texts'],
      ({ languageId, scriptId, texts, rules, manual, trace }, ctx, p) => {
        if (trace && manual) throw new Error('手填转写不支持自动来源追踪。')
        const lang = language(p, ctx, languageId)
        const original = byId(lang.scripts, scriptId, '文字')
        const script = rules ? { ...original, rules } : original
        const program = scriptProgram(lang, script)
        if (!program && !script.packing?.enabled)
          throw new Error('这套文字没有可用的转写规则或字形。')
        checkProgram(program)
        return bounded({
          languageId: lang.id,
          scriptId,
          diagnostics: program?.diagnostics ?? [],
          results: texts.map((input) => {
            if (!trace) return { input, output: renderScript(lang, script, input, manual) }
            const { text, spans } = traceScript(lang, script, SourceText.original(input)).result()
            return { input, output: text, spans }
          })
        })
      }
    ),
    engineTool(
      'glyph_mapping',
      '分页查看 @glyphs 自动映射实际采用的规则。已处理多读音、最长优先、同值去重和特殊字符转义。',
      { languageId, scriptId, offset, limit },
      ['scriptId'],
      ({ languageId, scriptId, offset, limit }, ctx, p) => {
        const lang = language(p, ctx, languageId)
        const rows = autoMappingRows(byId(lang.scripts, scriptId, '文字'), lang)
        return bounded({
          languageId: lang.id,
          scriptId,
          total: rows.length,
          offset,
          rows: rows.slice(offset, offset + limit)
        })
      }
    ),
    engineTool(
      'export_script_font',
      '用项目内嵌字体和手绘字形生成 TTF，不写入磁盘。每次返回一段 Base64。用 nextOffset 继续，逐段解码后按顺序拼接字节，直至 nextOffset 为 null。',
      {
        languageId,
        scriptId,
        byteOffset: integer('起始字节位置', 0, 2147483647, 0),
        byteLength: integer('本次最多读取的字节数', 1, 98304, 49152)
      },
      ['scriptId'],
      ({ languageId, scriptId, byteOffset, byteLength }, ctx, p) => {
        const lang = language(p, ctx, languageId)
        const script = byId(lang.scripts, scriptId, '文字')
        if (!script.font.dataUrl && !drawnGlyphs(script).length)
          throw new Error('这套文字没有内嵌字体或可导出的单码位手绘字形。')
        // 固定字体生成时间，保证跨多次请求重建时字节和校验和一致。
        const { data, mode, replaced, added, dropped } = buildScriptFontFull(script, {
          timestamp: 0
        })
        const totalBytes = data.byteLength
        if (byteOffset >= totalBytes) throw new Error('起始位置超出了字体长度。')
        const end = Math.min(totalBytes, byteOffset + byteLength)
        const view = new Uint8Array(data, byteOffset, end - byteOffset)
        let binary = ''
        for (let i = 0; i < view.length; i += 8192)
          binary += String.fromCharCode(...view.subarray(i, i + 8192))
        return {
          languageId: lang.id,
          scriptId,
          mimeType: 'font/ttf',
          mode,
          replaced,
          added,
          dropped,
          totalBytes,
          byteOffset,
          nextOffset: end < totalBytes ? end : null,
          base64: btoa(binary)
        }
      }
    )
  ]
}

export function engineTools(): McpToolDef[] {
  return [...phonologyTools(), ...soundTools(), ...morphologyTools(), ...writingTools()]
}
