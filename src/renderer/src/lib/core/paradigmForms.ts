import { etymologyPaths } from './etymologyPaths'
import { slotWriting } from './formWriting'
import type { FormOrigin, InflectedForm, Lexeme, Paradigm, Project } from './model'
import { now } from './factory'
import {
  deriveLexemeForms,
  formOriginKey,
  generateFormWithDiagnostics,
  lexemeSlots,
  paradigmsFor,
  type LexemeSlot,
  type MorphContext
} from '$lib/engine/morph'

export function resetFormSurfaces(ctx: MorphContext, word: Lexeme, keys: readonly string[]): void {
  const kept = new Map(keys.map((key) => [key, slotWriting(word.forms[key])]))
  for (const key of keys) delete word.forms[key]
  deriveLexemeForms(ctx, word)
  for (const [key, writing] of kept) {
    if (!Object.keys(writing).length) continue
    const form = (word.forms[key] ??= { surface: '', derived: true, override: false, trace: [] })
    Object.assign(form, writing)
  }
}

export type DeriveRetention = 'preserve-all' | 'replace-matching' | 'replace-all'
export interface FormPlan {
  word: Lexeme
  forms: Record<string, InflectedForm>
  moves: Map<string, string>
  generated: number
  preserved: number
  removed: number
  diagnostics: string[]
}
export type FormRowRef = { kind: 'slot'; origin: FormOrigin } | { kind: 'custom'; key: string }
export interface FormRowOption {
  id: string
  ref: FormRowRef
  label: string
  available: number
}
export const formRowId = (ref: FormRowRef): string =>
  ref.kind === 'slot' ? 'slot:' + formOriginKey(ref.origin) : 'custom:' + JSON.stringify(ref.key)
export const slotOrigin = (row: LexemeSlot): FormOrigin => ({
  paradigmId: row.lp.paradigm.id,
  slotKey: row.slot.key,
  variantId: row.lp.variantId
})
const own = (forms: Record<string, InflectedForm>, key: string): InflectedForm | undefined =>
  Object.hasOwn(forms, key) ? forms[key] : undefined
const put = (forms: Record<string, InflectedForm>, key: string, form: InflectedForm): void => {
  Object.defineProperty(forms, key, {
    value: form,
    writable: true,
    enumerable: true,
    configurable: true
  })
}
const copyForms = (word: Lexeme): Record<string, InflectedForm> =>
  Object.fromEntries(Object.entries(word.forms))
const rowIndex = (project: Project, word: Lexeme): Map<string, LexemeSlot> =>
  new Map(
    lexemeSlots(project, word, project.settings.glossLanguages, true).map((row) => [row.key, row])
  )
function extraKey(
  forms: Record<string, InflectedForm>,
  reserved: ReadonlySet<string>,
  from: string
): string {
  if (!Object.hasOwn(forms, from) && !reserved.has(from)) return from
  for (let n = 2; ; n++) {
    const key = from + ' (' + n + ')'
    if (!Object.hasOwn(forms, key) && !reserved.has(key)) return key
  }
}
function retain(form: InflectedForm, origin?: FormOrigin): InflectedForm {
  const { generatedBy: _generated, ...rest } = form
  return {
    ...rest,
    derived: false,
    override: true,
    ...(origin ? { retainedFrom: { ...origin } } : {})
  }
}
function originFor(
  key: string,
  form: InflectedForm,
  rows: ReadonlyMap<string, LexemeSlot>
): FormOrigin | undefined {
  return (
    form.generatedBy ??
    form.retainedFrom ??
    (rows.has(key) ? slotOrigin(rows.get(key)!) : undefined)
  )
}

