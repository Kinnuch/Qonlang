import type { InflectedForm, Language, Lexeme, Paradigm, Project } from '$lib/core/model'
import { paradigmInLanguage } from '$lib/core/paradigmBindings'
import { applyFormPlans, planParadigmDerivation } from '$lib/core/paradigmForms'
import {
  extraSlotKeys,
  makeBatchContext,
  paradigmsFor,
  paradigmSlots,
  reconcileSlot
} from '$lib/engine/morph'
import { paradigmAffixes, reverseDerive } from '$lib/engine/morph/reverse'
import { canonicalG } from '$lib/ipa/equivalence'
import type { McpToolDef } from './tools'
import {
  bounded,
  byId,
  choice,
  engineTool,
  entries,
  language,
  languageId,
  lexemeIds,
  limit,
  offset,
  stringField,
  words
} from './engineArgs'

const paradigmFields = {
  languageId,
  lexemeIds,
  paradigmId: stringField('指定已绑定到这些词条的构形 id')
}

/** 先估算槽位笛卡尔积，避免仅输出几行就展开巨大的维度组合。 */
function checkSize(p: Project, paradigms: Paradigm[], count = 1): void {
  let total = 0
  for (const paradigm of paradigms) {
    let slots = 1
    for (const id of paradigm.dimensionIds) {
      slots *= p.categories.find((c) => c.id === id)?.values.length ?? 1
      if (slots > 5000) throw new Error('构形维度组合过多，单套构形最多处理 5000 个槽位。')
    }
    total += slots + extraSlotKeys(paradigm).length
  }
  if (total * count > 20000) throw new Error('这批词条的构形槽位过多，请减少词条数量。')
}

function selected(
  p: Project,
  lang: Language,
  ids: string[],
  paradigmId: string
): { paradigm: Paradigm; selected: Lexeme[] } {
  const paradigm = byId(p.paradigms, paradigmId, '构形')
  const selected = entries(p, lang, ids)
  const used = new Set<Paradigm>()
  for (const word of selected) {
    const bindings = paradigmsFor(p, word)
    if (!bindings.some((b) => b.paradigm.id === paradigm.id))
      throw new Error(`词条 ${word.id} 没有绑定该构形。`)
    for (const binding of bindings) used.add(binding.paradigm)
  }
  checkSize(p, [...used], selected.length)
  return { paradigm, selected }
}

function brief(form: InflectedForm | undefined): Record<string, unknown> | null {
  return form
    ? {
        surface: form.surface,
        ipa: form.ipa,
        manual: !form.derived || form.override,
        generatedBy: form.generatedBy,
        retainedFrom: form.retainedFrom
      }
    : null
}

