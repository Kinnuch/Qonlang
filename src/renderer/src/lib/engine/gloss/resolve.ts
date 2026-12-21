import { stageForms } from '$lib/core/etymologyPaths'
/**
 * 悬浮一个词时认它是哪个词条 / 语素、切分里的每一段挂到哪。
 * 语料页和开始页的画廊共用同一套判断（画廊里的项目没有打开，拿读进来的那一份建一个），
 * 两边悬浮出来的结果才一致。索引、构形词缀、词形表都是第一次用到时才建；项目一改就换一个新的。
 */
import type { Id, Lexeme, Morpheme, Project, Sentence, Token } from '$lib/core/model'
import type { HoverPart } from '$lib/state/wordHover.svelte'
import { glossHasMeaning, lexemeMatchesGloss } from '$lib/core/glossMatch'
import { paradigmAffixes, reverseDerive } from '$lib/engine/morph/reverse'
import { buildIndex, foldDiacritics, variants } from './index'
import { canonicalG } from '$lib/ipa/equivalence'
import {
  homographIds,
  piecesOf,
  rankHomographs,
  surfaceKey,
  type SurfaceEvidence
} from './candidates'

type GlossIndex = ReturnType<typeof buildIndex>

export class WordResolver {
  private idx: GlossIndex | null = null
  private affixCache: ReturnType<typeof paradigmAffixes> | null = null
  private formList: { lexeme: Lexeme; forms: string[] }[] | null = null
  private byId: Map<Id, Lexeme> | null = null
  private precise: Map<string, Lexeme[]> | null = null
  private validMorphemes: Set<Id> | null = null

  constructor(
    private readonly project: Project,
    private readonly languageId: Id | null,
    /** 同形词排序用的旁证（语料页随例句改动重算后传进来；画廊里一次算好） */
    private readonly evidence: () => Map<string, SurfaceEvidence> = () => new Map()
  ) {}

  private index(): GlossIndex | null {
    if (!this.languageId) return null
    this.idx ??= buildIndex(this.project, this.languageId)
    return this.idx
  }
  private affixes(): ReturnType<typeof paradigmAffixes> {
    this.affixCache ??= this.languageId
      ? paradigmAffixes(this.project, this.languageId)
      : { prefixes: [], suffixes: [] }
    return this.affixCache
  }
  private lexemeById(): Map<Id, Lexeme> {
    this.byId ??= new Map(this.project.lexemes.map((l) => [l.id, l]))
    return this.byId
  }

  lexemeOf(tk: Token): Id | null {
    const id = tk.analyses[tk.chosen]?.lexemeId
    return id && this.lexemeById().has(id) ? id : null
  }

  /** 宽松gloss索引同时含去附加符别名；原始完整形式另建一次，不能将śed混作sed的精确命中。 */
  private preciseForms(form: string, sameCaseOnly = false): Lexeme[] {
    if (!this.precise) {
      this.precise = new Map()
      for (const word of this.project.lexemes) {
        if (this.languageId && word.languageId !== this.languageId) continue
        const forms = [
          word.lemma,
          ...stageForms(word),
          ...Object.values(word.stems),
          ...Object.values(word.forms).map((form) => form.surface)
        ]
          .flatMap(variants)
          .map((form) =>
            canonicalG(
              form
                .replace(/^[-=*·']+|[-=·']+$/g, '')
                .trim()
                .normalize('NFC')
            )
          )
        const keys = new Set(
          forms.flatMap((form) => (form ? ['=' + form, '~' + form.toLowerCase()] : []))
        )
        for (const key of keys) {
          const bucket = this.precise.get(key)
          if (bucket) bucket.push(word)
          else this.precise.set(key, [word])
        }
      }
    }
    const key = canonicalG(
      form
        .replace(/^[-=*·']+|[-=·']+$/g, '')
        .trim()
        .normalize('NFC')
    )
    return (
      this.precise.get('=' + key) ??
      (sameCaseOnly ? [] : (this.precise.get('~' + key.toLowerCase()) ?? []))
    )
  }
  private validMorpheme(id: Id | null | undefined): id is Id {
    this.validMorphemes ??= new Set(this.project.morphemes.map((morpheme) => morpheme.id))
    return !!id && this.validMorphemes.has(id)
  }
  private exactMorphemes(form: string, sameCaseOnly = false): Morpheme[] {
    const clean = canonicalG(
      form
        .replace(/^[-=*·']+|[-=·']+$/g, '')
        .trim()
        .normalize('NFC')
    )
    const pool = [
      ...new Map(
        (this.index()?.morphemes.get(surfaceKey(clean)) ?? []).map((morpheme) => [
          morpheme.id,
          morpheme
        ])
      ).values()
    ]
    const sameCase = pool.filter((morpheme) =>
      [morpheme.form, ...morpheme.allomorphs.map((allomorph) => allomorph.form)].some(
        (value) =>
          canonicalG(
            value
              .replace(/^[-=*·']+|[-=·']+$/g, '')
              .trim()
              .normalize('NFC')
          ) === clean
      )
    )
    return sameCase.length ? sameCase : sameCaseOnly ? [] : pool
  }
  private exactCandidates(form: string): { words: Lexeme[]; morphemes: Morpheme[] } {
    const words = this.preciseForms(form, true),
      morphemes = this.exactMorphemes(form, true)
    return words.length || morphemes.length
      ? { words, morphemes }
      : { words: this.preciseForms(form), morphemes: this.exactMorphemes(form) }
  }
  /** 两种类型都先看确切拼写；undefined才允许宽松回退，null表示确切候选仍有歧义。 */
  private exactReference(
    form: string,
    gloss: string
  ): { lexemeId?: Id; morphemeId?: Id } | null | undefined {
    const { words, morphemes } = this.exactCandidates(form)
    if (words.length) {
      const good = words.filter((word) => lexemeMatchesGloss(word, gloss))
      return good.length === 1 ? { lexemeId: good[0].id } : null
    }
    return morphemes.length
      ? morphemes.length === 1
        ? { morphemeId: morphemes[0].id }
        : null
      : undefined
  }

