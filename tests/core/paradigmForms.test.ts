import { setFormScript, setFormPrefix, setFormSurface } from '$lib/core/formWriting'
import { describe, expect, it, vi } from 'vitest'
import { createLanguage, createLexeme, createProject, createRuleSet } from '$lib/core/factory'
import type { InflectedForm, Paradigm, Project } from '$lib/core/model'
import {
  ownDefaultParadigmIds,
  posDefaultParadigmIds,
  reorderPosDefaults,
  setPosParadigmDefault
} from '$lib/core/pos'
import {
  deriveLexemeForms,
  formOriginKey,
  lexemeSlotGroups,
  lexemeSlots,
  makeContext,
  orderedLexemeParadigms,
  paradigmDisplayKey,
  paradigmsFor
} from '$lib/engine/morph'
import {
  applyFormPlans,
  formRowOptions,
  planParadigmDerivation,
  resetFormSurfaces,
  preserveFormAssociations,
  slotOrigin,
  updateFormRows
} from '$lib/core/paradigmForms'
import {
  parseProject,
  projectFromFolder,
  projectToFolder,
  serializeProject
} from '$lib/core/serialize'
import {
  runParadigmJob,
  restoreWorkerPlans,
  type JobMessage,
  type JobReply
} from '$lib/core/paradigmJob'
import { computeParadigm } from '$lib/core/paradigmBackground'
function fixture() {
  const project = createProject({
    name: 'Paradigm QA',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.1.6'
  })
  project.settings.glossLanguages = ['en']
  project.categories.push({
    id: 'number',
    name: { en: 'Verb forms' },
    values: [
      { id: 'sg', name: { en: 'Singular' }, abbr: 'SG' },
      { id: 'pl', name: { en: 'Plural' }, abbr: 'PL' }
    ]
  })
  const paradigm = (id: string, suffix: string): Paradigm => ({
    id,
    name: { en: id },
    variants: [{ id: id + '-v', name: 'A very long variant title' }],
    dimensionIds: ['number'],
    disabledSlots: [],
    inheritsFrom: null,
    generators: Object.fromEntries(
      ['sg', 'pl'].map((key) => [
        key,
        {
          kind: 'affix',
          stem: '',
          prefix: '',
          suffix: key === 'sg' ? '' : suffix,
          infix: '',
          infixAt: ''
        }
      ])
    )
  })
  const first = paradigm('first', 's'),
    second = paradigm('second', 't')
  project.paradigms.push(first, second)
  const pos = {
    id: 'verb',
    name: { en: 'Verb' },
    abbr: 'V',
    paradigmId: first.id,
    extraParadigmIds: [second.id]
  }
  project.posList.push(pos)
  const word = createLexeme(project.languages[0].id, 'pa')
  word.posId = pos.id
  const other = createLexeme(word.languageId, 'ka')
  other.posId = pos.id
  project.lexemes.push(word, other)
  return {
    project,
    first,
    second,
    pos,
    word,
    other,
    ctx: makeContext(project, project.languages[0])
  }
}
const stored = (surface: string): InflectedForm => ({
  surface,
  derived: false,
  override: true,
  trace: ['manual'],
  ipa: 'ipa'
})