function paradigmTool(write: boolean): McpToolDef {
  return engineTool(
    write ? 'apply_paradigm' : 'preview_paradigm',
    (write
      ? '批量推导并写回指定词条的构形，同时迁移对应的词源引用。'
      : '预览批量推导的实际词形、保留项、移动项和删除项，不写入。') +
      '默认把原有词形另行保留。请先用相同参数预览，确认保留策略。',
    {
      ...paradigmFields,
      retention: choice(
        'preserve-all 另存旧值，replace-matching 替换成功生成的同槽值，replace-all 删除本构形的所有旧值再生成',
        ['preserve-all', 'replace-matching', 'replace-all']
      )
    },
    ['paradigmId', 'lexemeIds'],
    (a, ctx, p) => {
      const lang = language(p, ctx, a.languageId)
      const { paradigm, selected: words } = selected(p, lang, a.lexemeIds, a.paradigmId)
      // 引擎在只读项目上不创建写入计划。预览给它一个局部外壳，原项目一直保持只读。
      const view = p.meta.readOnly && !write ? { ...p, meta: { ...p.meta, readOnly: false } } : p
      const context = makeBatchContext(view, lang)
      const plans = words.map((word) => {
        const plan = planParadigmDerivation(context, word, paradigm, a.retention)
        if (!plan) throw new Error(`无法为词条 ${word.id} 推导这套构形。`)
        if (write && plan.diagnostics.length)
          throw new Error(`词条 ${word.id} 的推导未完成：${plan.diagnostics[0]}`)
        if (write && !plan.generated)
          throw new Error(`词条 ${word.id} 未生成任何词形，整批未写入。`)
        // 无变化的格沿用原对象，使重复的同槽替换不会制造额外修改。
        for (const [key, form] of Object.entries(plan.forms)) {
          const old = Object.hasOwn(word.forms, key) ? word.forms[key] : undefined
          if (old && old !== form && JSON.stringify(old) === JSON.stringify(form))
            plan.forms[key] = old
        }
        return plan
      })
      const result = bounded({
        paradigmId: paradigm.id,
        languageId: lang.id,
        retention: a.retention,
        results: plans.map(({ word, forms, generated, preserved, removed, moves, diagnostics }) => {
          const keys = new Set([...Object.keys(word.forms), ...Object.keys(forms)])
          const changes = [...keys].flatMap((key) => {
            const old = Object.hasOwn(word.forms, key) ? word.forms[key] : undefined
            const next = Object.hasOwn(forms, key) ? forms[key] : undefined
            return old === next ? [] : [{ key, before: brief(old), after: brief(next) }]
          })
          return {
            id: word.id,
            lemma: word.lemma,
            generated,
            preserved,
            removed,
            diagnostics,
            moves: [...moves],
            changes
          }
        })
      })
      if (!write) return result
      let changed = 0
      if (result.results.some((r) => r.changes.length))
        ctx.edit((current) => {
          if (current !== p) throw new Error('当前项目已切换，请重新计算。')
          changed = applyFormPlans(current, plans)
        })
      return { ...result, changed }
    },
    write ? 'write' : 'preview'
  )
}

export function morphologyTools(): McpToolDef[] {
  return [
    paradigmTool(false),
    paradigmTool(true),
    engineTool(
      'reconcile_paradigm',
      '分页核对构形推导与指定词条中手填或覆盖的词形，按槽位给出一致、不一致、缺失数量和差异例子。',
      {
        ...paradigmFields,
        variantId: stringField('要核对的构形变体 id，省略时核对基础构形'),
        offset,
        limit
      },
      ['paradigmId', 'lexemeIds'],
      (a, ctx, p) => {
        const lang = language(p, ctx, a.languageId)
        const { paradigm, selected: words } = selected(p, lang, a.lexemeIds, a.paradigmId)
        if (a.variantId) byId(paradigm.variants, a.variantId, '构形变体')
        const context = makeBatchContext(p, lang)
        const slots = paradigmSlots(
          paradigm,
          p.categories,
          p.settings.glossLanguages,
          true,
          !p.settings.complexSlots
        )
        return bounded({
          languageId: lang.id,
          paradigmId: paradigm.id,
          total: slots.length,
          offset: a.offset,
          results: slots
            .slice(a.offset, a.offset + a.limit)
            .map((slot) => reconcileSlot(context, words, paradigm, slot, a.variantId || null))
        })
      }
    ),
    engineTool(
      'reverse_derive',
      '从表层词剥离已有构形的字面前后缀，在当前语言的词头和词干中查找首个候选，返回词条 id、词缀和槽位。结果仅作反推线索。',
      { languageId, words },
      ['words'],
      (a, ctx, p) => {
        const lang = language(p, ctx, a.languageId)
        const paradigms = p.paradigms.filter((paradigm) => paradigmInLanguage(paradigm, lang.id))
        checkSize(p, paradigms)
        const affixes = paradigmAffixes({ ...p, paradigms }, lang.id)
        const index = new Map<string, string>()
        const normalize = (value: string): string =>
          canonicalG(value.trim().normalize('NFC').toLowerCase())
        for (const word of p.lexemes)
          if (word.languageId === lang.id)
            for (const value of [word.lemma, ...Object.values(word.stems)]) {
              const key = normalize(value)
              if (key && !index.has(key)) index.set(key, word.id)
            }
        return bounded({
          languageId: lang.id,
          results: a.words.map((input) => ({
            input,
            hit: reverseDerive(input, affixes, (value) => index.get(normalize(value)) ?? null)
          }))
        })
      }
    )
  ]
}
