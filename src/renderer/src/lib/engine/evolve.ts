/**
 * 整库演化：把源语言的全部词条用规则集推到目标语言，建立词源链接。
 * 先 plan 出预览，再 apply 写入；已由同一源词生成的目标词按需更新而不是重复建。
 */
import type { Id, Lexeme, Morpheme, Project, RuleSet } from '$lib/core/model'
import { createLexeme, now } from '$lib/core/factory'
import { etymologyPaths } from '$lib/core/etymologyPaths'
import { lexemePosIds } from '$lib/core/pos'
import { runRulesOnText, stripStress, type RuleProgram } from '$lib/engine/sca'
import { lexemeStress, morphemeStress } from '$lib/core/stressInfo'
import { canonicalG, gEquivalent } from '$lib/ipa/equivalence'

export interface EvolveOptions {
  ruleSet: RuleSet
  program: RuleProgram
  sourceLanguageId: Id
  targetLanguageId: Id
  /** 输入已是该阶段的形式（空 = 从头） */
  startAt?: string
  /** 推到该阶段为止（空 = 到底） */
  stopAt?: string
  /** 输入来源：词条的词头、某个词干槽，或源语言的语素表（词根） */
  inputField?: { kind: 'lemma' } | { kind: 'stem'; name: string } | { kind: 'morpheme' }
  /** 只处理这些词类（空 = 全部） */
  posIds?: Id[]
}

export interface EvolveRow {
  source: Lexeme | Morpheme
  sourceKind: 'lexeme' | 'morpheme'
  input: string
  output: string
  /** 目标语言里已由该源词派生出的词条 */
  existing: Lexeme | null
  /** 目标语言里词头恰好相同但没有词源链接的词条 */
  collision: Lexeme | null
  action: 'create' | 'update' | 'same' | 'skip'
}

function inputOf(l: Lexeme, field: EvolveOptions['inputField']): string {
  if (!field || field.kind !== 'stem') return l.lemma
  return l.stems[field.name] ?? ''
}

export function planEvolution(
  project: Project,
  o: EvolveOptions,
  progress?: (done: number) => void
): EvolveRow[] {
  const targets = project.lexemes.filter((l) => l.languageId === o.targetLanguageId)
  const morphemeMode = o.inputField?.kind === 'morpheme'
  const bySource = new Map<Id, Lexeme>()
  const ambiguous = new Set<Id>()
  // 合并后各条演化路径共用一个词头。任何路径命中都算已有派生词，但不能靠一个来源改写其他路径的终点。
  for (const target of targets) {
    for (const path of etymologyPaths(target)) {
      for (const src of path.sources) {
        if (src.kind !== (morphemeMode ? 'morpheme' : 'lexeme')) continue
        const hit = bySource.get(src.id)
        if (hit && hit !== target) ambiguous.add(src.id)
        else bySource.set(src.id, target)
      }
    }
  }
  const byLemma = new Map<string, Lexeme>()
  for (const t of targets) {
    const key = canonicalG(t.lemma)
    if (!byLemma.has(key)) byLemma.set(key, t)
  }
  const rows: EvolveRow[] = []
  const sources: (Lexeme | Morpheme)[] = morphemeMode
    ? project.morphemes.filter((m) => m.languageId === o.sourceLanguageId)
    : project.lexemes.filter((l) => l.languageId === o.sourceLanguageId)
  for (const [index, l] of sources.entries()) {
    progress?.(index + 1)
    // 复合词类里有这个词类、某个义项是这个词类的词也算
    if (
      !morphemeMode &&
      o.posIds?.length &&
      !lexemePosIds(project, l as Lexeme).some((id) => o.posIds!.includes(id))
    )
      continue
    const input = morphemeMode ? (l as Morpheme).form : inputOf(l as Lexeme, o.inputField)
    if (!input.trim()) continue
    let output = ''
    try {
      // 词头里有空格时每个词各自演化，跟测试台一样：`#` 是每个词自己的词首词尾
      output = runRulesOnText(o.program, input, {
        startAt: o.startAt || undefined,
        stopAt: o.stopAt || undefined,
        // 勾了「对重音影响」的词条、语素：词类与特殊重音交给重音规则
        word: morphemeMode
          ? morphemeStress(project, l as Morpheme)
          : lexemeStress(project, l as Lexeme)
      })
      // 写进词库的是拼写：规则集里标的重音记号不带过去
      if (o.program.hasStress) output = stripStress(output)
    } catch {
      output = ''
    }
    const existing = bySource.get(l.id) ?? null
    const collision = !existing ? (byLemma.get(canonicalG(output)) ?? null) : null
    let action: EvolveRow['action'] = 'create'
    if (!output || ambiguous.has(l.id)) action = 'skip'
    else if (existing) {
      if (gEquivalent(existing.lemma, output)) action = 'same'
      else action = existing.alternativeEtymologies?.length ? 'skip' : 'update'
    } else if (collision) action = 'skip'
    rows.push({
      source: l,
      sourceKind: morphemeMode ? 'morpheme' : 'lexeme',
      input,
      output,
      existing,
      collision,
      action
    })
  }
  return rows
}