  /** 分析没给出词条时：先查词头 / 词干 / 屈折形，再剥一层构形词缀重查 */
  resolveWord(tk: Token): { lexemeId?: Id; morphemeId?: Id } | null {
    // 1. 用户确认过的分析最可信
    const a = tk.analyses[tk.chosen]
    if (tk.confirmed && this.lexemeOf(tk)) return { lexemeId: this.lexemeOf(tk)! }
    if (tk.confirmed && a?.morphs.length === 1) {
      const part = a.morphs[0]
      if (part.lexemeId && this.lexemeById().has(part.lexemeId)) return { lexemeId: part.lexemeId }
      if (this.validMorpheme(part.morphemeId)) return { morphemeId: part.morphemeId }
    }
    const idx = this.index()
    // 2. 同一个写法在别处被确认过，照搬那次的结论
    const confirmed = (idx?.confirmed.get(tk.lookupSurface ?? tk.surface) ?? []).filter(
      (analysis) => analysis.lexemeId && this.lexemeById().has(analysis.lexemeId)
    )
    const elsewhere =
      new Set(confirmed.map((analysis) => analysis.lexemeId)).size === 1 ? confirmed[0] : undefined
    if (elsewhere?.lexemeId) return { lexemeId: elsewhere.lexemeId }
    const exact = this.exactReference(
      tk.lookupSurface ?? tk.surface,
      a?.morphs.map((m) => m.gloss).join(' ') ?? ''
    )
    if (exact !== undefined) return exact
    const direct = this.lexemeOf(tk)
    if (direct && a?.guess !== 'fold') return { lexemeId: direct }
    // 3. 确认过的切分里认出的语素
    const mid =
      a?.morphs.find((m) => m.morphemeId)?.morphemeId ??
      elsewhere?.morphs.find((m) => m.morphemeId)?.morphemeId
    if (idx) {
      const gloss = a?.morphs.map((m) => m.gloss).join(' ') ?? ''
      const byForm = this.lookupByForm(tk.lookupSurface ?? tk.surface, gloss)
      if (byForm) return { lexemeId: byForm }
      const rev = reverseDerive(tk.lookupSurface ?? tk.surface, this.affixes(), (form) =>
        this.lookupByForm(form, gloss)
      )
      if (rev) return { lexemeId: rev.lexemeId }
      // 再试剥一个语素前缀 / 后缀（语流前缀、格缀这些都在语素表里）
      const byAffix = this.stripMorphemeAffix(tk.lookupSurface ?? tk.surface, gloss)
      if (byAffix) return { lexemeId: byAffix }
      // 还不行就逐段试：已确认的切分里，词干那一段往往才是词典里的形式
      for (const m of a?.morphs ?? []) {
        // 已经挂着语素的段（感音、式、体这些）不是词典里的词：跳过去，找词干那一段
        if (m.morphemeId) continue
        const seg = m.form.replace(/^[-=·']+|[-=·']+$/g, '')
        if (seg.length < 2) continue
        const hit =
          this.lookupByForm(seg, m.gloss || gloss) ??
          this.stripMorphemeAffix(seg, m.gloss || gloss) ??
          this.lookupByGlossAndForm(seg, m.gloss || gloss)
        if (hit) return { lexemeId: hit }
      }
      // 词条里找不到就查语素：限定词、小品词这类都在语素表里
      const key = surfaceKey(tk.lookupSurface ?? tk.surface)
      const morphs = [
        ...new Map(
          (idx.morphemes.get(key) ?? []).map((morpheme) => [morpheme.id, morpheme])
        ).values()
      ]
      const mo = morphs.length === 1 ? morphs[0] : null
      if (mo) return { morphemeId: mo.id }
    }
    return this.validMorpheme(mid) ? { morphemeId: mid } : null
  }

