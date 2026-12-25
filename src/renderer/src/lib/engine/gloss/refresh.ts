import type { Id, Lexeme, Morpheme, Phrase, Project, Sentence, Token } from '$lib/core/model'
import type { HistoryObserver } from '$lib/core/patchHistory'
import { etymologyPaths, stageForms } from '$lib/core/etymologyPaths'
import { prepareHistory } from '$lib/core/history'
import { canonicalG } from '$lib/ipa/equivalence'
import { analyzeSentence, clearGlossCaches, glossIndexFor, surfaceNorm, variants } from './index'
import { splitParts } from './discontinuous'
import { tokenizeOptionsFor } from './assign'
import { tokenize } from './tokens'

type Row = Sentence | Phrase
type Changes = { ids: Set<Id>; forms: Set<string> }
type Scope = 'lexemes' | 'morphemes' | 'ruleSets' | Lexeme | Morpheme
const wordKey = (form: string): string =>
  canonicalG(surfaceNorm(form.replace(/^\*+/, '').trim())).replace(/\s+/g, ' ')

function linked(token: Token, ids: Set<Id>): boolean {
  return token.analyses.some(
    (a) =>
      (a.lexemeId && ids.has(a.lexemeId)) ||
      a.morphs.some(
        (m) => (m.morphemeId && ids.has(m.morphemeId)) || (m.lexemeId && ids.has(m.lexemeId))
      )
  )
}

function protectedToken(t: Token): boolean {
  const a = t.analyses[t.chosen]
  // 手改切分后即使尚未按确认，也不能被自动刷新覆盖。外部句法和导入的自由标注同理。
  return (
    t.confirmed ||
    'customIdx' in t ||
    !!t.syntax ||
    (t.chosen > 0 && !!a) ||
    (!!a &&
      !a.guess &&
      !a.lexemeId &&
      a.morphs.some((m) => !m.morphemeId && !m.lexemeId && !!m.gloss && m.gloss !== '?'))
  )
}
function unknown(t: Token): boolean {
  const a = t.analyses[t.chosen]
  return !a || !!a.guess || a.morphs.some((m) => m.gloss === '?' || !m.gloss)
}

/** 为旧工程补齐缺词，或针对刚编辑的词形检查已存分析。未存分析的短语仍按原来的方式按需计算。 */
export function refreshStoredGloss(project: Project, row: Row, changes?: Changes): boolean {
  if (project.meta.readOnly || !row.text.trim() || !row.tokens) return false
  const old = row.tokens
  if (!old.length) {
    // 未选过的旧例句也可能尚未分词。只初始化本次新增写法实际命中的句子。
    if (!changes || !('source' in row) || !changes.forms.size) return false
    const words = tokenize(row.text, tokenizeOptionsFor(project, row.languageId))
    if (!words.some((w) => changes.forms.has(wordKey(w)))) return false
    const fresh = analyzeSentence(project, { ...row, tokens: [] as Token[] })
    if (!fresh.tokens.some((t) => linked(t, changes.ids))) return false
    row.tokens = fresh.tokens
    return true
  }
  const needs = (t: Token): boolean => {
    if (protectedToken(t)) return false
    const key = wordKey(t.lookupSurface ?? t.surface)
    if (changes)
      return (
        changes.forms.has(key) ||
        (key.includes(' ') && changes.forms.has(key.split(' ', 1)[0])) ||
        linked(t, changes.ids)
      )
    if (!unknown(t)) return false
    const idx = glossIndexFor(project, row.languageId)
    return (
      idx.lemma.has(key) ||
      idx.intermediates.has(key) ||
      idx.stems.has(key) ||
      idx.forms.has(key) ||
      idx.morphemes.has(key) ||
      idx.phraseStarts.has(key)
    )
  }
  if (!old.some(needs)) return false
  // 按当前词形重新切分（含多词中间态），保留锁定位置。用空候选避免旧猜测因仍在候选列表中而抢在新整词之前。
  const draft: Token[] = old.map((t) =>
    protectedToken(t)
      ? { ...t, confirmed: true }
      : needs(t)
        ? { surface: t.surface, confirmed: false, chosen: 0, analyses: [] }
        : t
  )
  const next = analyzeSentence(project, {
    text: row.text,
    languageId: row.languageId,
    translation: row.translation,
    sourceOrthographyId: 'sourceOrthographyId' in row ? row.sourceOrthographyId : undefined,
    tokens: draft
  }).tokens
  const sameLayout =
    old.length === next.length && old.every((t, i) => next[i].surface === t.surface)
  if (!sameLayout) {
    // 句法头和手选结果依赖原位置。合词后仍须能逐一对上受保护的词。
    if (old.some((t) => t.syntax)) return false
    const locked = old.filter(protectedToken)
    let at = 0
    for (let i = 0; i < next.length; i++)
      if (next[i].confirmed) {
        if (locked[at]?.surface !== next[i].surface) return false
        next[i] = locked[at++]
      }
    if (at !== locked.length) return false
    row.tokens = next
    return true
  }
  let written = false
  for (let i = 0; i < old.length; i++) {
    const t = old[i],
      fresh = next[i]
    if (protectedToken(t) || (!needs(t) && !fresh.analyses[0]?.part)) continue
    // 旧工程不因浏览而改写另一个猜测，只接受已找到的完整候选。
    if (!changes && unknown(fresh)) continue
    if (JSON.stringify(t) === JSON.stringify(fresh)) continue
    old[i] = fresh
    written = true
  }
  return written
}