export interface ApplyOptions {
  /** 复制义项与标签到新词 */
  copySenses: boolean
  /** 更新已派生词的词头（否则只新建） */
  updateExisting: boolean
  /** 有词头冲突时也新建（否则跳过） */
  createOnCollision: boolean
}

/** 分批准备独立的新词和已有词的最小更新，直到提交前都不写工程。 */
export function prepareEvolutionWrites(
  project: Project,
  o: EvolveOptions,
  a: ApplyOptions
): {
  stage: (row: EvolveRow) => void
  commit: () => { created: number; updated: number; skipped: number }
} {
  const added: Lexeme[] = []
  const edits = new Map<Lexeme, { lemma: string; stages: Lexeme['etymology']['stages'] }>()
  let created = 0,
    updated = 0,
    skipped = 0
  const stamp = now()
  function stage(r: EvolveRow): void {
    if (!r.output) {
      skipped++
      return
    }
    if (r.existing) {
      const previous = edits.get(r.existing) ?? r.existing
      if (
        a.updateExisting &&
        r.action === 'update' &&
        !r.existing.alternativeEtymologies?.length &&
        previous.lemma !== r.output
      ) {
        const stages = edits.get(r.existing)?.stages ?? [...r.existing.etymology.stages]
        if (!stages.some((x) => gEquivalent(x.form, r.input)))
          stages.unshift({ id: crypto.randomUUID(), form: r.input, type: 'soundChange', notes: '' })
        edits.set(r.existing, { lemma: r.output, stages })
        updated++
      } else skipped++
      return
    }
    if (r.collision && !a.createOnCollision) {
      skipped++
      return
    }
    const l = createLexeme(o.targetLanguageId, r.output)
    if (r.sourceKind === 'lexeme') {
      const src = r.source as Lexeme
      l.posId = src.posId
      l.features = { ...src.features }
      l.etymology = {
        type: 'inherited',
        sources: [{ kind: 'lexeme', id: src.id }],
        stages:
          r.input === src.lemma
            ? []
            : [{ id: crypto.randomUUID(), form: r.input, type: 'soundChange', notes: '' }],
        notes: o.ruleSet.name
      }
      if (a.copySenses) {
        l.senses = src.senses.map((s) => ({
          ...s,
          id: crypto.randomUUID(),
          definition: { ...s.definition },
          tags: [...s.tags],
          dialectIds: [],
          examples: []
        }))
        l.tags = [...src.tags]
      }
    } else {
      const src = r.source as Morpheme
      l.etymology = {
        type: 'inherited',
        sources: [{ kind: 'morpheme', id: src.id }],
        stages:
          r.input === src.form
            ? []
            : [{ id: crypto.randomUUID(), form: r.input, type: 'soundChange', notes: '' }],
        notes: o.ruleSet.name
      }
      if (a.copySenses) {
        if (Object.values(src.meaning).some(Boolean)) l.senses[0].definition = { ...src.meaning }
        l.tags = [...src.tags]
      }
    }
    added.push(l)
    created++
  }
  function commit(): { created: number; updated: number; skipped: number } {
    for (const [word, update] of edits) {
      word.lemma = update.lemma
      word.etymology.stages = update.stages
      word.updatedAt = stamp
    }
    for (const word of added) project.lexemes.push(word)
    return { created, updated, skipped }
  }
  return { stage, commit }
}

export function applyEvolution(
  project: Project,
  rows: EvolveRow[],
  o: EvolveOptions,
  a: ApplyOptions
): { created: number; updated: number; skipped: number } {
  const writes = prepareEvolutionWrites(project, o, a)
  for (const row of rows) writes.stage(row)
  return writes.commit()
}
