/** 音变试验使用工程音类、特征、多合字母和引用。只有已保存的规则集能用于写回演化。 */
import { etymologyPaths } from '$lib/core/etymologyPaths'
import type { Language, Project, RuleSet } from '$lib/core/model'
import { planEvolution, prepareEvolutionWrites, type EvolveOptions } from '$lib/engine/evolve'
import { canonicalG } from '$lib/ipa/equivalence'
import { languageParseOptions } from '$lib/engine/phon'
import {
  fromLexicanter,
  fromSca2,
  fromYinbianji,
  parseRuleText,
  runRules,
  type RuleProgram
} from '$lib/engine/sca'
import { projectSoundChain, traceSoundChain } from '$lib/engine/sca/soundChain'
import type { McpContext, McpToolDef } from './tools'
import {
  bounded,
  byId,
  choice,
  engineTool,
  flag,
  integer,
  language,
  languageId,
  limit,
  list,
  offset,
  stringField,
  words
} from './engineArgs'

const ruleSetId = stringField('已保存的音变规则集 id')
const rules = stringField('临时规则全文，不会保存到项目', 24000)
const ruleFields = { languageId, ruleSetId, rules }
const stageFields = {
  fromStage: stringField('输入所在的阶段名，从该阶段之后开始应用规则'),
  toStage: stringField('输出所在的阶段名，推到该阶段为止')
}

function compile(
  p: Project,
  ctx: McpContext,
  a: { languageId: string; ruleSetId: string; rules: string }
): {
  lang: Language
  program: RuleProgram
  saved: RuleSet | null
  options: ReturnType<typeof languageParseOptions>
} {
  const saved = a.ruleSetId ? byId(p.ruleSets, a.ruleSetId, '音变规则集') : null
  if (!saved && !a.rules) throw new Error('请提供 rules 或 ruleSetId。')
  const bound = Object.values(saved?.stageLanguages ?? {}).find(Boolean)
  const lang = language(p, ctx, a.languageId || bound || '')
  const options = languageParseOptions(lang, p)
  const program = parseRuleText(a.rules || saved!.text, options)
  return { lang, program, saved, options }
}

function summary(program: RuleProgram): Record<string, unknown> {
  return {
    valid: !program.diagnostics.some((d) => d.severity === 'error'),
    stages: program.markers,
    steps: program.steps.length,
    hasStress: program.hasStress,
    diagnosticCount: program.diagnostics.length,
    diagnostics: program.diagnostics.slice(0, 100)
  }
}

function execution(
  program: RuleProgram,
  fromStage = '',
  toStage = ''
): Pick<EvolveOptions, 'startAt' | 'stopAt'> {
  const error = program.diagnostics.find((d) => d.severity === 'error')
  if (error) throw new Error(`第 ${error.line} 行规则有误：${error.message}`)
  const stages = program.markers
  for (const stage of [fromStage, toStage]) {
    if (stage && !stages.includes(stage)) throw new Error(`找不到阶段：${stage}。`)
    if (stage && stages.indexOf(stage) !== stages.lastIndexOf(stage))
      throw new Error(`阶段名有重复：${stage}。`)
  }
  if (fromStage && toStage && stages.indexOf(fromStage) >= stages.indexOf(toStage))
    throw new Error('结束阶段必须在开始阶段之后。')
  return { startAt: fromStage || undefined, stopAt: toStage || undefined }
}