describe('multiple defaults, stable form rows and derivation retention', () => {
  it('preserves independently editable slot spellings across surface edits, resets and regenerated plans', () => {
    const { project, first, word, ctx } = fixture()
    deriveLexemeForms(ctx, word)
    const key = lexemeSlots(project, word)[1].key
    setFormScript(word.forms[key], 'grid', 'XY')
    setFormScript(word.forms[key], 'other', 'Z')
    setFormPrefix(word.forms[key], 'grid', { form: 'p', output: 'X' })
    setFormSurface(word, key, 'pasta')
    expect(word.forms[key]).toMatchObject({
      surface: 'pasta',
      scriptForms: { grid: 'XY', other: 'Z' },
      scriptPrefixes: { grid: { form: 'p', output: 'X' } }
    })
    resetFormSurfaces(ctx, word, [key])
    expect(word.forms[key]).toMatchObject({
      surface: 'pas',
      derived: true,
      scriptForms: { grid: 'XY' },
      scriptPrefixes: { grid: { form: 'p', output: 'X' } }
    })
    for (const mode of ['preserve-all', 'replace-matching', 'replace-all'] as const) {
      const plan = planParadigmDerivation(ctx, word, first, mode)!
      expect(plan.forms[key].scriptPrefixes).toEqual({ grid: { form: 'p', output: 'X' } })
      expect(plan.forms[key].scriptPrefixes?.grid).not.toBe(word.forms[key].scriptPrefixes?.grid)
    }
    setFormScript(word.forms[key], 'grid', '')
    expect(word.forms[key].scriptForms).toEqual({ other: 'Z' })
    setFormPrefix(word.forms[key], 'grid', { form: '', output: '' })
    expect(word.forms[key].scriptPrefixes).toBeUndefined()
    setFormScript(word.forms[key], 'other', '')
    expect(word.forms[key].scriptForms).toBeUndefined()
  })
  it('keeps legacy one-default semantics, supports explicit no-default, and separates display order from keys', () => {
    const { project, pos, word } = fixture()
    expect(paradigmsFor(project, word).map((lp) => lp.paradigm.id)).toEqual(['first'])
    setPosParadigmDefault(pos, 'second', true)
    expect(posDefaultParadigmIds(project, pos.id)).toEqual(['first', 'second'])
    const keys = lexemeSlots(project, word).map((row) => row.key)
    expect(reorderPosDefaults(pos, 0, 1)).toBe(true)
    expect(orderedLexemeParadigms(project, word).map((lp) => lp.paradigm.id)).toEqual([
      'second',
      'first'
    ])
    expect(lexemeSlots(project, word).map((row) => row.key)).toEqual(keys)
    setPosParadigmDefault(pos, 'first', false)
    setPosParadigmDefault(pos, 'second', false)
    expect(ownDefaultParadigmIds(pos)).toEqual([])
    expect(paradigmsFor(project, word)).toEqual([])
  })
  it('persists explicit default and per-word display order through JSON and folder formats', () => {
    const { project, pos, word } = fixture()
    setPosParadigmDefault(pos, 'second', true)
    word.paradigmOrder = [paradigmDisplayKey('second'), paradigmDisplayKey('first')]
    for (const restored of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      expect(posDefaultParadigmIds(restored, pos.id)).toEqual(['first', 'second'])
      expect(lexemeSlotGroups(restored, restored.lexemes[0]).map((g) => g.lp.paradigm.id)).toEqual([
        'second',
        'first'
      ])
    }
  })
  it('keeps same-name manual cells with their actual paradigm when a default is removed', () => {
    const { project, pos, word } = fixture()
    setPosParadigmDefault(pos, 'second', true)
    const rows = lexemeSlots(project, word),
      a = rows.find((r) => r.lp.paradigm.id === 'first')!,
      b = rows.find((r) => r.lp.paradigm.id === 'second')!
    word.forms[a.key] = stored('first-manual')
    word.forms[b.key] = stored('second-manual')
    preserveFormAssociations(project, [word], () => setPosParadigmDefault(pos, 'first', false))
    const current = lexemeSlots(project, word)[0]
    expect(word.forms[current.key].surface).toBe('second-manual')
    expect(
      Object.entries(word.forms).some(
        ([key, f]) =>
          key !== current.key &&
          f.surface === 'first-manual' &&
          f.retainedFrom?.paradigmId === 'first'
      )
    ).toBe(true)
  })
  it('plans all-preserve without touching data, archives prior forms and updates chosen-form links once applied', () => {
    const { project, first, word, other, ctx } = fixture(),
      row = lexemeSlots(project, word)[1]
    word.forms[row.key] = stored('old')
    other.etymology.sources = [{ kind: 'lexeme', id: word.id, formKey: row.key, form: 'old' }]
    other.alternativeEtymologies = [structuredClone(other.etymology)]
    word.forms.Unrelated = stored('leave')
    const before = JSON.stringify(project),
      plan = planParadigmDerivation(ctx, word, first, 'preserve-all')!
    expect(JSON.stringify(project)).toBe(before)
    expect(plan.forms[row.key].surface).toBe('pas')
    const archived = Object.entries(plan.forms).find(([, f]) => f.surface === 'old')!
    expect(archived[0]).not.toBe(row.key)
    expect(archived[1]).toMatchObject({
      derived: false,
      override: true,
      retainedFrom: { paradigmId: first.id },
      ipa: 'ipa'
    })
    applyFormPlans(project, [plan])
    expect(other.etymology.sources[0]).toMatchObject({ formKey: archived[0], form: 'old' })
    expect(other.alternativeEtymologies[0].sources[0]).toMatchObject({
      formKey: archived[0],
      form: 'old'
    })
    expect(word.forms.Unrelated.surface).toBe('leave')
  })
  it('partial replaces actual outputs but retains obsolete or currently ungeneratable target data', () => {
    const { project, first, word, ctx } = fixture(),
      rows = lexemeSlots(project, word)
    word.forms[rows[1].key] = stored('replace me')
    word.forms.Obsolete = {
      ...stored('old extra'),
      derived: true,
      override: false,
      generatedBy: { paradigmId: first.id, slotKey: 'removed' }
    }
    delete first.generators.sg
    word.forms[rows[0].key] = stored('no current generator')
    const plan = planParadigmDerivation(ctx, word, first, 'replace-matching')!
    expect(plan.forms[rows[1].key].surface).toBe('pas')
    expect(plan.forms[rows[0].key].surface).toBe('no current generator')
    expect(plan.forms.Obsolete.surface).toBe('old extra')
    expect(plan.forms.Obsolete.derived).toBe(false)
    applyFormPlans(project, [plan])
    deriveLexemeForms(ctx, word)
    expect(word.forms.Obsolete.surface).toBe('old extra')
  })
  it('complete replacement clears only target ownership including retained history, preserving unrelated rows', () => {
    const { first, word, ctx } = fixture()
    word.forms.Old = { ...stored('old'), retainedFrom: { paradigmId: first.id, slotKey: 'old' } }
    word.forms.Other = stored('unrelated')
    const plan = planParadigmDerivation(ctx, word, first, 'replace-all')!
    expect(plan.forms.Old).toBeUndefined()
    expect(plan.forms.Other.surface).toBe('unrelated')
    expect(Object.values(plan.forms).some((f) => f.surface === 'pas')).toBe(true)
  })
  it('matches legacy generated data by stable origin while leaving archived historical values alone', () => {
    const { first, word, ctx, project } = fixture(),
      row = lexemeSlots(project, word)[1]
    word.forms.OldLabel = {
      ...stored('old generated'),
      derived: true,
      override: false,
      generatedBy: slotOrigin(row)
    }
    word.forms.History = { ...stored('retained history'), retainedFrom: slotOrigin(row) }
    const plan = planParadigmDerivation(ctx, word, first, 'replace-matching')!
    expect(plan.forms[row.key].surface).toBe('pas')
    expect(plan.forms.OldLabel).toBeUndefined()
    expect(plan.moves.get('OldLabel')).toBe(row.key)
    expect(plan.forms.History.surface).toBe('retained history')
  })
  it('moves an unrelated custom value away from a newly assigned same-name preset', () => {
    const { project, pos, word } = fixture()
    word.forms['second·Singular'] = stored('custom before binding')
    preserveFormAssociations(project, [word], () => setPosParadigmDefault(pos, 'second', true))
    const newRow = lexemeSlots(project, word).find(
      (r) => r.lp.paradigm.id === 'second' && r.slot.key === 'sg'
    )!
    expect(word.forms[newRow.key]).toBeUndefined()
    expect(Object.values(word.forms).some((f) => f.surface === 'custom before binding')).toBe(true)
  })
  it('hides only selected words and the exact preset row, then restores it without changing another table key', () => {
    const { project, pos, word, other, ctx } = fixture()
    setPosParadigmDefault(pos, 'second', true)
    deriveLexemeForms(ctx, word)
    deriveLexemeForms(ctx, other)
    const rows = lexemeSlots(project, word),
      row = rows.find((r) => r.lp.paradigm.id === 'first')!,
      second = rows.find((r) => r.lp.paradigm.id === 'second')!,
      key = second.key
    const ref = { kind: 'slot' as const, origin: slotOrigin(row) }
    expect(updateFormRows(project, [word], [ref], 'remove')).toEqual({ words: 1, rows: 1 })
    expect(
      lexemeSlots(project, word).some(
        (r) => formOriginKey(slotOrigin(r)) === formOriginKey(ref.origin)
      )
    ).toBe(false)
    expect(lexemeSlots(project, other).length).toBe(rows.length)
    expect(lexemeSlots(project, word).find((r) => r.lp.paradigm.id === 'second')!.key).toBe(key)
    deriveLexemeForms(ctx, word)
    expect(word.forms[row.key]).toBeUndefined()
    expect(updateFormRows(project, [word], [ref], 'add')).toEqual({ words: 1, rows: 1 })
    expect(updateFormRows(project, [word], [ref], 'add')).toEqual({ words: 0, rows: 0 })
    expect(lexemeSlots(project, word).length).toBe(rows.length)
  })
  it('adds/removes custom names without overwriting existing contents or guessing a same-name preset', () => {
    const { project, word, other } = fixture()
    word.forms.Custom = stored('keep')
    expect(updateFormRows(project, [word, other], [], 'add', ['Custom', 'Custom', 'New'])).toEqual({
      words: 2,
      rows: 3
    })
    expect(word.forms.Custom.surface).toBe('keep')
    const preset = lexemeSlots(project, word)[0].key
    expect(updateFormRows(project, [word], [], 'add', [preset])).toEqual({ words: 0, rows: 0 })
    expect(
      updateFormRows(project, [word, other], [{ kind: 'custom', key: 'Custom' }], 'remove')
    ).toEqual({ words: 2, rows: 2 })
  })
  it('roundtrips hidden rows and preserved provenance, and rejects readonly or detached targets', () => {
    const { project, first, word, ctx } = fixture(),
      ref = { kind: 'slot' as const, origin: slotOrigin(lexemeSlots(project, word)[0]) }
    word.forms.old = { ...stored('old'), retainedFrom: { paradigmId: first.id, slotKey: 'old' } }
    updateFormRows(project, [word], [ref], 'remove')
    for (const p of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      expect(p.lexemes[0].hiddenFormSlots).toEqual(word.hiddenFormSlots)
      expect(p.lexemes[0].forms.old.retainedFrom).toEqual(word.forms.old.retainedFrom)
      expect(formRowOptions(p, [p.lexemes[0]]).some((r) => r.ref.kind === 'slot')).toBe(true)
    }
    expect(
      updateFormRows(project, [createLexeme(word.languageId, 'detached')], [], 'add', ['x']).words
    ).toBe(0)
    project.meta.readOnly = true
    const before = JSON.stringify(project)
    expect(planParadigmDerivation(ctx, word, first, 'replace-all')).toBeNull()
    expect(updateFormRows(project, [word], [ref], 'add').words).toBe(0)
    expect(JSON.stringify(project)).toBe(before)
  })
  it('preserves same-name manually entered forms when changing the real part of speech', () => {
    const { project, pos, word, second } = fixture()
    const target = { id: 'other-pos', name: { en: 'Other' }, abbr: 'O', paradigmId: second.id }
    project.posList.push(target)
    const key = lexemeSlots(project, word)[0].key
    word.forms[key] = stored('A manual')
    preserveFormAssociations(project, [word], () => {
      word.posId = target.id
    })
    expect(word.forms[lexemeSlots(project, word)[0].key]).toBeUndefined()
    const saved = Object.values(word.forms).find((f) => f.surface === 'A manual')!
    expect(saved.retainedFrom?.paradigmId).toBe(pos.paradigmId)
    const plan = planParadigmDerivation(
      makeContext(project, project.languages[0]),
      word,
      second,
      'replace-all'
    )!
    expect(Object.values(plan.forms).some((f) => f.surface === 'A manual')).toBe(true)
  })
  it('removes stale generated labels by trusted slot identity without deleting separately retained history', () => {
    const { project, word } = fixture(),
      row = lexemeSlots(project, word)[0],
      origin = slotOrigin(row)
    word.forms.OldLabel = {
      ...stored('stale'),
      derived: true,
      override: false,
      generatedBy: origin
    }
    word.forms.History = { ...stored('history'), retainedFrom: origin }
    updateFormRows(project, [word], [{ kind: 'slot', origin }], 'remove')
    expect(word.forms.OldLabel).toBeUndefined()
    expect(word.forms.History.surface).toBe('history')
  })
})

