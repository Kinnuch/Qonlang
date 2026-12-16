import type { Id, LocalizedText, Project, RuleSet } from './model'
import { DOC_LINK_KINDS, type DocLinkKind, docLinkCandidates, ruleSetStages } from './docLinks'
import type { MdLink } from './markdown'
import { interlinear } from '$lib/engine/gloss'
import { paradigmSlots } from '$lib/engine/morph'
import { languageParseOptions } from '$lib/engine/phon'
import { parseRuleText, runRules } from '$lib/engine/sca'
import { stressForWord } from './stressInfo'

export type DocEmbedKind = DocLinkKind | 'phoneme' | 'orthography'
export interface EmbedOption {
  linkOnly?: boolean
  sub?: string
  rule?: string
  occurrence?: number
  copies?: number
  word?: string
}
export interface EmbedRef extends EmbedOption {
  kind: DocEmbedKind
  id: Id
}
export interface EmbedCandidate {
  kind: DocEmbedKind
  id: Id
  name: string
  sub: string
  detail: string
  option?: EmbedOption
}
export const EMBED_KINDS: DocEmbedKind[] = [...DOC_LINK_KINDS, 'phoneme', 'orthography']

/** 主对象使用项目 ID。子目标用稳定槽位键或规则原文（重名时同时核对次序和总数）。 */
export function formatDocEmbed(kind: DocEmbedKind, id: Id, option: EmbedOption = {}): string {
  const extra = JSON.stringify(option)
  return `[[qon:${kind}:${encodeURIComponent(id)}${extra === '{}' ? '' : ':' + encodeURIComponent(extra)}]]`
}

export function parseDocEmbed(inner: string): EmbedRef | null {
  if (!inner.startsWith('qon:')) return null
  const [, kind, part, extra, ...rest] = inner.split('|', 1)[0].split(':')
  if (!EMBED_KINDS.includes(kind as DocEmbedKind) || !part || rest.length) return null
  try {
    const id = decodeURIComponent(part)
    const o = extra ? JSON.parse(decodeURIComponent(extra)) : {}
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null
    for (const key of ['sub', 'rule', 'word'])
      if (o[key] !== undefined && (typeof o[key] !== 'string' || o[key].length > 4096)) return null
    if (o.word && o.word.length > 256) return null
    if (o.linkOnly !== undefined && typeof o.linkOnly !== 'boolean') return null
    if (o.occurrence !== undefined && (!Number.isSafeInteger(o.occurrence) || o.occurrence < 0))
      return null
    if (o.copies !== undefined && (!Number.isSafeInteger(o.copies) || o.copies < 1)) return null
    return {
      kind: kind as DocEmbedKind,
      id,
      ...(o.linkOnly ? { linkOnly: true } : {}),
      sub: o.sub,
      rule: o.rule,
      word: o.word,
      occurrence: o.occurrence,
      copies: o.copies
    }
  } catch {
    return null
  }
}

function rulesFor(
  project: Project,
  set: RuleSet,
  fallback?: Id | null
): {
  language: Project['languages'][number]
  program: ReturnType<typeof parseRuleText>
  rules: Extract<ReturnType<typeof parseRuleText>['steps'][number], { kind: 'rule' | 'stress' }>[]
} {
  const id =
    Object.values(set.stageLanguages).find(Boolean) ??
    fallback ??
    project.settings.defaultLanguageId
  const language = project.languages.find((l) => l.id === id) ?? project.languages[0]
  const program = parseRuleText(set.text, languageParseOptions(language, project))
  const rules = program.steps.filter((step) => step.kind === 'rule' || step.kind === 'stress')
  return { language, program, rules }
}

export function embedCandidates(
  project: Project,
  kind: DocEmbedKind,
  languageId?: Id | null
): EmbedCandidate[] {
  if (kind === 'phoneme' || kind === 'orthography') {
    const rows: EmbedCandidate[] = []
    for (const lang of project.languages) {
      if (kind === 'phoneme')
        for (const item of lang.phonemes)
          rows.push({
            kind,
            id: item.id,
            name: item.symbol,
            sub: '',
            detail: [lang.name, item.notes].filter(Boolean).join(' · ')
          })
      else
        for (const item of lang.orthographies)
          rows.push({ kind, id: item.id, name: item.name, sub: '', detail: lang.name })
    }
    return rows
  }
  if (kind !== 'ruleSet')
    return docLinkCandidates(project, kind).map((row) => ({
      ...row,
      option: row.sub ? { sub: row.subId ?? row.sub } : undefined
    }))
  const rows: EmbedCandidate[] = []
  for (const set of project.ruleSets) {
    rows.push({ kind, id: set.id, name: set.name, sub: '', detail: set.notes })
    const { rules } = rulesFor(project, set, languageId)
    const counts = new Map<string, number>(),
      seen = new Map<string, number>()
    for (const step of rules) counts.set(step.raw.trim(), (counts.get(step.raw.trim()) ?? 0) + 1)
    for (const step of rules) {
      const rule = step.raw.trim()
      const occurrence = seen.get(rule) ?? 0
      seen.set(rule, occurrence + 1)
      rows.push({
        kind,
        id: set.id,
        name: set.name,
        sub: rule,
        detail: `#${step.line}`,
        option: { rule, occurrence, copies: counts.get(rule) }
      })
    }
    for (const sub of ruleSetStages(set.text))
      rows.push({ kind, id: set.id, name: set.name, sub, detail: set.notes, option: { sub } })
  }
  return rows
}