function evolutionTool(write: boolean): McpToolDef {
  return engineTool(
    write ? 'apply_evolution' : 'preview_evolution',
    (write
      ? '按已保存的音变把指定来源演化到另一门语言，创建带词源链接的词条。'
      : '只预览指定来源在另一门语言中的演化、冲突和新建或更新计划。') +
      '默认只新建，跳过冲突及已派生的词。需要修改已有词头时明确设置 updateExisting。',
    {
      ruleSetId,
      ...stageFields,
      sourceLanguageId: stringField('源语言 id'),
      targetLanguageId: stringField('目标语言 id，必须与源语言不同'),
      sourceIds: list('源语言中要演化的词条或语素 id，按 input 指定的来源类型选取', 50, 160, true),
      input: choice('取词头、指定词干或语素表中的形式', ['lemma', 'stem', 'morpheme']),
      stemName: stringField('选择 stem 时需要提供的词干名称'),
      copySenses: flag('新词复制义项和标签', true),
      updateExisting: flag('同步更新已有词源链接的目标词头'),
      createOnCollision: flag('已存在同形词时仍新建词条')
    },
    ['ruleSetId', 'sourceLanguageId', 'targetLanguageId', 'sourceIds'],
    (a, ctx, p) => {
      const source = language(p, ctx, a.sourceLanguageId)
      const target = language(p, ctx, a.targetLanguageId)
      if (source.id === target.id) throw new Error('源语言和目标语言不能相同。')
      if ((a.input === 'stem') !== !!a.stemName)
        throw new Error('请只在输入为 stem 时提供 stemName。')
      const ruleSet = byId(p.ruleSets, a.ruleSetId, '音变规则集')
      const program = parseRuleText(ruleSet.text, languageParseOptions(source, p))
      const options: EvolveOptions = {
        ruleSet,
        program,
        sourceLanguageId: source.id,
        targetLanguageId: target.id,
        ...execution(program, a.fromStage, a.toStage),
        inputField: a.input === 'stem' ? { kind: 'stem', name: a.stemName } : { kind: a.input }
      }
      const ids = new Set(a.sourceIds)
      const morph = a.input === 'morpheme'
      // 目标词全保留以查重，源词只交给引擎用户指定的这一批。
      const scope = {
        ...p,
        lexemes: p.lexemes.filter(
          (l) =>
            l.languageId === target.id || (!morph && l.languageId === source.id && ids.has(l.id))
        ),
        morphemes: morph
          ? p.morphemes.filter((m) => m.languageId === source.id && ids.has(m.id))
          : p.morphemes
      }
      // 一条来源可能已对应多个派生词，一个目标也可能有多个来源。不能任意挑一条覆盖。
      if (a.updateExisting) {
        const owners = new Map<string, string>()
        for (const word of scope.lexemes) {
          if (word.languageId !== target.id) continue
          const links = new Set(
            etymologyPaths(word)
              .flatMap((path) => path.sources)
              .flatMap((s) =>
                s.kind === (morph ? 'morpheme' : 'lexeme') && ids.has(s.id) ? [s.id] : []
              )
          )
          if (links.size && word.alternativeEtymologies?.length)
            throw new Error('目标词有多条演化路径，请按词条 ID 明确更新，避免覆盖其他路径。')
          if (links.size > 1)
            throw new Error('多个来源指向同一个目标词，请分开指定需要更新的来源。')
          for (const id of links) {
            if (owners.has(id))
              throw new Error('来源 ' + id + ' 对应多个目标词，请按词条 id 分别更新。')
            owners.set(id, word.id)
          }
        }
      }
      const rowsById = new Map(planEvolution(scope, options).map((row) => [row.source.id, row]))
      const rows = a.sourceIds.map((id) => {
        const row = rowsById.get(id)
        if (!row) throw new Error(`源语言中找不到指定的输入或对应词干为空：${id}。`)
        if (row.output.length > 4096) throw new Error('演化结果过长，请检查音变规则。')
        return row
      })
      const newlyCreated = new Map<string, string>()
      const plan = bounded(
        rows.map((row) => {
          const key = canonicalG(row.output)
          const collisionSourceId = newlyCreated.get(key)
          let action = row.action
          if (!row.output) action = 'skip'
          else if (row.existing)
            action = row.action === 'update' && !a.updateExisting ? 'skip' : row.action
          else if ((row.collision || collisionSourceId) && !a.createOnCollision) action = 'skip'
          else {
            action = 'create'
            newlyCreated.set(key, row.source.id)
          }
          return {
            sourceId: row.source.id,
            input: row.input,
            output: row.output,
            existingId: row.existing?.id ?? null,
            collisionId: row.collision?.id ?? null,
            collisionSourceId,
            action
          }
        })
      )
      const result = {
        sourceLanguageId: source.id,
        targetLanguageId: target.id,
        ruleSetId: ruleSet.id,
        results: plan
      }
      if (!write) return result
      const writes = prepareEvolutionWrites(p, options, a)
      const pending = rows.filter(
        (_, i) => plan[i].action === 'create' || plan[i].action === 'update'
      )
      for (const row of pending) writes.stage(row)
      const firstNew = p.lexemes.length
      let counts = { created: 0, updated: 0, skipped: rows.length }
      if (pending.length)
        ctx.edit((current) => {
          if (current !== p) throw new Error('当前项目已切换，请重新计算。')
          counts = writes.commit()
          counts.skipped += rows.length - pending.length
        })
      return { ...result, ...counts, createdIds: p.lexemes.slice(firstNew).map((word) => word.id) }
    },
    write ? 'write' : 'preview'
  )
}

