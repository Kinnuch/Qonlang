import type { Analysis, Phrase, Project, Sentence, Token } from '$lib/core/model'
import { createSentence } from '$lib/core/factory'
import { matchQuery, parseQuery } from '$lib/core/query'
import { SEARCH_FIELDS } from '$lib/core/searchFields'
import { phraseFieldValues } from '$lib/core/phrasebookView'
import { buildSentenceDocReferences } from '$lib/core/docReferences'
import { analyzeSentence, coverage, interlinear } from '$lib/engine/gloss'
import { tokenizeOptionsFor, writeChoice } from '$lib/engine/gloss/assign'
import { tokensMatchText } from '$lib/engine/gloss/tokens'
import type { McpToolDef } from './tools'
import { checkAnalysisBudget } from './recordChecks'
import {
  byId,
  choice,
  clip,
  fail,
  fields,
  flag,
  integer,
  list,
  page,
  paging,
  str,
  tool
} from './workflowFields'

type Kind = 'sentence' | 'phrase'
const kind = choice('sentence 为语料，phrase 为短语。默认 sentence。', ['sentence', 'phrase'])
const record = { kind, id: str('语料或短语的 ID。') }
const batch = {
  kind,
  ids: list('同一类型的记录 ID，不能重复，合计不超过 12000 个原文字符。', str('记录 ID。'), 25)
}
const reanalysis = { ...batch, force: flag('是否重置已确认的分析，默认 false，保留已确认词块。') }
const search = {
  languageId: str('只查这门语言的 ID，默认查所有语言。'),
  query: str('可用字段=内容、字段==完整值、双引号短语和空格分隔的多个条件。', 512, true),
  ...paging
}
const segment = fields(
  '一段切分及其注释。',
  {
    form: str('这一段的形式。', 512),
    gloss: str('这一段的 gloss，允许留空。', 512, true),
    lexemeId: str('这一段对应的同语言词条 ID。'),
    morphemeId: str('这一段对应的同语言语素 ID。'),
    sep: choice('这一段前面的分隔符，首段不填。', ['-', '='])
  },
  ['form', 'gloss']
)

function sentenceValues(s: Sentence, field: string | null): string[] {
  switch (field) {
    case 'text':
      return [s.text, ...s.tokens.map((t) => t.surface)]
    case 'gloss':
    case 'morph':
      return s.tokens.flatMap((t) => {
        const values =
          t.analyses[t.chosen]?.morphs.map((m) => (field === 'gloss' ? m.gloss : m.form)) ?? []
        return values.length ? [...values, values.join('-')] : []
      })
    case 'tr':
      return Object.values(s.translation)
    case 'source':
      return [s.source]
    case 'tag':
      return s.tags
    case 'note':
      return [s.notes, ...s.extraLines.map((x) => x.text)]
    default:
      return [s.text, ...Object.values(s.translation)]
  }
}

function findText(p: Project, kind: Kind = 'sentence', id: string): Sentence | Phrase {
  return kind === 'phrase' ? byId(p.phrasebook, id, '短语') : byId(p.sentences, id, '语料')
}

function sameLanguage(
  p: Project,
  languageId: string,
  lexemeId?: string,
  morphemeId?: string
): void {
  if (lexemeId && byId(p.lexemes, lexemeId, '词条').languageId !== languageId)
    fail('词条和原文必须属于同一门语言。')
  if (morphemeId && byId(p.morphemes, morphemeId, '语素').languageId !== languageId)
    fail('语素和原文必须属于同一门语言。')
}

// 语料和短语共用分词与确认规则。所有改动先在独立词块上完成，再一次性交给 edit。
function draftOf(
  p: Project,
  row: Sentence | Phrase,
  mode: 'stored' | 'refresh' | 'reset' = 'stored'
): Sentence {
  if (row.text.length > 8000) fail('单条原文最多分析 8000 个字符。')
  byId(p.languages, row.languageId, '语言')
  const base = 'extraLines' in row ? row : { ...createSentence(row.languageId), ...row }
  const tokens: Token[] = (row.tokens ?? []).map((t) => ({ ...t, analyses: t.analyses.slice() }))
  const draft = { ...base, tokens }
  if (
    mode === 'stored' &&
    tokensMatchText(
      row.text,
      tokens.map((t) => t.surface),
      tokenizeOptionsFor(p, row.languageId)
    )
  )
    return draft
  checkAnalysisBudget(p)
  return analyzeSentence(p, draft, { force: mode === 'reset' })
}