/** 按类型惰性建索引。文档有大量词条和语料引用时只遍历一次对应集合。 */
function lookup<T extends { id: Id }>(items: () => readonly T[]): (id: Id) => T | undefined {
  let index: Map<Id, T> | undefined
  return (id) => {
    index ??= new Map(items().map((item) => [item.id, item]))
    return index.get(id)
  }
}

export function createDocEmbedResolver(
  project: Project,
  languageId?: Id | null
): (ref: EmbedRef, existingBody?: boolean) => MdLink | null {
  const word = lookup(() => project.lexemes)
  const morph = lookup(() => project.morphemes)
  const sentence = lookup(() => project.sentences)
  const phrase = lookup(() => project.phrasebook)
  const page = lookup(() => project.docs)
  const paradigm = lookup(() => project.paradigms)
  const ruleSet = lookup(() => project.ruleSets)
  const language = lookup(() => project.languages)
  const script = lookup(() => project.languages.flatMap((l) => l.scripts))
  const phoneme = lookup(() => project.languages.flatMap((l) => l.phonemes))
  const orthography = lookup(() => project.languages.flatMap((l) => l.orthographies))
  const programs = new Map<Id, ReturnType<typeof rulesFor>>()
  const langs = project.settings.glossLanguages
  const text = (value: LocalizedText): string =>
    langs.map((key) => value[key]).find(Boolean) ?? Object.values(value).find(Boolean) ?? ''
  return (ref, existingBody = false) => {
    const { kind, id, sub } = ref
    existingBody ||= !!ref.linkOnly
    const target = { kind, id, sub }
    switch (kind) {
      case 'lexeme': {
        const item = word(id)
        return item
          ? { target, text: item.lemma, title: text(item.senses[0]?.definition ?? {}), data: true }
          : null
      }
      case 'morpheme': {
        const item = morph(id)
        return item
          ? {
              target,
              text: item.form,
              title: [item.gloss, text(item.meaning)].filter(Boolean).join(' · '),
              data: true
            }
          : null
      }
      case 'sentence': {
        const item = sentence(id)
        if (!item) return null
        if (existingBody) return { target, text: item.text }
        const il = interlinear(project, item)
        // 首次进入语料会自动分析。整句恰好匹配一个词条时，分析可能只重复原文和译文。
        const sameLine = (a: string, b: string): boolean =>
          a.trim().replace(/\s+/g, ' ') === b.trim().replace(/\s+/g, ' ')
        const repeated =
          sameLine(il.words.map((word) => word.morphs).join(' '), item.text) &&
          sameLine(il.words.map((word) => word.gloss).join(' '), il.translation)
        return {
          target,
          text: item.text,
          embed: {
            words:
              !repeated && il.words.some((w) => w.gloss && w.gloss !== '?') ? il.words : undefined,
            lines: [
              il.translation,
              ...il.extra.map((row) => [row.label, row.text].filter(Boolean).join(' · '))
            ]
          }
        }
      }
      case 'phrase': {
        const item = phrase(id)
        if (existingBody && item) return { target, text: item.text }
        return item
          ? {
              target,
              text: item.text,
              embed: {
                lines: [
                  text(item.translation),
                  ...item.variants.map((v) => [v.text, v.note].filter(Boolean).join(' · '))
                ]
              }
            }
          : null
      }
      case 'ruleSet': {
        const set = ruleSet(id)
        if (!set) return null
        if (!sub && !ref.rule && !ref.word) return { target, text: set.name }
        if (sub && !ruleSetStages(set.text).includes(sub)) return null
        const parsed = programs.get(id) ?? rulesFor(project, set, languageId)
        programs.set(id, parsed)
        const { program, language: lang, rules } = parsed
        const matches = ref.rule ? rules.filter((s) => s.raw.trim() === ref.rule) : []
        const step = matches[ref.occurrence ?? 0]
        if (ref.rule && (!step || matches.length !== (ref.copies ?? 1))) return null
        const dest = step ? { kind: 'soundRule', id, sub: String(step.line) } : target
        const title = [set.name, sub].filter(Boolean).join(' › ')
        if (!ref.word)
          return step
            ? { target: dest, text: step.raw.trim(), embed: { caption: title } }
            : { target, text: title }
        if (program.diagnostics.some((d) => d.severity === 'error')) return null
        try {
          const result = runRules(program, ref.word, {
            word: stressForWord(project, lang?.id, ref.word),
            stopAt: sub
          })
          const hit = step ? result.trace.find((t) => !t.ref && t.line === step.line) : null
          if (step && !hit) return null
          const before = hit?.before ?? result.input
          const after = hit?.after ?? result.output
          return {
            target: dest,
            text: before + ' → ' + (after || '∅'),
            embed: { caption: title, lines: step ? [step.raw.trim()] : [] }
          }
        } catch {
          return null
        }
      }
      case 'paradigm': {
        const item = paradigm(id)
        if (!item) return null
        if (!sub) return { target, text: text(item.name) }
        const slot = paradigmSlots(item, project.categories, langs, true).find(
          (row) => row.key === sub
        )
        return slot ? { target, text: text(item.name) + ' › ' + slot.label } : null
      }
      case 'language': {
        const item = language(id)
        return item ? { target, text: item.name } : null
      }
      case 'script': {
        const item = script(id)
        return item ? { target, text: item.name } : null
      }
      case 'phoneme': {
        const item = phoneme(id)
        return item ? { target, text: item.symbol, data: true } : null
      }
      case 'orthography': {
        const item = orthography(id)
        return item ? { target, text: item.name } : null
      }
      case 'doc': {
        const item = page(id)
        return item ? { target, text: item.title } : null
      }
    }
  }
}