/** 预计算期间只改临时forms；换项目、取消或失败时没有半批数据写回。 */
export function planParadigmDerivation(
  ctx: MorphContext,
  word: Lexeme,
  paradigm: Paradigm,
  retention: DeriveRetention
): FormPlan | null {
  if (
    ctx.project.meta.readOnly ||
    paradigm.appliesToAll ||
    !paradigmsFor(ctx.project, word).some((lp) => lp.paradigm.id === paradigm.id)
  )
    return null
  const allRows = rowIndex(ctx.project, word),
    reserved = new Set(allRows.keys())
  const forms = copyForms(word),
    moves = new Map<string, string>(),
    originals = Object.entries(word.forms)
  let preserved = 0,
    removed = 0,
    generated = 0
  if (retention !== 'replace-matching') {
    for (const [key, form] of originals) {
      const origin = originFor(key, form, allRows)
      if (origin?.paradigmId !== paradigm.id) continue
      if (retention === 'preserve-all' && form.retainedFrom && !reserved.has(key)) continue
      delete forms[key]
      if (retention === 'preserve-all') {
        const to = extraKey(forms, reserved, key)
        put(forms, to, retain(form, origin))
        if (to !== key) moves.set(key, to)
        preserved++
      } else removed++
    }
  }
  const work: Lexeme = { ...word, forms }
  const priorByOrigin = new Map(
    originals.flatMap(([key, form]) => {
      const origin = originFor(key, form, allRows)
      return origin && !form.retainedFrom ? [[formOriginKey(origin), form] as const] : []
    })
  )
  const produced = new Set<string>(),
    producedOrigins = new Map<string, string>(),
    temporary = new Set<string>(),
    diagnostics: string[] = []
  for (const row of lexemeSlots(ctx.project, work)) {
    if (row.lp.paradigm.id !== paradigm.id) continue
    const signature = formOriginKey(slotOrigin(row))
    if (retention === 'replace-matching' && !own(forms, row.key)) {
      const previous = priorByOrigin.get(signature)
      if (previous) {
        put(forms, row.key, previous)
        temporary.add(row.key)
      }
    }
    const result = generateFormWithDiagnostics(ctx, work, paradigm, row.slot, row.lp.variantId)
    diagnostics.push(...result.diagnostics)
    if (!result.generated) continue
    const g = result.generated
    put(forms, row.key, {
      ...slotWriting(priorByOrigin.get(signature) ?? own(forms, row.key)),
      surface: g.surface,
      derived: true,
      override: false,
      trace: g.trace,
      generatedBy: slotOrigin(row),
      ...(g.ipa ? { ipa: g.ipa } : {})
    })
    produced.add(row.key)
    producedOrigins.set(signature, row.key)
    generated++
  }
  if (retention === 'replace-matching') {
    for (const key of temporary) if (!produced.has(key)) delete forms[key]
    for (const [key, form] of originals) {
      const origin = originFor(key, form, allRows)
      if (origin?.paradigmId !== paradigm.id) continue
      if (form.retainedFrom && !allRows.has(key)) continue
      const replacement = producedOrigins.get(formOriginKey(origin))
      if (replacement !== undefined) {
        if (key !== replacement) {
          if (!produced.has(key)) delete forms[key]
          moves.set(key, replacement)
        }
        continue
      }
      if (produced.has(key)) continue
      put(forms, key, retain(form, origin))
      preserved++
    }
  }
  return {
    word,
    forms,
    moves,
    generated,
    preserved,
    removed,
    diagnostics: [...new Set(diagnostics)]
  }
}

/** 一次性索引与写回，再扫描一次词源引用；不会按每个词重复扫描整份词库。 */
export function applyFormPlans(project: Project, plans: readonly FormPlan[]): number {
  if (project.meta.readOnly) return 0
  const current = new Set(project.lexemes),
    moved = new Map<string, Map<string, string>>()
  let changed = 0
  for (const plan of plans) {
    if (!current.has(plan.word)) continue
    const old = Object.entries(plan.word.forms),
      next = Object.entries(plan.forms)
    if (
      old.length === next.length &&
      old.every(([key, value], i) => key === next[i][0] && value === next[i][1])
    )
      continue
    plan.word.forms = plan.forms
    plan.word.updatedAt = now()
    changed++
    if (plan.moves.size) moved.set(plan.word.id, plan.moves)
  }
  if (moved.size)
    for (const owner of [...project.lexemes, ...project.morphemes])
      for (const path of etymologyPaths(owner))
        for (const source of path.sources)
          if (source.kind === 'lexeme' && source.formKey) {
            const to = moved.get(source.id)?.get(source.formKey)
            if (to) source.formKey = to
          }
  return changed
}

/** 切换绑定前记住槽的真实归属，之后重排键；手填值也不会移花接木到同名的另一构形。 */
export function preserveFormAssociations(
  project: Project,
  words: readonly Lexeme[],
  change: () => void
): void {
  if (project.meta.readOnly) return
  const current = new Set(project.lexemes)
  const before = words
    .filter((word) => current.has(word))
    .map((word) => ({
      word,
      primary: paradigmsFor(project, word).find((lp) => lp.primary)?.paradigm.id,
      variant: word.paradigmVariantId,
      rows: rowIndex(project, word),
      forms: Object.entries(word.forms)
    }))
  change()
  const plans: FormPlan[] = []
  for (const item of before) {
    if (
      item.primary !== paradigmsFor(project, item.word).find((lp) => lp.primary)?.paradigm.id &&
      item.word.paradigmVariantId === item.variant
    )
      item.word.paradigmVariantId = null
    const after = rowIndex(project, item.word)
    const byOrigin = new Map([...after].map(([key, row]) => [formOriginKey(slotOrigin(row)), key]))
    const moving = item.forms.filter(([key]) => item.rows.has(key))
    const colliding = item.forms.filter(([key]) => !item.rows.has(key) && after.has(key))
    if (
      !colliding.length &&
      !moving.some(([key]) => byOrigin.get(formOriginKey(slotOrigin(item.rows.get(key)!))) !== key)
    )
      continue
    const forms = copyForms(item.word),
      moves = new Map<string, string>(),
      reserved = new Set(after.keys())
    for (const [key] of moving) delete forms[key]
    for (const [from, form] of colliding) {
      delete forms[from]
      const to = extraKey(forms, reserved, from)
      put(forms, to, retain(form, originFor(from, form, item.rows)))
      if (to !== from) moves.set(from, to)
    }
    for (const [from, form] of moving) {
      const origin = originFor(from, form, item.rows)!
      const destination = byOrigin.get(formOriginKey(origin))
      if (destination) {
        const collision = own(forms, destination)
        if (collision) {
          delete forms[destination]
          const spare = extraKey(forms, reserved, destination)
          put(forms, spare, retain(collision, originFor(destination, collision, item.rows)))
          moves.set(destination, spare)
        }
        put(forms, destination, { ...form, generatedBy: { ...origin } })
        if (destination !== from) moves.set(from, destination)
      } else {
        const to = extraKey(forms, reserved, from)
        put(forms, to, retain(form, origin))
        if (to !== from) moves.set(from, to)
      }
    }
    plans.push({
      word: item.word,
      forms,
      moves,
      generated: 0,
      preserved: 0,
      removed: 0,
      diagnostics: []
    })
  }
  applyFormPlans(project, plans)
}