/** 跟踪词条子树，批次结束时再读最终值。绑定输入的 oninput 可能比值写回更早。 */
export function glossHistory(
  root: Project,
  view: () => Project,
  peer: HistoryObserver = {}
): HistoryObserver {
  const owners = new WeakMap<object, Scope>()
  const fields = new Set<PropertyKey>([
    'lemma',
    'languageId',
    'forms',
    'stems',
    'etymology',
    'alternativeEtymologies',
    'senses',
    'stageId',
    'form',
    'gloss',
    'meaning',
    'allomorphs'
  ])
  const scope = (parent: object, key: PropertyKey): Scope | undefined => {
    if (parent === root)
      return key === 'lexemes' || key === 'morphemes' || key === 'ruleSets' ? key : undefined
    const current = owners.get(parent)
    if (parent === current && !fields.has(key)) return undefined
    return current
  }
  return {
    ...peer,
    onRead(parent, key, child) {
      peer.onRead?.(parent, key, child)
      if (!child || typeof child !== 'object') return
      const owner = scope(parent, key)
      if (!owner) return
      const record =
        parent !== root && (owner === 'lexemes' || owner === 'morphemes')
          ? (child as Lexeme | Morpheme)
          : owner
      if (owners.get(child) !== record) owners.set(child, record)
    },
    beforeCommit(patches) {
      peer.beforeCommit?.(patches)
      const changed = new Set<Lexeme | Morpheme>()
      const added = new Set<Lexeme | Morpheme>(),
        removed = new Set<Lexeme | Morpheme>()
      const note = (into: Set<Lexeme | Morpheme>, value: unknown): void => {
        if (Array.isArray(value)) for (const item of value) into.add(item)
        else if (value && typeof value === 'object') into.add(value as Lexeme | Morpheme)
      }
      const byLanguage = new Map<Id, Changes>()
      function groupOf(id: Id): Changes {
        let group = byLanguage.get(id)
        if (!group) byLanguage.set(id, (group = { ids: new Set(), forms: new Set() }))
        return group
      }
      let rules = false
      for (const { target, key, before, after } of patches) {
        if (Object.is(before.value, after.value)) continue
        const owner = scope(target, key)
        if (!owner) continue
        if (owner === 'ruleSets') {
          rules = true
          continue
        }
        if (typeof owner === 'object') {
          if (target === owner && key === 'languageId' && typeof before.value === 'string')
            groupOf(before.value).ids.add(owner.id)
          changed.add(owner)
        } else {
          note(removed, before.value)
          note(added, after.value)
        }
      }
      // 删除或排序时数组后面的词条会成批挪位，不能把所有挪动过的词都视为新词。
      for (const item of added) if (!removed.has(item)) changed.add(item)
      for (const item of removed) if (!added.has(item)) changed.add(item)
      if (!changed.size && !rules) return
      const project = view()
      clearGlossCaches(project)
      if (project.meta.readOnly || (!project.sentences.length && !project.phrasebook.length)) return
      let chain: ReturnType<typeof prepareHistory> | undefined
      // 音变规则或上游词条刚修改时，依赖这些来源的另一门语言的派生词也可能有新的中间态。
      if (project.ruleSets.some((r) => Object.keys(r.stageLanguages ?? {}).length >= 3) || rules) {
        const sources = new Set([...changed].map((x) => x.id))
        for (const word of root.lexemes) {
          if (
            etymologyPaths(word).some((path) =>
              path.sources.some((s) => rules || (s.kind !== 'external' && sources.has(s.id)))
            )
          )
            changed.add(word)
        }
      }
      for (const record of changed) {
        if (!record?.id) continue
        const group = groupOf(record.languageId)
        group.ids.add(record.id)
        const values =
          'lemma' in record
            ? [
                record.lemma,
                ...Object.values(record.stems),
                ...Object.values(record.forms).map((f) => f.surface),
                ...stageForms(record),
                ...splitParts(record.lemma)
              ]
            : [record.form, ...record.allomorphs.map((f) => f.form)]
        if ('lemma' in record)
          for (const path of etymologyPaths(record)) {
            if (!path.sources.length) continue
            const history = (chain ??= prepareHistory(project))(record, path)
            if (history?.matches) values.push(...history.steps.slice(1, -1).map((s) => s.form))
          }
        for (const raw of values)
          for (const variant of variants(raw)) {
            const k = wordKey(variant)
            if (!k) continue
            group.forms.add(k)
            if (k.includes(' ')) group.forms.add(k.split(' ', 1)[0])
            const edge = k.replace(/^['’‘ʼʻʽ`´]+|['’‘ʼʻʽ`´]+$/g, '')
            if (edge) group.forms.add(edge)
          }
      }
      for (const rows of [project.sentences, project.phrasebook])
        for (const row of rows) {
          const group = byLanguage.get(row.languageId)
          if (group) refreshStoredGloss(project, row, group)
        }
    }
  }
}