function checkedRows(p: Project, ids: string[], kind?: Kind): (Sentence | Phrase)[] {
  if (new Set(ids).size !== ids.length) fail('请勿重复指定同一条记录。')
  const rows = ids.map((id) => findText(p, kind, id))
  if (rows.reduce((n, r) => n + r.text.length, 0) > 12000)
    fail('这批原文超过 12000 个字符，请分批处理。')
  return rows
}

function previewOrApply(write: boolean): McpToolDef {
  return tool(
    write ? 'reanalyze_texts' : 'preview_reanalysis',
    (write ? '批量保存重新分析的结果。' : '试算批量重分析结果，不会改项目。') +
      '只使用本地分析引擎，默认保留已确认的词块。重新分析会清除依赖旧词序的句法标注。',
    reanalysis,
    ['ids'],
    (a, p, ctx) => {
      const drafts = checkedRows(p, a.ids, a.kind).map((row) =>
        draftOf(p, row, a.force ? 'reset' : 'refresh')
      )
      const rows = drafts.map((d) => ({
        id: d.id,
        coverage: coverage(d),
        ...(write
          ? {}
          : {
              preview: d.tokens.slice(0, 12).map((t) => ({
                surface: clip(t.surface, 80),
                confirmed: t.confirmed,
                lexemeId: t.analyses[t.chosen]?.lexemeId ?? null
              })),
              truncated: d.tokens.length > 12
            })
      }))
      if (write)
        ctx.edit((owner) => {
          const targets = drafts.map((d) => findText(owner, a.kind, d.id))
          targets.forEach((r, i) => (r.tokens = drafts[i].tokens))
        })
      return { kind: a.kind ?? 'sentence', saved: write, rows }
    },
    write
  )
}

function summary(
  r: Sentence | Phrase
): Pick<Sentence, 'id' | 'languageId' | 'text' | 'translation' | 'tags'> {
  return {
    id: r.id,
    languageId: r.languageId,
    text: clip(r.text, 1000),
    translation: Object.fromEntries(
      Object.entries(r.translation)
        .slice(0, 8)
        .map(([k, v]) => [k, clip(v, 300)])
    ),
    tags: r.tags.slice(0, 20).map((t) => clip(t, 100))
  }
}