export function formRowOptions(project: Project, words: readonly Lexeme[]): FormRowOption[] {
  const options = new Map<string, FormRowOption>()
  const add = (ref: FormRowRef, label: string): void => {
    const id = formRowId(ref),
      found = options.get(id)
    if (found) found.available++
    else options.set(id, { id, ref, label, available: 1 })
  }
  for (const word of words) {
    const rows = rowIndex(project, word)
    for (const row of rows.values()) {
      const p = row.lp.paradigm,
        name =
          project.settings.glossLanguages.map((lang) => p.name[lang]).find(Boolean) ??
          Object.values(p.name).find(Boolean) ??
          ''
      const variant = row.lp.variantId
        ? p.variants.find((v) => v.id === row.lp.variantId)?.name
        : p.baseVariantName
      add(
        { kind: 'slot', origin: slotOrigin(row) },
        [name, variant, row.slot.label].filter(Boolean).join(' · ')
      )
    }
    for (const key of Object.keys(word.forms)) if (!rows.has(key)) add({ kind: 'custom', key }, key)
  }
  return [...options.values()]
}

/** 预设行按稳定构形/变体/槽ID操作；自定义行按名称操作，互不猜测或覆盖。 */
export function updateFormRows(
  project: Project,
  words: readonly Lexeme[],
  refs: readonly FormRowRef[],
  operation: 'add' | 'remove',
  names: readonly string[] = []
): { words: number; rows: number } {
  if (project.meta.readOnly) return { words: 0, rows: 0 }
  const current = new Set(project.lexemes),
    unique = new Map(refs.map((ref) => [formRowId(ref), ref]))
  if (operation === 'add')
    for (const key of names.map((n) => n.trim()).filter(Boolean))
      unique.set(formRowId({ kind: 'custom', key }), { kind: 'custom', key })
  let affected = 0,
    count = 0
  for (const word of words) {
    if (!current.has(word)) continue
    const rows = rowIndex(project, word),
      byOrigin = new Map([...rows].map(([key, row]) => [formOriginKey(slotOrigin(row)), key]))
    const forms = copyForms(word),
      hidden = new Map(
        (word.hiddenFormSlots ?? []).map((origin) => [formOriginKey(origin), origin])
      )
    const generatedKeys = new Map<string, string[]>()
    for (const [name, form] of Object.entries(forms))
      if (form.generatedBy) {
        const signature = formOriginKey(form.generatedBy),
          keys = generatedKeys.get(signature) ?? []
        keys.push(name)
        generatedKeys.set(signature, keys)
      }
    let changed = false
    for (const ref of unique.values()) {
      if (ref.kind === 'slot') {
        const signature = formOriginKey(ref.origin),
          key = byOrigin.get(signature)
        if (key === undefined) continue
        if (operation === 'remove') {
          const doomed = new Set(
            (generatedKeys.get(signature) ?? []).filter((name) => own(forms, name))
          )
          const form = own(forms, key),
            declared = form?.generatedBy ?? form?.retainedFrom
          if (form && (!declared || formOriginKey(declared) === signature)) doomed.add(key)
          if (!hidden.has(signature) || doomed.size) {
            count++
            changed = true
          }
          hidden.set(signature, { ...ref.origin })
          for (const name of doomed) delete forms[name]
        } else if (hidden.delete(signature)) {
          count++
          changed = true
        }
      } else {
        if (rows.has(ref.key)) continue
        if (operation === 'remove') {
          if (Object.hasOwn(forms, ref.key)) {
            delete forms[ref.key]
            count++
            changed = true
          }
        } else if (!Object.hasOwn(forms, ref.key)) {
          put(forms, ref.key, { surface: '', derived: false, override: true, trace: [] })
          count++
          changed = true
        }
      }
    }
    if (!changed) continue
    word.forms = forms
    if (hidden.size) word.hiddenFormSlots = [...hidden.values()]
    else delete word.hiddenFormSlots
    word.updatedAt = now()
    affected++
  }
  return { words: affected, rows: count }
}