  /** 剥掉一个已知的语素前缀或后缀再查一次 */
  private stripMorphemeAffix(surface: string, gloss: string): Id | null {
    const idx = this.index()
    if (!idx) return null
    const w = surfaceKey(surface)
    for (const { form } of idx.prefixes)
      if (form && w.startsWith(form) && w.length - form.length > 1) {
        const hit = this.lookupByForm(w.slice(form.length), gloss)
        if (hit) return hit
      }
    for (const { form } of idx.suffixes)
      if (form && w.endsWith(form) && w.length - form.length > 1) {
        const hit = this.lookupByForm(w.slice(0, w.length - form.length), gloss)
        if (hit) return hit
      }
    return null
  }

  /**
   * 按形式查词条：同形的候选还要跟标注的意思对得上才认，
   * 一个都对不上就宁可不给，免得悬浮出毫不相干的词。
   */
  private lookupByForm(form: string, gloss: string): Id | null {
    const idx = this.index()
    if (!idx) return null
    const key = surfaceKey(form)
    const folded = foldDiacritics(key)
    const pool = (k: string): Lexeme[] => [
      ...(idx.lemma.get(k) ?? []),
      ...(idx.forms.get(k) ?? []).map((f) => f.lexeme),
      ...(idx.stems.get(k) ?? []),
      ...(idx.intermediates.get(k) ?? []).map((hit) => hit.word)
    ]
    const exact = this.preciseForms(form)
    const cands = [
      ...new Map(
        (exact.length ? exact : pool(key).length ? pool(key) : pool(folded)).map((word) => [
          word.id,
          word
        ])
      ).values()
    ]
    const good = cands.filter((l) => lexemeMatchesGloss(l, gloss))
    return good.length === 1 ? good[0].id : null
  }