export function soundTools(): McpToolDef[] {
  return [
    engineTool(
      'validate_sound_rules',
      '检查临时规则或已存音变，返回行号、错误、警告与阶段。rules 和 ruleSetId 至少给一个，同时提供时按该规则集绑定的语言检查临时规则。',
      ruleFields,
      [],
      (a, ctx, p) => {
        const { lang, program } = compile(p, ctx, a)
        return bounded({ languageId: lang.id, ...summary(program) })
      }
    ),
    engineTool(
      'convert_sound_rules',
      '将 SCA²、Lexicanter 或音变姬的规则文本转换成千语集格式，并检查转换结果。不会保存。',
      {
        languageId,
        format: choice('原始规则格式', ['sca2', 'lexicanter', 'yinbianji']),
        text: stringField('原规则全文；音变姬填写 Rule 部分', 24000),
        category: stringField('音变姬 Category 部分', 8000),
        replace: stringField('音变姬 Replace 部分', 8000)
      },
      ['format', 'text'],
      (a, ctx, p) => {
        if (a.format !== 'yinbianji' && (a.category || a.replace))
          throw new Error('只有音变姬格式支持 category 和 replace。')
        const lang = language(p, ctx, a.languageId)
        const rules =
          a.format === 'sca2'
            ? fromSca2(a.text)
            : a.format === 'lexicanter'
              ? fromLexicanter(a.text)
              : fromYinbianji(a.category, a.replace, a.text)
        return bounded({
          languageId: lang.id,
          rules,
          ...summary(parseRuleText(rules, languageParseOptions(lang, p)))
        })
      }
    ),
    engineTool(
      'preview_sound_changes',
      '按临时 rules 或已存 ruleSetId 逐词试算，返回阶段和逐行轨迹。同时提供两者时，对照已存版本和试改版本的结果，不保存规则。',
      {
        ...ruleFields,
        ...stageFields,
        words,
        trace: flag('包含逐行修改轨迹，每词最多 100 步', true)
      },
      ['words'],
      (a, ctx, p) => {
        const { lang, program, saved, options } = compile(p, ctx, a)
        const runOptions = execution(program, a.fromStage, a.toStage)
        const old = saved && a.rules ? parseRuleText(saved.text, options) : null
        if (old) execution(old, a.fromStage, a.toStage)
        const guard = ({ text }: { text: string }): void => {
          if (text.length > 4096) throw new Error('某一步产生了过长的词形，请检查规则。')
        }
        return bounded({
          languageId: lang.id,
          ...summary(program),
          results: a.words.map((input) => {
            const r = runRules(program, input, {
              ...runOptions,
              trace: a.trace,
              observeExecution: guard
            })
            const before = old
              ? runRules(old, input, { ...runOptions, trace: false, observeExecution: guard })
                  .output
              : undefined
            return {
              input,
              output: r.output,
              stages: r.stages,
              ...(old ? { before, changed: before !== r.output } : {}),
              ...(a.trace ? { trace: r.trace.slice(0, 100), traceCount: r.trace.length } : {})
            }
          })
        })
      }
    ),
    engineTool(
      'sound_chain',
      '追踪样词的音段来源、分裂、合流、插入和脱落，返回阶段、节点、分页的边和证据。可用 availableStages 返回的 id 指定显示阶段。',
      {
        ...ruleFields,
        words: list('追踪用的样词，每词最多 80 个字符', 20, 80),
        stageIds: list(
          '按执行顺序显示的阶段 id，至少两个，默认选择阶段标记与必要的首尾点',
          32,
          160,
          true
        ),
        evidenceLimit: integer('每条边保留多少个例证', 0, 5, 1),
        offset,
        limit
      },
      ['words'],
      (a, ctx, p) => {
        const { lang, program } = compile(p, ctx, a)
        execution(program)
        if (program.steps.length > 500) throw new Error('音变链一次最多分析 500 步，请缩短规则。')
        const trace = traceSoundChain(
          program,
          a.words.map((word, i) => ({ id: String(i), word })),
          lang.phonemes.map((p) => p.symbol)
        )
        const ids = a.stageIds.length ? a.stageIds : trace.defaultStageIds
        if (ids.length < 2 || ids.length > 32)
          throw new Error('请用 stageIds 选择 2 至 32 个阶段。')
        for (const id of ids) byId(trace.stages, id, '音变链阶段')
        const graph = projectSoundChain(trace, ids)
        const edges = graph.edges
          .slice(a.offset, a.offset + a.limit)
          .map(({ evidence, ...edge }) => ({
            ...edge,
            evidenceCount: evidence.length,
            evidence: evidence.slice(0, a.evidenceLimit)
          }))
        const used = new Set(edges.flatMap((e) => [e.source, e.target]))
        return bounded({
          languageId: lang.id,
          availableStages: trace.stages,
          stages: graph.stages,
          skippedSamples: trace.skippedSamples,
          offset: a.offset,
          totalEdges: graph.edges.length,
          edges,
          nodes: graph.nodes.filter((n) => used.has(n.id))
        })
      }
    ),
    evolutionTool(false),
    evolutionTool(true)
  ]
}
