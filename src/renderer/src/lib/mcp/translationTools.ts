/** 用工作台的译文反查、候选收纳、附着和排版引擎拼草稿，不做自动翻译或写入。 */
import type { Project, Token } from '$lib/core/model'
import { composeSuggestions, pinChoices, type PinnedWord } from '$lib/engine/compose'
import {
  expandComposeCandidateView,
  loadComposeTray,
  planComposeAddAll,
  type ComposeTrayCandidate
} from '$lib/engine/composeTray'
import {
  formatComposedText,
  layoutFromTranslation,
  type FormatWord
} from '$lib/engine/composeFormat'
import {
  bare,
  buildWord,
  isWordMode,
  lpKeyOf,
  markerCatalog,
  markersFor,
  modeOf,
  morphsOf,
  particleWords,
  pieceFor,
  wordHost,
  type DeckEnv,
  type WordSpec
} from '$lib/engine/attach'
import { lexemeSlots, makeContext } from '$lib/engine/morph'
import { analyzeSentence, lexemeGloss } from '$lib/engine/gloss'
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

const selection = fields(
  '一个词块。candidateId、lexemeId、morphemeId 三选一。',
  {
    candidateId: str('本轮译文候选的 id，含这一次出现的位置。', 2048),
    lexemeId: str('同语言词条 ID。'),
    morphemeId: str('独立成词的同语言语素 ID。'),
    slotKey: str('词条已绑定的构形形式键，见 focus.slots。', 1024),
    markerKeys: list('按添加顺序指定附着台标记的 key，见 focus.markers。', str('标记键。'), 12)
  },
  []
)
type Selection = ReturnType<typeof selection.read>
interface Host {
  id: string
  spec: WordSpec
  candidate?: ComposeTrayCandidate
  keys: string[]
  before: (FormatWord & PinnedWord)[]
  after: (FormatWord & PinnedWord)[]
}

function attach(env: DeckEnv, host: Host, key: string): void {
  if (host.keys.includes(key)) fail('同一词块不能重复添加同一标记。')
  const marker =
    env.catalog.markers.find((m) => m.key === key) ??
    fail('找不到可附着的标记，请核对 markerKeys。')
  const mode = modeOf(env.catalog, marker, wordHost(env, host.spec).posIds)
  if (isWordMode(mode)) {
    const parts = particleWords(marker.form, mode)
    parts.forEach((form, i) => {
      const particle = {
        id: host.id + ':' + key + ':' + i,
        hostId: host.id,
        form,
        slotKey: null,
        lexemeId: marker.lexemeId,
        morphemeId: marker.morphemeId,
        morphs: [
          {
            form,
            gloss: marker.gloss || '?',
            morphemeId: marker.morphemeId ?? null,
            lexemeId: marker.lexemeId ?? null
          }
        ]
      }
      if (mode === 'after' || i) host.after.push(particle)
      else host.before.unshift(particle)
    })
  } else {
    if (!marker.morphemeId) fail('这个词条不能直接作为词缀，请将它作为独立词块放入 words。')
    host.spec.pieces.push(pieceFor(env, marker, mode, host.spec.pieces.length))
  }
  host.keys.push(key)
}