export function corpusTools(): McpToolDef[] {
  return [
    tool(
      'search_corpus',
      '查询语料原文、译文、切分和已选分析。支持 text、tr、morph、gloss、source、tag、note 字段，返回记录 ID 和认出率。',
      {
        ...search,
        lexemeId: str('限定已选分析中整词或某段关联的词条 ID。'),
        status: choice('限定未分析、未完全认出、未完全确认或全部确认的语料。', [
          'unanalyzed',
          'unresolved',
          'unconfirmed',
          'confirmed'
        ])
      },
      [],
      (a, p) => {
        if (a.languageId) byId(p.languages, a.languageId, '语言')
        if (a.lexemeId) byId(p.lexemes, a.lexemeId, '词条')
        const q = parseQuery(a.query ?? '', SEARCH_FIELDS.corpus)
        if (q.errors.length) fail(q.errors[0])
        const rows = p.sentences.filter((s) => {
          if (a.languageId && a.languageId !== s.languageId) return false
          if (
            a.lexemeId &&
            !s.tokens.some((t) => {
              const b = t.analyses[t.chosen]
              return b?.lexemeId === a.lexemeId || b?.morphs.some((m) => m.lexemeId === a.lexemeId)
            })
          )
            return false
          if (a.status) {
            const { total, resolved, confirmed } = coverage(s)
            if (
              (a.status === 'unanalyzed' && total) ||
              (a.status === 'unresolved' && total && total === resolved) ||
              (a.status === 'unconfirmed' && total && total === confirmed) ||
              (a.status === 'confirmed' && (!total || total !== confirmed))
            )
              return false
          }
          return matchQuery(q, (field) => sentenceValues(s, field))
        })
        const result = page(rows, a)
        return {
          ...result,
          items: result.items.map((s) => ({
            ...summary(s),
            source: clip(s.source),
            coverage: coverage(s)
          }))
        }
      }
    ),
    tool(
      'search_phrases',
      '查询短语、译文和变体。支持 text、tr、category、tag、ipa 字段。',
      { ...search, category: str('只列这一分类。') },
      [],
      (a, p) => {
        if (a.languageId) byId(p.languages, a.languageId, '语言')
        const q = parseQuery(a.query ?? '', SEARCH_FIELDS.phrasebook)
        if (q.errors.length) fail(q.errors[0])
        const result = page(
          p.phrasebook.filter(
            (r) =>
              (!a.languageId || r.languageId === a.languageId) &&
              (!a.category || r.category === a.category) &&
              matchQuery(q, (field) => phraseFieldValues(r, field))
          ),
          a
        )
        return {
          ...result,
          items: result.items.map((r) => ({
            ...summary(r),
            category: clip(r.category),
            variantCount: r.variants.length,
            variants: r.variants
              .slice(0, 5)
              .map((v) => ({ text: clip(v.text, 200), note: clip(v.note, 100) }))
          }))
        }
      }
    ),
    tool(
      'get_text_analysis',
      '读取语料或短语的词块、所选分析、候选、语素和确认状态。未分词时现场试算，不写入。下标从 0 开始。',
      {
        ...record,
        ...paging,
        mode: choice(
          '默认 stored 使用与原文一致的已有分析。refresh 重算未确认词块，reset 全部重算。',
          ['stored', 'refresh', 'reset']
        ),
        candidateOffset: integer('每个词块的候选起始下标。'),
        candidateLimit: integer('每个词块的候选数量，默认 5。', 1, 30)
      },
      ['id'],
      (a, p) => {
        const d = draftOf(p, findText(p, a.kind, a.id), a.mode)
        const result = page(d.tokens, a)
        return {
          kind: a.kind ?? 'sentence',
          id: d.id,
          text: d.text,
          languageId: d.languageId,
          coverage: coverage(d),
          ...result,
          items: result.items.map((t, i) => ({
            index: result.offset + i,
            surface: t.surface,
            lookupSurface: t.lookupSurface,
            syntax: t.syntax,
            confirmed: t.confirmed,
            chosen: t.chosen,
            selected: t.analyses[t.chosen] ?? null,
            candidates: page(t.analyses, {
              offset: a.candidateOffset,
              limit: a.candidateLimit ?? 5
            })
          }))
        }
      }
    ),
    previewOrApply(false),
    previewOrApply(true),
    tool(
      'confirm_text_analysis',
      '批量确认或取消确认语料或短语的词块。没有候选的词块不会被确认。未分词时先本地分析。',
      {
        ...batch,
        confirmed: flag('true 确认当前选择，false 取消确认。'),
        tokenIndices: list(
          '只修改这些从 0 开始的词块下标，仅在传入单条记录时可用。',
          integer('词块下标。'),
          200
        )
      },
      ['ids', 'confirmed'],
      (a, p, ctx) => {
        if (a.tokenIndices && a.ids.length !== 1) fail('按词块下标操作时请只指定一条记录。')
        const indices = a.tokenIndices && new Set(a.tokenIndices)
        const drafts = checkedRows(p, a.ids, a.kind).map((row) => draftOf(p, row))
        if (indices && [...indices].some((i) => i >= drafts[0].tokens.length))
          fail('词块下标超出范围。')
        let changed = 0
        const changedIds = new Set<string>()
        for (const d of drafts)
          d.tokens.forEach((t, i) => {
            if (indices && !indices.has(i)) return
            if ((!a.confirmed || t.analyses[t.chosen]) && t.confirmed !== a.confirmed) {
              t.confirmed = a.confirmed
              changedIds.add(d.id)
              changed++
            }
          })
        if (changed)
          ctx.edit((owner) => {
            const save = drafts.filter((d) => changedIds.has(d.id))
            const targets = save.map((d) => findText(owner, a.kind, d.id))
            targets.forEach((r, i) => (r.tokens = save[i].tokens))
          })
        return { changed, rows: drafts.map((d) => ({ id: d.id, coverage: coverage(d) })) }
      },
      true
    ),
    tool(
      'set_token_analysis',
      '按原文和词块下标选择候选，指定词条、义项或语素，或整组填写手工切分与 gloss。默认确认新选择，原候选仍保留。',
      {
        ...record,
        tokenIndex: integer('get_text_analysis 给出的词块下标，从 0 开始。'),
        expectedSurface: str('该位置的原文词块，必须完全相符。', 8000),
        candidateIndex: integer('原候选的绝对下标，不能与手工标注同时使用。'),
        lexemeId: str('整词绑定的词条 ID，可配合 morphs。'),
        senseId: str('指定词条中的义项 ID，只用于整词指派。'),
        morphemeId: str('将整词指派给该语素 ID。'),
        slot: str('手工切分时整词词条中已登记的屈折形式键。'),
        morphs: list('新的手工切分，顺序与原文一致。', segment, 64),
        confirmed: flag('true 确认，false 取消确认。可只修改确认状态。')
      },
      ['id', 'tokenIndex', 'expectedSurface'],
      (a, p, ctx) => {
        const d = draftOf(p, findText(p, a.kind, a.id))
        const t = d.tokens[a.tokenIndex]
        if (!t || t.surface !== a.expectedSurface) fail('词块下标或原文不匹配，请重新读取分析。')
        const hasChoice =
          a.candidateIndex !== undefined || !!(a.lexemeId || a.morphemeId || a.morphs)
        if (!hasChoice && a.confirmed === undefined) fail('请指定候选、手工分析或确认状态。')
        if (
          (a.candidateIndex !== undefined && (a.lexemeId || a.morphemeId || a.morphs)) ||
          (a.morphemeId && (a.lexemeId || a.morphs)) ||
          (a.senseId && (!a.lexemeId || a.morphs)) ||
          (a.slot && (!a.morphs || !a.lexemeId))
        )
          fail('候选、词条、语素和切分参数的组合不正确。')
        sameLanguage(p, d.languageId, a.lexemeId, a.morphemeId)
        const lex = a.lexemeId ? byId(p.lexemes, a.lexemeId, '词条') : undefined
        if (a.slot && (!lex || !Object.hasOwn(lex.forms, a.slot))) fail('该词条没有这个形式键。')
        if (a.candidateIndex !== undefined) {
          if (!t.analyses[a.candidateIndex]) fail('候选下标超出范围。')
          t.chosen = a.candidateIndex
        } else if (a.morphs) {
          const morphs: Analysis['morphs'] = a.morphs.map((m, i) => {
            if (m.lexemeId && m.morphemeId) fail('同一段只能指定词条或语素中的一个。')
            if (i === 0 && m.sep) fail('首段前不能加分隔符。')
            sameLanguage(p, d.languageId, m.lexemeId, m.morphemeId)
            return { ...m, morphemeId: m.morphemeId ?? null }
          })
          writeChoice(p, t, null, {
            analysis: { lexemeId: a.lexemeId ?? null, slot: a.slot ?? null, morphs }
          })
        } else if (a.lexemeId || a.morphemeId) {
          const senseIndex = a.senseId
            ? lex?.senses.findIndex((s) => s.id === a.senseId)
            : undefined
          if (senseIndex === -1) fail('该词条没有这个义项。')
          writeChoice(p, t, null, { lexemeId: a.lexemeId, morphemeId: a.morphemeId, senseIndex })
        }
        if (a.confirmed !== false && !t.analyses[t.chosen]) fail('这个词块没有可确认的候选。')
        t.confirmed = a.confirmed ?? true
        ctx.edit((owner) => (findText(owner, a.kind, a.id).tokens = d.tokens))
        return {
          id: d.id,
          tokenIndex: a.tokenIndex,
          confirmed: t.confirmed,
          chosen: t.chosen,
          coverage: coverage(d)
        }
      },
      true
    ),
    tool(
      'compare_sentences',
      '按给出的顺序对照语料原文、逐词切分、gloss、译文及引用该句的文档。未分词时只在副本上分析。',
      {
        ids: list('语料 ID，合计不超过 12000 个原文字符。', str('语料 ID。'), 10),
        glossLanguage: str('优先显示哪种译文，使用释义语言代码。'),
        ...paging
      },
      ['ids'],
      (a, p) => {
        const rows = checkedRows(p, a.ids)
        const refs = buildSentenceDocReferences(p)
        return {
          rows: rows.map((row) => {
            const d = draftOf(p, row)
            const il = interlinear(p, d, a.glossLanguage)
            const links = refs.get(d.id) ?? []
            return {
              id: d.id,
              text: d.text,
              languageId: d.languageId,
              translation: clip(il.translation, 2000),
              coverage: coverage(d),
              words: page(il.words, a),
              referenceCount: links.length,
              documents: links.slice(0, 30).map((l) => ({ ...l, title: clip(l.title, 128) }))
            }
          })
        }
      }
    )
  ]
}