  /**
   * 形式对不上时宽一点再找：这门语言里释义对得上 gloss 的词条，某个形式（词头、词干、屈折形，去掉附加符与音节点比）
   * 整个出现在这一段里——带了前缀、重音写法不同的词干也认得出来（wéñgaus 里有 eñgaus）。取包含得最长的那个。
   * gloss 里没有意思成分（纯缩写）时不猜。
   */
  private lookupByGlossAndForm(form: string, gloss: string): Id | null {
    if (!this.languageId || !glossHasMeaning(gloss)) return null
    if (this.preciseForms(form).length) return null
    const foldForm = (x: string): string => foldDiacritics(surfaceKey(x)).replace(/[.·='’-]/g, '')
    const lid = this.languageId
    this.formList ??= this.project.lexemes
      .filter((l) => l.languageId === lid)
      .map((l) => ({
        lexeme: l,
        forms: [
          ...new Set(
            [
              l.lemma,
              ...stageForms(l),
              ...Object.values(l.stems),
              ...Object.values(l.forms).flatMap((f) => f.surface.split(/[,，;；/]\s*/))
            ]
              .map((x) => foldForm(x ?? ''))
              .filter((x) => x.length >= 3)
          )
        ]
      }))
    const f = foldForm(form)
    let best: { id: Id; len: number } | null = null
    const tied = new Set<Id>()
    for (const c of this.formList) {
      const len = Math.max(0, ...c.forms.filter((x) => f.includes(x)).map((x) => x.length))
      if (len && lexemeMatchesGloss(c.lexeme, gloss)) {
        if (!best || len > best.len) {
          best = { id: c.lexeme.id, len }
          tied.clear()
          tied.add(c.lexeme.id)
        } else if (len === best.len) tied.add(c.lexeme.id)
      }
    }
    return tied.size === 1 ? (best?.id ?? null) : null
  }

  /**
   * 悬浮卡顶上的切分：优先用这个词已确认的分析，
   * 每一段能对上语素或词条就挂上，点得开。
   */
  hoverParts(tk: Token): HoverPart[] {
    const idx = this.index()
    const a =
      (tk.confirmed ? tk.analyses[tk.chosen] : null) ??
      idx?.confirmed.get(tk.lookupSurface ?? tk.surface)?.[0] ??
      tk.analyses[tk.chosen]
    if (!a || a.morphs.length < 2) return []
    return a.morphs.map((m) => {
      if (this.validMorpheme(m.morphemeId))
        return { label: m.form, gloss: m.gloss, morphemeId: m.morphemeId }
      if (m.lexemeId && this.lexemeById().has(m.lexemeId))
        return { label: m.form, gloss: m.gloss, lexemeId: m.lexemeId }
      const exact = this.exactReference(m.form, m.gloss)
      if (exact !== undefined) return { label: m.form, gloss: m.gloss, ...exact, missing: !exact }
      const key = m.form.replace(/^[-=·']+|[-=·']+$/g, '')
      const morphs = [
        ...new Map(
          (idx?.morphemes.get(surfaceKey(key)) ?? []).map((morpheme) => [morpheme.id, morpheme])
        ).values()
      ]
      const mo = morphs.length === 1 ? morphs[0] : null
      if (mo) return { label: m.form, gloss: m.gloss, morphemeId: mo.id }
      // 词条：先按形式找；再看整个词分析出来的词条是不是就是这一段（意思对得上）；再按意思 + 形式包含宽一点找
      const main = a.lexemeId ? this.lexemeById().get(a.lexemeId) : undefined
      const lexemeId =
        this.lookupByForm(key, m.gloss) ??
        (main &&
        !this.preciseForms(key).length &&
        glossHasMeaning(m.gloss) &&
        lexemeMatchesGloss(main, m.gloss)
          ? main.id
          : null) ??
        this.lookupByGlossAndForm(key, m.gloss)
      // 既不是语素也挂不上词条——有没有 gloss 都一样：点开是「没有找到」，要手动指定
      return { label: m.form, gloss: m.gloss, lexemeId, missing: !lexemeId }
    })
  }

  /** 便宜的可点判断：重的反推留到真正悬浮时再做 */
  linkable(tk: Token): boolean {
    return (
      !!this.lexemeOf(tk) ||
      (tk.confirmed && (tk.analyses[tk.chosen]?.morphs.length ?? 0) > 0) ||
      !!tk.analyses[tk.chosen]?.morphs.some((m) => m.morphemeId)
    )
  }

  private definitionPieces(id: Id): string[] {
    const l = this.lexemeById().get(id)
    return l ? piecesOf(l.senses.flatMap((se) => Object.values(se.definition)).join('；')) : []
  }
  private rankOf(tk: Token, s: Sentence, ids: Id[]): Id[] {
    return rankHomographs(
      ids,
      s,
      this.evidence().get(surfaceKey(tk.lookupSurface ?? tk.surface)),
      (id) => this.definitionPieces(id)
    )
  }

  /** 这个词可能是哪个词条：确认过的就是它；几个同形词条时按意思线索挑，挑不出来就都给 */
  candidatesOf(tk: Token, s: Sentence): { lexemeId?: Id; morphemeId?: Id }[] {
    if (tk.confirmed) {
      if (this.lexemeOf(tk)) return [{ lexemeId: this.lexemeOf(tk)! }]
      const one = this.resolveWord(tk)
      return one ? [one] : []
    }
    const { words: exact, morphemes } = this.exactCandidates(tk.lookupSurface ?? tk.surface)
    if (!exact.length) {
      if (morphemes.length)
        return morphemes.slice(0, 4).map((morpheme) => ({ morphemeId: morpheme.id }))
    }
    const ids = exact.length
      ? exact.map((word) => word.id)
      : homographIds(tk).filter((id) => this.lexemeById().has(id))
    if (ids.length > 1) return this.rankOf(tk, s, ids).map((id) => ({ lexemeId: id }))
    const one = this.resolveWord(tk)
    return one ? [one] : ids.map((id) => ({ lexemeId: id }))
  }

  /** 几个候选分不出来：这个词在列表里用警告色标出来（与悬浮时并排给候选是同一个判断） */
  ambiguous(tk: Token, s: Sentence): boolean {
    if (tk.confirmed) return false
    const { words: exact, morphemes } = this.exactCandidates(tk.lookupSurface ?? tk.surface)
    if (!exact.length && morphemes.length > 1) return true
    const ids = exact.length
      ? exact.map((word) => word.id)
      : homographIds(tk).filter((id) => this.lexemeById().has(id))
    return ids.length > 1 && this.rankOf(tk, s, ids).length > 1
  }
}