function buildHosts(env: DeckEnv, candidates: ComposeTrayCandidate[], words?: Selection[]): Host[] {
  const { project: p, languageId } = env
  const hosts: Host[] = []
  const selected: Selection[] =
    words ??
    planComposeAddAll(candidates, loadComposeTray(null, candidates[0]?.translation ?? '')).map(
      (c) => ({ candidateId: c.id })
    )
  const seen = new Set<string>()
  for (const input of selected) {
    if ([input.candidateId, input.lexemeId, input.morphemeId].filter(Boolean).length !== 1)
      fail('每词请选择一个候选、词条或语素。')
    const c = input.candidateId ? byId(candidates, input.candidateId, '候选') : undefined
    if (c && seen.has(c.id))
      fail('同一位置的候选不能重复使用。请改用另一次出现的候选 ID 或直接指定词条 ID。')
    if (c) seen.add(c.id)
    const lexemeId = c?.lexemeId ?? input.lexemeId
    const morphemeId = c?.morphemeId ?? input.morphemeId
    const word = lexemeId ? byId(p.lexemes, lexemeId, '词条') : undefined
    const morph = morphemeId ? byId(p.morphemes, morphemeId, '语素') : undefined
    if ((word ?? morph)?.languageId !== languageId) fail('所选记录不属于目标语言。')
    const base = word?.lemma ?? morph?.form ?? ''
    if (!bare(base)) fail('该记录没有可拼接的词形。')
    // 「按顺序全部添加」把可黏附的语素挂到前面最近的词条，手选 words 时由调用者明确指定层次。
    if (!words && morph) {
      const host = hosts.findLast((h) => !!h.spec.lexemeId)
      const key = 'm:' + morph.id
      if (host && env.catalog.markers.some((m) => m.key === key) && !host.keys.includes(key)) {
        attach(env, host, key)
        continue
      }
    }
    const spec: WordSpec = { base, lexemeId, morphemeId, pieces: [] }
    if (input.slotKey) {
      if (!word) fail('slotKey 只能用于词条。')
      const slot =
        lexemeSlots(p, word, env.glossLangs).find((s) => s.key === input.slotKey) ??
        fail('该词条没有此构形形式键。')
      spec.own = {
        lpKey: lpKeyOf(slot.lp),
        picks: Object.fromEntries(slot.slot.values.map((v) => [v.categoryId, v.valueId]))
      }
    }
    const host: Host = {
      id: 'w' + hosts.length,
      spec,
      candidate: c,
      keys: [],
      before: [],
      after: []
    }
    for (const key of input.markerKeys ?? []) attach(env, host, key)
    hosts.push(host)
  }
  return hosts
}

function focusOptions(
  env: DeckEnv,
  hosts: Host[],
  focusIndex: number | undefined,
  offset: number
): unknown {
  if (focusIndex === undefined && !hosts.length) return null
  const index = focusIndex ?? 0
  const h = hosts[index] ?? fail('focusIndex 超出拼接草稿的词块范围。')
  const deck = markersFor(env.project, env.catalog, wordHost(env, h.spec))
  const scored = [...deck.groups.flatMap((g) => g.items), ...deck.others].filter(
    (m) => isWordMode(m.mode) || m.marker.morphemeId
  )
  const markers = page(scored, { offset, limit: 24 })
  const word = h.spec.lexemeId ? byId(env.project.lexemes, h.spec.lexemeId, '词条') : undefined
  const slots = word ? lexemeSlots(env.project, word, env.glossLangs) : []
  const shown = page(slots, { offset, limit: 24 })
  return {
    index,
    guess: deck.guess,
    markers: {
      ...markers,
      items: markers.items.map(({ marker: m, mode, score, weak }) => ({
        key: m.key,
        group: m.group.id,
        form: clip(m.form),
        gloss: clip(m.gloss),
        mode,
        score,
        weak,
        selected: h.keys.includes(m.key)
      }))
    },
    slots: {
      ...shown,
      items: shown.items.map((s) => ({
        key: s.key,
        paradigmId: s.lp.paradigm.id,
        variantId: s.lp.variantId,
        label: s.slot.label,
        abbr: s.slot.abbr
      }))
    }
  }
}

function analyze(
  p: Project,
  languageId: string,
  translation: string,
  langs: string[],
  text: string,
  words: PinnedWord[]
): unknown {
  if (!text) return { total: 0, items: [], truncated: false }
  if (text.length > 8000) fail('拼接原文超过 8000 个字符，请分段。')
  const draft = analyzeSentence(p, {
    languageId,
    text,
    translation: { [langs[0]]: translation },
    tokens: [] as Token[]
  })
  pinChoices(draft.tokens, words, (w) =>
    w.lexemeId ? lexemeGloss(byId(p.lexemes, w.lexemeId, '词条'), langs) : ''
  )
  return {
    total: draft.tokens.length,
    items: draft.tokens.slice(0, 120).map((t) => ({
      surface: t.surface,
      selected: t.analyses[t.chosen] ?? null,
      pinned: t.confirmed
    })),
    truncated: draft.tokens.length > 120
  }
}

