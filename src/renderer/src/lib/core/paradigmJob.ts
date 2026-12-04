import { planEvolution, type EvolveOptions, type EvolveRow } from '$lib/engine/evolve'
import { parseRuleText } from '$lib/engine/sca'
import { languageParseOptions } from '$lib/engine/phon'
import type { Id, InflectedForm, Lexeme, Project } from './model'
import { planParadigmDerivation, type DeriveRetention, type FormPlan } from './paradigmForms'
import { makeBatchContext, paradigmSlots, reconcileSlot, type SlotReport } from '$lib/engine/morph'
import { checkConsistency, groupIssues, type IssueGroup } from '$lib/engine/consistency'

export type EvolveJob = Omit<EvolveOptions, 'program' | 'ruleSet'> & {
  kind: 'evolve'
  ruleSetId: Id
  languageId: Id | null
}
export type EvolveRowIds = Omit<EvolveRow, 'source' | 'existing' | 'collision'> & {
  source: Id
  existing: Id | null
  collision: Id | null
}
export type ParadigmJob =
  | EvolveJob
  | { kind: 'derive'; paradigmId: Id; ids: Id[]; retention: DeriveRetention }
  | { kind: 'report'; paradigmId: Id; ids: Id[]; variant: Id | null; language: Id | null }
export type RecordsMessage = { type: 'records'; field: 'lexemes' | 'sentences'; json: string[] }
export type JobMessage =
  { type: 'init'; json: string } | RecordsMessage | { type: 'run'; job: ParadigmJob }
export type WorkerPlan = Omit<FormPlan, 'word' | 'forms'> & {
  wordId: Id
  // 沿用的旧值省掉跨线程复制，顺序仍由输出键序决定。
  entries: [string, InflectedForm | null][]
}
export type BatchResult =
  | { kind: 'evolve'; rows: EvolveRowIds[] }
  | { kind: 'derive'; plans: WorkerPlan[] }
  | { kind: 'report'; rows: SlotReport[]; issues: IssueGroup[] }
export type JobReply =
  | { type: 'progress'; done: number }
  | { type: 'result'; value: BatchResult }
  | { type: 'error'; message: string }

export function* paradigmJobSteps(
  project: Project,
  job: Exclude<ParadigmJob, EvolveJob>
): Generator<number, BatchResult> {
  const para = project.paradigms.find((p) => p.id === job.paradigmId)
  if (!para) throw Error('Missing paradigm')
  const byId = new Map(project.lexemes.map((l) => [l.id, l])),
    words = job.ids.map((id) => byId.get(id)).filter((w): w is Lexeme => !!w)
  const contexts = new Map(project.languages.map((l) => [l.id, makeBatchContext(project, l)]))
  if (job.kind === 'derive') {
    const plans: WorkerPlan[] = []
    for (const [index, word] of words.entries()) {
      const ctx = contexts.get(word.languageId)
      const plan = ctx && planParadigmDerivation(ctx, word, para, job.retention)
      if (plan) {
        const { word: original, forms, ...rest } = plan
        const entries = Object.entries(forms).map(([k, v]): [string, InflectedForm | null] => {
          const old = Object.hasOwn(original.forms, k) && original.forms[k]
          return [k, old && (old === v || JSON.stringify(old) === JSON.stringify(v)) ? null : v]
        })
        plans.push({ ...rest, wordId: word.id, entries })
      }
      yield index + 1
    }
    return { kind: 'derive', plans }
  }
  const groups = new Map<Id, Lexeme[]>()
  for (const word of words) {
    let group = groups.get(word.languageId)
    if (!group) groups.set(word.languageId, (group = []))
    group.push(word)
  }
  const rows: SlotReport[] = []
  const slots = para.appliesToAll
    ? []
    : paradigmSlots(
        para,
        project.categories,
        project.settings.glossLanguages,
        true,
        !project.settings.complexSlots
      )
  for (const [index, slot] of slots.entries()) {
    let total: SlotReport | undefined
    for (const [id, group] of groups) {
      const ctx = contexts.get(id)
      if (!ctx) continue
      const row = reconcileSlot(ctx, group, para, slot, job.variant)
      if (!total) total = row
      else {
        total.same += row.same
        total.diff += row.diff
        total.missing += row.missing
        total.examples.push(...row.examples.slice(0, 30 - total.examples.length))
      }
    }
    if (total) rows.push(total)
    yield index + 1
  }
  return { kind: 'report', rows, issues: groupIssues(checkConsistency(project, job.language)) }
}

export function runParadigmJob(
  project: Project,
  job: ParadigmJob,
  progress: (n: number) => void
): BatchResult {
  if (job.kind === 'evolve') {
    const ruleSet = project.ruleSets.find((r) => r.id === job.ruleSetId)
    if (!ruleSet) throw Error('Missing rule set')
    const lang = project.languages.find((l) => l.id === job.languageId)
    const program = parseRuleText(ruleSet.text, languageParseOptions(lang, project))
    return {
      kind: 'evolve',
      rows: planEvolution(project, { ...job, ruleSet, program }, progress).map((row) => ({
        ...row,
        source: row.source.id,
        existing: row.existing?.id ?? null,
        collision: row.collision?.id ?? null
      }))
    }
  }
  const steps = paradigmJobSteps(project, job)
  for (let next = steps.next(); ; next = steps.next()) {
    if (next.done) return next.value
    progress(next.value)
  }
}

export function restoreWorkerPlans(project: Project, plans: WorkerPlan[]): FormPlan[] {
  const byId = new Map(project.lexemes.map((word) => [word.id, word]))
  return plans.map(({ wordId, entries, ...rest }) => {
    const word = byId.get(wordId)
    if (!word) throw Error('Missing lexeme')
    const forms = Object.fromEntries(entries.map(([key, value]) => [key, value ?? word.forms[key]]))
    return { ...rest, word, forms }
  })
}