describe('后台构形推导与原有三种保留方式一致', () => {
  for (const retention of ['preserve-all', 'replace-matching', 'replace-all'] as const) {
    it(retention, () => {
      const { project, first, word, other, ctx } = fixture()
      word.forms.Singular = stored('hand')
      const old = structuredClone(project)
      const expected = [word, other].map((w) => planParadigmDerivation(ctx, w, first, retention)!)
      const actual = runParadigmJob(
        structuredClone(project),
        { kind: 'derive', paradigmId: first.id, ids: [word.id, other.id], retention },
        () => {}
      )
      expect(actual.kind).toBe('derive')
      if (actual.kind !== 'derive') throw Error('wrong result')
      expect(project).toEqual(old)
      expect(restoreWorkerPlans(project, structuredClone(actual.plans))).toEqual(expected)
    })
  }
})

it('整库演化 worker 的精简快照保留备选路径，预览与直接计算一致', async () => {
  const { project, word, other } = fixture()
  const target = createLanguage({ name: 'Target' })
  project.languages.push(target)
  const rule = createRuleSet('历史', 'p > f')
  project.ruleSets.push(rule)
  const merged = createLexeme(target.id, 'merged')
  merged.etymology.sources = [{ kind: 'lexeme', id: other.id }]
  merged.alternativeEtymologies = [
    { ...merged.etymology, sources: [{ kind: 'lexeme', id: word.id }] }
  ]
  project.lexemes.push(merged)
  const job = {
    kind: 'evolve' as const,
    sourceLanguageId: word.languageId,
    targetLanguageId: target.id,
    languageId: word.languageId,
    ruleSetId: rule.id
  }
  // 接收真实的分片消息，重建工作线程看到的工程，再调用同一计算入口。
  class Worker {
    private snapshot!: Project
    onmessage!: (ev: { data: JobReply }) => void
    postMessage(message: JobMessage): void {
      if (message.type === 'init') this.snapshot = JSON.parse(message.json)
      else if (message.type === 'records')
        for (const item of message.json) this.snapshot[message.field].push(JSON.parse(item))
      else
        this.onmessage({
          data: { type: 'result', value: runParadigmJob(this.snapshot, message.job, vi.fn()) }
        })
    }
    terminate = vi.fn()
  }
  vi.stubGlobal('Worker', Worker)
  try {
    const result = await computeParadigm(
      project,
      job,
      JSON.stringify,
      new AbortController().signal,
      vi.fn()
    )
    expect(result).toEqual(runParadigmJob(project, job, vi.fn()))
    expect(result).toMatchObject({
      rows: [
        { existing: merged.id, action: 'skip' },
        { existing: merged.id, action: 'skip' }
      ]
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