export function translationTools(): McpToolDef[] {
  return [
    tool(
      'translation_workbench',
      '按译文反查目标语言的词条和语素，列出未匹配部分、候选及所选词块的附着建议。只在本地拼接和分析草稿，词序和语法仍需人工核对，不写入项目。',
      {
        languageId: str('目标语言 ID，默认使用当前语言或工程中唯一的语言。'),
        translation: str('用于反查项目释义的译文。', 2000),
        glossLanguage: str('优先使用的释义语言代码，默认取工程设置。', 64),
        kind: choice('sentence 默认句首大写并补句末标点，phrase 默认均关闭。', [
          'sentence',
          'phrase'
        ]),
        words: list(
          '按所需原文词序指定词块。省略时按工作台「按顺序全部添加」试拼，排除近似候选。空数组只查候选。',
          selection,
          60,
          0
        ),
        focusIndex: integer('查看第几个已拼词块的附着标记和可用构形，默认 0。'),
        focusOffset: integer('标记和形式键两表的起始下标，每次各最多列 24 条。'),
        capitalize: flag('是否句首大写。'),
        defaultPeriod: flag('是否补句末标点。'),
        punctuation: choice('译文标点的转换方式，默认 auto。', [
          'auto',
          'latin',
          'fullwidth',
          'preserve'
        ]),
        ...paging
      },
      ['translation'],
      (a, p, ctx) => {
        const languageId =
          a.languageId ??
          ctx.currentLanguageId() ??
          (p.languages.length === 1 ? p.languages[0].id : fail('请指定目标语言 languageId。'))
        const language = byId(p.languages, languageId, '语言')
        const langs = [
          ...new Set([
            a.glossLanguage ?? p.settings.glossLanguages[0] ?? 'en',
            ...p.settings.glossLanguages
          ])
        ]
        const suggestions = composeSuggestions(p, languageId, a.translation, langs, 41)
        const view = expandComposeCandidateView(suggestions.candidates.slice(0, 40), a.translation)
        const candidates = page(view.candidates, a)
        const result = {
          languageId,
          glossLanguage: langs[0],
          translation: a.translation,
          candidates: {
            ...candidates,
            items: candidates.items.map((c) => ({
              id: c.id,
              lexemeId: c.lexemeId,
              morphemeId: c.morphemeId,
              surface: clip(c.surface),
              matched: c.matched,
              at: c.at,
              end: c.end,
              score: c.score,
              approximate: c.approximate
            }))
          },
          truncated:
            view.truncated ||
            suggestions.candidates.length > 40 ||
            !!suggestions.approximateLimited,
          gaps: page(suggestions.gaps, a),
          automatic: a.words === undefined
        }
        if (!a.words?.length && (a.words || !view.candidates.some((c) => !c.approximate))) {
          if (a.focusIndex !== undefined) fail('尚未选择词块，无法指定 focusIndex。')
          return {
            ...result,
            text: '',
            words: [],
            analysis: { total: 0, items: [], truncated: false },
            focus: null,
            needsReview: true
          }
        }
        checkAnalysisBudget(p)
        const env: DeckEnv = {
          project: p,
          ctx: makeContext(p, language),
          languageId,
          glossLangs: langs,
          catalog: markerCatalog(p, languageId, langs)
        }
        const hosts = buildHosts(env, view.candidates, a.words)
        const formatting: FormatWord[] = []
        const words = hosts.map((host, index) => {
          const built = buildWord(env, host.spec)
          if (built.missing || !built.form)
            fail('所选形式缺少可用的推导结果，请改用词头或其他形式。')
          const c = host.candidate
          formatting.push(
            ...host.before,
            { id: host.id, form: built.form, sourceAt: c?.at, sourceEnd: c?.end },
            ...host.after
          )
          return {
            index,
            candidateId: c?.id,
            lexemeId: host.spec.lexemeId,
            morphemeId: host.spec.morphemeId,
            form: built.form,
            slotKey: built.slotKey,
            markerKeys: host.keys,
            morphs: morphsOf(built)
          }
        })
        const tokenizer = p.settings.tokenizer
        const layout = layoutFromTranslation(a.translation, formatting, tokenizer)
        const sentence = a.kind !== 'phrase'
        const formatted = formatComposedText(
          formatting,
          layout,
          {
            capitalize: a.capitalize ?? sentence,
            defaultPeriod: a.defaultPeriod ?? sentence,
            punctuation: a.punctuation ?? 'auto'
          },
          tokenizer
        )
        const pins = hosts.flatMap((h, i) => [...h.before, words[i], ...h.after])
        const analysis = analyze(p, languageId, a.translation, langs, formatted.text, pins)
        return {
          ...result,
          text: formatted.text,
          words,
          analysis,
          focus: focusOptions(env, hosts, a.focusIndex, a.focusOffset ?? 0),
          needsReview: true,
          punctuationNeedsReview: formatted.review
        }
      }
    )
  ]
}
