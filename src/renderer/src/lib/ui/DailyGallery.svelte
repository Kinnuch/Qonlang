<script lang="ts">
  import ScriptText from './ScriptText.svelte'
  import { scriptTextHtml } from '$lib/script/glyphMarks'
  /**
   * 开始页的画廊：从最近打开的项目里抽语料例句、短语和带配图的词，一张一张换着看。
   * 顺序按当天的日期打乱，同一天打开第一张不变；左右两侧的箭头悬停才出现。几个项目里都抽不到就整块不显示。
   * 例句、短语里的词可以悬浮看词卡（用读进来的那个项目查），卡片底部的按钮先打开那个项目再跳过去。
   */
  import { onDestroy, onMount, untrack } from 'svelte'
  import { fly } from 'svelte/transition'
  import { cubicOut } from 'svelte/easing'
  import {
    ChevronLeft,
    ChevronRight,
    Quote,
    MessageSquareQuote,
    Image as ImageIcon
  } from '@lucide/svelte'
  import { platform, type RecentEntry } from '$lib/platform'
  import { parseProject, readProjectText } from '$lib/core/serialize'
  import { ensureScriptFont, fontCss } from '$lib/script/fonts'
  import { sentenceScriptText, textScript } from '$lib/script/lexiconScript'
  import type { Id, LocalizedText, Project, Script, Sentence, Token } from '$lib/core/model'
  import { analyzeToken, buildIndex, tokenize, type GlossIndex } from '$lib/engine/gloss'
  import { piecesOf } from '$lib/engine/gloss/candidates'
  import { tokensMatchText } from '$lib/engine/gloss/tokens'
  import { createSentence } from '$lib/core/factory'
  import { createProjectScriptScopes, type ScriptScopeResolver } from '$lib/core/scriptScope'
  import { WordResolver } from '$lib/engine/gloss/resolve'
  import { collectEvidence } from '$lib/engine/gloss/candidates'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { wordHover } from '$lib/state/wordHover.svelte'
  import { t, pickText } from '$lib/i18n/index.svelte'

  let { recent }: { recent: RecentEntry[] } = $props()

  interface Source {
    entry: RecentEntry
    project: Project
    /** 语言 id → 分词索引（悬浮短语里的词时才建） */
    indexes: Map<Id, GlossIndex>
    /** 语言 id → 认词（悬浮例句里的词时才建，跟语料页同一套判断） */
    resolvers: Map<Id, WordResolver>
    /** 短语 id → 分析好的样子（第一次画这张时才分析） */
    phrases: Map<Id, Sentence>
    /** 文件读入后的只读快照；量取许多卡片时共用目录树。 */
    scope: (languageId: Id) => ScriptScopeResolver
  }
  type Slide =
    | { kind: 'sentence'; key: string; source: number; sentence: Sentence; translation: string }
    | {
        kind: 'phrase'
        key: string
        source: number
        phraseId: Id
        languageId: Id
        text: string
        translation: string
        translations: LocalizedText
      }
    | {
        kind: 'image'
        key: string
        source: number
        lexemeId: Id
        languageId: Id
        lemma: string
        gloss: string
        image: string
      }

  /** 最多读几个最近打开的项目 */
  const MAX_SOURCES = 3
  /** 例句的词之间补一个空格（块两头的空白会被模板吃掉，用变量写进去） */
  const SPACE = ' '
  let sources = $state.raw<Source[]>([])
  let slides = $state.raw<Slide[]>([])
  let at = $state(0)
  let dir = $state(1)
  /**
   * 句子一行放不下时怎么办（设置 → 应用）：skip 只从放得下的里挑（默认）；
   * cut 照样挑，在词与词之间截断；wrap 换行显示，卡片跟着长高
   */
  const longMode = $derived(ui.prefs.galleryLong ?? 'skip')
  /** 画廊有多宽（量出来的）；按它判断一句放不放得下 */
  let galleryW = $state(0)
  /** 放得下的那些（skip 模式用）；还没量过是 null */
  let fitKeys = $state.raw<Set<string> | null>(null)
  /** 眼下轮着看的：skip 模式只挑放得下的（一句都放不下就退回全部、截断着显示） */
  const shown = $derived.by((): Slide[] => {
    if (longMode !== 'skip') return slides
    if (!fitKeys) return []
    const ok = slides.filter((s) => fitKeys!.has(s.key))
    return ok.length ? ok : slides
  })
  const slide = $derived(shown.length ? shown[at % shown.length] : null)
  const reduced =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  // 最近打开的列表变了才重读；先让开始页画出来，再读文件
  let loadedFor = ''
  $effect(() => {
    const entries = recent.filter((r) => r.path).slice(0, MAX_SOURCES)
    const key = entries.map((r) => r.path).join('\n')
    if (key === loadedFor) return
    loadedFor = key
    const timer = setTimeout(() => void load(entries, key), 150)
    return () => clearTimeout(timer)
  })

  async function load(entries: RecentEntry[], key: string): Promise<void> {
    const got: Source[] = []
    for (const entry of entries) {
      try {
        const r = await platform.openRecent(entry)
        if (r) {
          const project = parseProject(await readProjectText(r.content))
          got.push({
            entry,
            project,
            scope: createProjectScriptScopes(project),
            indexes: new Map(),
            resolvers: new Map(),
            phrases: new Map()
          })
        }
      } catch {
        // 文件不在了、不是合法的项目：跳过这一个
      }
      if (key !== loadedFor) return
    }
    sources = got
    slides = shuffled(collect(got), daySeed())
    at = 0
  }

  /**
   * 这一句 / 这条短语的文字写法（转写按文字页的映射规则转过来的），画在原文上面一行。
   * 这门语言有几套文字就画几行；没有文字的项目这里是空的
   */
  function scriptLines(
    src: Source,
    sen: Sentence,
    kind: 'sentence' | 'phrase'
  ): { id: Id; script: Script; text: string; css: string; rtl: boolean; name: string }[] {
    const lang = src.project.languages.find((l) => l.id === sen.languageId)
    if (!lang) return []
    const out: { id: Id; script: Script; text: string; css: string; rtl: boolean; name: string }[] =
      []
    const scope = src.scope(lang.id)
    for (const sc of kind === 'sentence' ? scope.visible(sen) : scope.applicable(sen)) {
      ensureScriptFont(sc)
      const text =
        kind === 'sentence'
          ? sentenceScriptText(src.project, lang, sc, sen, undefined, scope)
          : textScript(src.project, lang, sc, sen.text, sen.tokens)
      if (text.trim())
        out.push({
          id: sc.id,
          script: sc,
          text,
          css: fontCss(sc),
          rtl: sc.direction === 'rtl',
          name: sc.name
        })
    }
    return out
  }

  function collect(list: Source[]): Slide[] {
    const out: Slide[] = []
    list.forEach((s, source) => {
      const p = s.project
      const langs = p.settings.glossLanguages
      // 同一个项目里原文一样的只留一张（短语常常就是从例句里摘的，例句那张能悬浮看词）
      const seen = new Set<string>()
      const fresh = (text: string): boolean => {
        const k = text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
        if (!k || seen.has(k)) return false
        seen.add(k)
        return true
      }
      for (const x of p.sentences)
        if (fresh(x.text))
          out.push({
            kind: 'sentence',
            key: `${source}:s:${x.id}`,
            source,
            sentence: x,
            translation: pickText(x.translation, langs)
          })
      for (const x of p.phrasebook)
        if (fresh(x.text))
          out.push({
            kind: 'phrase',
            key: `${source}:p:${x.id}`,
            source,
            phraseId: x.id,
            languageId: x.languageId,
            text: x.text,
            translation: pickText(x.translation, langs),
            translations: x.translation
          })
      for (const l of p.lexemes) {
        const image = l.images.find((im) => im.dataUrl)?.dataUrl
        if (image)
          out.push({
            kind: 'image',
            key: `${source}:i:${l.id}`,
            source,
            lexemeId: l.id,
            languageId: l.languageId,
            lemma: l.lemma,
            gloss: pickText(l.senses[0]?.definition, langs),
            image
          })
      }
    })
    return out
  }

  /** 当天的种子：同一天打开，第一张是同一句 */
  function daySeed(): number {
    const d = new Date()
    const s = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
    let h = 2166136261
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
    return h >>> 0 || 1
  }
  function shuffled<T>(items: T[], seed: number): T[] {
    const a = [...items]
    let x = seed
    const rand = (): number => {
      x ^= x << 13
      x ^= x >>> 17
      x ^= x << 5
      return (x >>> 0) / 4294967296
    }
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }

  function go(step: number): void {
    if (shown.length < 2) return
    wordHover.hide(true)
    dir = step
    at = (at + step + shown.length) % shown.length
  }

  /**
   * 每张一种渐变，但**只在当前主题的主色调附近摆动**：两个色标都是 `--accent` 转一点色相，
   * 换皮肤就跟着换，整个界面看着是一套。摆多少按这张的 key 定（同一张每次打开都一样）。
   */
  const HUE_SPAN = 14
  function gradientOf(key: string): string {
    let h = 0
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
    /** 把散列摊到 ±span 度 */
    const swing = (n: number, span: number): number => (n % (span * 2 + 1)) - span
    const a = swing(h, HUE_SPAN)
    // 第二个色标再往同一侧偏开一截，渐变才有层次，又不会跑出主色调
    const b = a + 18 + swing(h >>> 7, 6)
    const stop = (deg: number, tint: string, light: string): string =>
      `color-mix(in srgb, hsl(from var(--accent) calc(h + ${deg}) s calc(l * ${light})) ${tint}, var(--bg-elev))`
    return `background: linear-gradient(115deg, ${stop(a, 'var(--tint-a)', '1')}, ${stop(b, 'var(--tint-b)', '1.06')})`
  }

  // ───── 悬浮词卡：用读进来的项目查，底部按钮先打开那个项目 ─────
  function useSource(src: Source): void {
    wordHover.project = src.project
    wordHover.opener = (target) => void openTarget(src, target)
  }
  async function openTarget(
    src: Source,
    target: { lexemeId: Id | null; morphemeId: Id | null; languageId: Id }
  ): Promise<void> {
    if (!(await projectState.openRecent(src.entry))) return
    if (target.lexemeId) ui.jump('lexicon', 'lexeme', target.lexemeId, target.languageId)
    else if (target.morphemeId)
      ui.jump('morphemes', 'morpheme', target.morphemeId, target.languageId)
  }
  const tokenLinked = (src: Source, sentence: Sentence, tk: Token): boolean =>
    resolverOf(src, sentence.languageId).linkable(tk)
  /** 铅笔：打开那个项目、跳到语料里这一句，在第 at 个词上打开「应该是哪个词」 */
  async function editInCorpus(
    src: Source,
    sentence: Sentence,
    at: number,
    index: number | null
  ): Promise<void> {
    if (!(await projectState.openRecent(src.entry))) return
    ui.pendingWordEdit = { sentenceId: sentence.id, at, index }
    ui.jump('corpus', 'sentence', sentence.id, sentence.languageId)
  }
  /** 这个项目、这门语言的认词：第一次悬浮时建，旁证（同形词排序用）一次算好 */
  function resolverOf(src: Source, languageId: Id): WordResolver {
    let r = src.resolvers.get(languageId)
    if (!r) {
      const evidence = collectEvidence(src.project.sentences, languageId)
      r = new WordResolver(src.project, languageId, () => evidence)
      src.resolvers.set(languageId, r)
    }
    return r
  }
  /**
   * 悬浮例句里的词：跟语料页一样认——存着的分析没挂上词条时也按词形、构形词缀、切分反查，
   * 切分里的每一段也挂上，点得开。项目没打开，写不回去：几个候选只是换着看，没找到的点「改」去语料里指定
   */
  function hoverToken(
    e: MouseEvent,
    src: Source,
    sentence: Sentence,
    at: number,
    inCorpus = true
  ): void {
    if (wordHover.pinned) return
    const tk = sentence.tokens[at]
    if (!tk) return
    const r = resolverOf(src, sentence.languageId)
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    useSource(src)
    // 短语不在语料里，没地方去改
    wordHover.editAt = inCorpus ? (index) => void editInCorpus(src, sentence, at, index) : null
    const cands = r.candidatesOf(tk, sentence)
    if (cands.length > 1) {
      wordHover.showCandidates(cands, rect, () => {})
      return
    }
    const parts = r.hoverParts(tk)
    const miss = parts.findIndex((p) => p.missing)
    if (miss >= 0) return wordHover.showMissing(parts[miss].label, miss, rect, parts, null)
    const target = cands[0]
    if (!target) return wordHover.showMissing(tk.surface, null, rect, parts, null)
    if (target.lexemeId) wordHover.show(target.lexemeId, rect, parts)
    else if (target.morphemeId) wordHover.showMorpheme(target.morphemeId, rect, parts)
  }
  /**
   * 短语当一句例句来认：按项目的分词设置切词、逐词分析（带上译文挑同形词），
   * 悬浮时跟例句走同一套——切分里的每一段都挂上，没找到的写「没有找到」
   */
  function phraseSentence(
    src: Source,
    p: { phraseId: Id; languageId: Id; text: string; translations: LocalizedText }
  ): Sentence {
    const hit = src.phrases.get(p.phraseId)
    if (hit) return hit
    let idx = src.indexes.get(p.languageId)
    if (!idx) {
      idx = buildIndex(src.project, p.languageId)
      src.indexes.set(p.languageId, idx)
    }
    const settings = src.project.settings
    const tr = Object.values(p.translations ?? {}).join('；')
    const hint = tr.trim() ? piecesOf(tr) : undefined
    const s = createSentence(p.languageId)
    s.id = p.phraseId
    s.text = p.text
    s.translation = p.translations ?? {}
    s.folderId = src.project.phrasebook.find((x) => x.id === p.phraseId)?.folderId
    const opts = {
      mode: settings.tokenizer,
      pattern: settings.tokenizerPattern,
      letters: idx.wordChars + (settings.tokenizerLetters ?? '')
    }
    // 短语在项目里「改」过就存着自己的分析（0.12.1 起）：原文没动过就照它来，跟短语页看到的一样；
    // 原来这里每次都从原文重新自动分析，项目里指定过的词条到了开始页又变回自动认的那个
    const own = src.project.phrasebook.find((x) => x.id === p.phraseId)?.tokens
    if (
      own?.length &&
      tokensMatchText(
        p.text,
        own.map((t) => t.surface),
        opts
      )
    ) {
      s.tokens = own
      src.phrases.set(p.phraseId, s)
      return s
    }
    s.tokens = tokenize(p.text, opts).map((w) => ({
      surface: w,
      analyses: analyzeToken(idx, w, settings.morphemeBoundaries, hint),
      chosen: 0,
      confirmed: false
    }))
    src.phrases.set(p.phraseId, s)
    return s
  }
  /**
   * 原文切成几段：词（at 是第几个词）和词之间原样留着的标点、空格。
   * 词在原文里按顺序找不到（分词改过写法）时给 null，退回用空格把词连起来
   */
  function textPieces(text: string, tokens: Token[]): { text: string; at: number | null }[] | null {
    if (!tokens.length) return null
    const out: { text: string; at: number | null }[] = []
    const lower = text.toLowerCase()
    let pos = 0
    for (let i = 0; i < tokens.length; i++) {
      const w = tokens[i].surface
      let j = text.indexOf(w, pos)
      if (j < 0) j = lower.indexOf(w.toLowerCase(), pos)
      if (j < 0) return null
      if (j > pos) out.push({ text: text.slice(pos, j), at: null })
      out.push({ text: text.slice(j, j + w.length), at: i })
      pos = j + w.length
    }
    if (pos < text.length) out.push({ text: text.slice(pos), at: null })
    return out
  }
  function hoverLexeme(e: MouseEvent, src: Source, id: Id | null): void {
    if (!id || wordHover.pinned) return
    useSource(src)
    wordHover.show(id, (e.currentTarget as HTMLElement).getBoundingClientRect())
  }

  /** 当前这一张（例句、短语）：分析好的句子、文字写法、原文切成的段 */
  const current = $derived.by(() => {
    if (!slide || slide.kind === 'image') return null
    const src = sources[slide.source]
    if (!src) return null
    const sen = slide.kind === 'sentence' ? slide.sentence : phraseSentence(src, slide)
    return {
      src,
      sen,
      scripts: scriptLines(src, sen, slide.kind),
      pieces: textPieces(sen.text, sen.tokens)
    }
  })
  /** 当前这张要画几行文字写法（一套文字一行）：几套文字就几行，卡片跟着长高 */
  const scriptRows = $derived(current?.scripts.length ?? 0)
  /** 换行模式下量出来的正文高度 */
  let contentH = $state(0)
  /** 这张卡片多高：顶上一行标签 + 文字写法每行 30 + 原文 26 + 译文 20，上下各留 12；换行模式按量出来的高度 */
  const cardH = $derived.by(() => {
    const sub = slide && (slide.kind === 'image' ? slide.gloss : slide.translation) ? 20 : 0
    const base = 26 + 12 * 2 + scriptRows * 30 + 26 + sub
    return longMode === 'wrap' && contentH ? Math.max(base, 26 + 12 * 2 + contentH + 4) : base
  })

  // ───── 一行放不放得下：用画布按页面上同一套字体量字宽 ─────
  let probeMain = $state<HTMLElement | null>(null)
  let probeSub = $state<HTMLElement | null>(null)
  let probeFrom = $state<HTMLElement | null>(null)
  /**
   * 量文字写法那一行用的：自己建的一个藏起来的 span（不归 Svelte 管，改它的字不会跟模板打架），
   * 字体来自那套文字的样式
   */
  let meter: HTMLSpanElement | null = null
  onMount(() => {
    meter = document.createElement('span')
    meter.setAttribute('aria-hidden', 'true')
    document.body.append(meter)
    return () => meter?.remove()
  })
  const ctx =
    typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
  /** 网页字体（语料字体、文字的内嵌字体）装好之前量出来的宽不准：装好了再量一遍 */
  let fontsReady = $state(0)
  if (typeof document !== 'undefined' && document.fonts)
    void document.fonts.ready.then(() => (fontsReady += 1))
  /** 左右各留给翻页箭头 56px（跟 .slide 的内边距一致） */
  const SIDE = 56
  const fontOf = (probe: HTMLElement | null): string => (probe ? getComputedStyle(probe).font : '')
  function textW(font: string, text: string): number {
    if (!ctx || !font) return 0
    ctx.font = font
    return ctx.measureText(text).width
  }
  /** 文字写法那一行：字体来自那套文字，拿藏着的探针量 */
  function scriptW(css: string, text: string, script: Script): number {
    if (!meter) return 0
    meter.style.cssText = `${css};position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;font-size:22px;line-height:1.3`
    meter.innerHTML = scriptTextHtml(script, text)
    return meter.getBoundingClientRect().width
  }
  /** 落款让出多宽（它最多占画廊宽的 34%，跟 .from 的 max-width 一致） */
  function fromRoom(fromFont: string, text: string, w: number): number {
    return Math.max(0, Math.min(textW(fromFont, text), w * 0.34) - 22)
  }
  /** 一张卡片的每一行都放得下吗（skip 模式靠它挑句子） */
  function fitsIn(
    s: Slide,
    w: number,
    fonts: { main: string; sub: string; from: string }
  ): boolean {
    const inner = w - SIDE * 2 - 4
    const src = sources[s.source]
    if (!src) return false
    const sub = s.kind === 'image' ? s.gloss : s.translation
    const room = fromRoom(fonts.from, fromOf(s), w)
    const main = s.kind === 'image' ? s.lemma : s.kind === 'sentence' ? s.sentence.text : s.text
    if (textW(fonts.main, main) > inner - (sub ? 0 : room)) return false
    if (sub && textW(fonts.sub, sub) > inner - room) return false
    if (s.kind === 'image') return true
    // 文字写法：短语这里不做整句分析（几十条太费），按原文转写量个大概
    const lines =
      s.kind === 'sentence'
        ? scriptLines(src, s.sentence, 'sentence')
        : scriptLinesOf(src, s.languageId, s.text, s.phraseId)
    return lines.every((l) => scriptW(l.css, l.text, l.script) <= inner)
  }
  function scriptLinesOf(
    src: Source,
    languageId: Id,
    text: string,
    phraseId: Id
  ): { text: string; css: string; script: Script }[] {
    const lang = src.project.languages.find((l) => l.id === languageId)
    if (!lang) return []
    const phrase = src.project.phrasebook.find((item) => item.id === phraseId)
    return (phrase ? src.scope(languageId).applicable(phrase) : [])
      .map((sc) => ({
        script: sc,
        text: textScript(src.project, lang, sc, text),
        css: fontCss(sc)
      }))
      .filter((x) => x.text.trim())
  }
  // skip 模式：画廊宽度一变（或者字体装好了）就重新挑一遍放得下的
  $effect(() => {
    const w = galleryW
    const list = slides
    void fontsReady
    if (longMode !== 'skip' || !w || !list.length || !probeMain || !probeSub || !probeFrom) return
    const first = untrack(() => fitKeys) === null
    const timer = setTimeout(
      () => {
        const fonts = { main: fontOf(probeMain), sub: fontOf(probeSub), from: fontOf(probeFrom) }
        const keep = untrack(() => slide?.key)
        const next = new Set(list.filter((s) => fitsIn(s, w, fonts)).map((s) => s.key))
        fitKeys = next
        // 正看着的那张还在就停在它上面，不然从头轮
        const pool = list.filter((s) => next.has(s.key))
        const i = keep ? pool.findIndex((s) => s.key === keep) : -1
        at = i >= 0 ? i : 0
      },
      first ? 0 : 150
    )
    return () => clearTimeout(timer)
  })
  /** 一句都放不下（skip 模式只好全拿出来）：按截断显示 */
  const noneFit = $derived(!!fitKeys && !slides.some((s) => fitKeys!.has(s.key)))
  const cutting = $derived(longMode === 'cut' || (longMode === 'skip' && noneFit))
  /**
   * 截断：一段一段往上加，加到再加一段就放不下为止，只在词与词之间断（词是按项目的分词方式切的），
   * 结尾不留空白。放得下就是 null（整句照画）
   */
  function cutCount(parts: string[], font: string, avail: number): number | null {
    if (textW(font, parts.join('')) <= avail) return null
    const ell = textW(font, ' …')
    let acc = ''
    let best = 0
    for (let i = 0; i < parts.length; i++) {
      acc += parts[i]
      if (textW(font, acc) + ell > avail) break
      best = i + 1
    }
    while (best > 0 && !parts[best - 1].trim()) best--
    return Math.max(1, best)
  }
  /** 原文这一行画到第几段（截断模式） */
  const mainCut = $derived.by((): number | null => {
    void fontsReady
    if (!cutting || !slide || !galleryW || !probeMain) return null
    const inner = galleryW - SIDE * 2 - 4
    const sub = slide.kind === 'image' ? slide.gloss : slide.translation
    const room = sub ? 0 : fromRoom(fontOf(probeFrom), fromText, galleryW)
    if (slide.kind === 'image' || !current) return null
    const parts = current.pieces
      ? current.pieces.map((p) => p.text)
      : current.sen.tokens.flatMap((tk, i) => (i ? [SPACE, tk.surface] : [tk.surface]))
    return cutCount(parts, fontOf(probeMain), inner - room)
  })
  /** 译文这一行截到哪（截断模式，只管用空格隔词的文字；汉字这类逐字都能断，交给省略号） */
  const subCut = $derived.by((): string | null => {
    void fontsReady
    if (!cutting || !slide || !galleryW || !probeSub) return null
    const sub = slide.kind === 'image' ? slide.gloss : slide.translation
    if (!sub || !/\s/.test(sub.trim())) return null
    const avail = galleryW - SIDE * 2 - 4 - fromRoom(fontOf(probeFrom), fromText, galleryW)
    const parts = sub.split(/(\s+)/).filter(Boolean)
    const n = cutCount(parts, fontOf(probeSub), avail)
    return n === null ? null : parts.slice(0, n).join('').trimEnd() + ' …'
  })
  /** 这张卡片是哪门语言的：来源里写到具体语言（项目 · 语言） */
  const fromText = $derived(slide ? fromOf(slide) : '')
  function fromOf(slide: Slide): string {
    const src = sources[slide.source]
    if (!src) return ''
    const name = src.project.meta.name
    const lid =
      slide.kind === 'sentence'
        ? slide.sentence.languageId
        : slide.kind === 'phrase'
          ? slide.languageId
          : slide.lexemeId
            ? slide.languageId
            : null
    const lang = lid ? src.project.languages.find((l) => l.id === lid) : null
    // 项目名跟语言名一样（一个项目就一门语言时常见）就只写一个；
    // 只差空格、竖线、中点这些的也算一样（「海岛诺连语 | Sma Nóriendi」与「海岛诺连语 Sma Nóriendi」）
    const bare = (x: string): string =>
      x
        .normalize('NFC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '')
    const same =
      !!lang?.name && (bare(lang.name).includes(bare(name)) || bare(name).includes(bare(lang.name)))
    return lang?.name && !same ? `${name} · ${lang.name}` : name
  }

  /** 落款的宽度：只有最后一行（跟落款在同一高度）让出这么宽，上面几行照样用满 */
  let fromW = $state(0)

  onDestroy(() => wordHover.hide(true))
</script>

{#if slides.length}
  <div
    class="gallery"
    class:wrap={longMode === 'wrap'}
    style:--card-h={`${cardH}px`}
    role="region"
    aria-label={t('welcome.galleryLabel')}
    bind:clientWidth={galleryW}
  >
    <!-- 量字宽用的探针：跟正文同一套样式，藏起来不占地方 -->
    <div class="probes" aria-hidden="true">
      <span class="main data" bind:this={probeMain}>x</span>
      <span class="sub" bind:this={probeSub}>x</span>
      <span class="from-probe" bind:this={probeFrom}>x</span>
    </div>
    {#if slide}
      {@const src = sources[slide.source]}
      {#key slide.key}
        <div
          class="slide"
          class:photo={slide.kind === 'image'}
          style={slide.kind === 'image' ? '' : gradientOf(slide.key)}
          in:fly={{ x: 56 * dir, duration: reduced ? 0 : 420, easing: cubicOut }}
          out:fly={{ x: -56 * dir, duration: reduced ? 0 : 420, easing: cubicOut }}
        >
          {#if slide.kind === 'image'}
            <div class="blur" style={`background-image: url("${slide.image}")`}></div>
            <div class="shade"></div>
          {/if}
          <div class="head">
            <span class="badge-icon" aria-hidden="true">
              {#if slide.kind === 'image'}<ImageIcon
                  size={13}
                />{:else if slide.kind === 'phrase'}<MessageSquareQuote size={13} />{:else}<Quote
                  size={13}
                />{/if}
            </span>
            <span class="grow"></span>
            <span class="daily"
              >{slide.kind === 'image' ? t('welcome.dailyWord') : t('welcome.dailySentence')}</span
            >
          </div>
          <div
            class="content"
            style:--from-room={`${Math.max(0, fromW - 22)}px`}
            bind:clientHeight={contentH}
          >
            {#if current && (slide.kind === 'sentence' || slide.kind === 'phrase')}
              {@const sen = current.sen}
              {@const inCorpus = slide.kind === 'sentence'}
              {@const pieces = current.pieces}
              {#each current.scripts as sl (sl.id)}
                <span class="script" style={sl.css} dir={sl.rtl ? 'rtl' : 'ltr'} title={sl.name}
                  ><ScriptText script={sl.script} text={sl.text} /></span
                >
              {/each}
              <!-- 截断模式：画到 mainCut 那一段为止，在词与词之间断开，后面补一个省略号 -->
              <span class="main data"
                >{#if pieces}{#each mainCut === null ? pieces : pieces.slice(0, mainCut) as pc, k (k)}{#if pc.at === null}{pc.text}{:else}{@const i =
                        pc.at}<span
                        class="w"
                        class:link={tokenLinked(src, sen, sen.tokens[i])}
                        role="link"
                        tabindex="-1"
                        onmouseenter={(e) => hoverToken(e, src, sen, i, inCorpus)}
                        onmouseleave={() => wordHover.hide()}>{pc.text}</span
                      >{/if}{/each}{:else if sen.tokens.length}{#each mainCut === null ? sen.tokens : sen.tokens.slice(0, Math.ceil(mainCut / 2)) as tk, i (i)}{#if i}{SPACE}{/if}<span
                      class="w"
                      class:link={tokenLinked(src, sen, tk)}
                      role="link"
                      tabindex="-1"
                      onmouseenter={(e) => hoverToken(e, src, sen, i, inCorpus)}
                      onmouseleave={() => wordHover.hide()}>{tk.surface}</span
                    >{/each}{:else}{sen.text}{/if}{#if mainCut !== null}<span class="ell">
                    …</span
                  >{/if}</span
              >
            {:else if slide.kind === 'image'}
              {@const pic = slide}
              <span
                class="main data w link"
                role="link"
                tabindex="-1"
                onmouseenter={(e) => hoverLexeme(e, src, pic.lexemeId)}
                onmouseleave={() => wordHover.hide()}>{pic.lemma}</span
              >
            {/if}
            {#if slide.kind === 'image' ? slide.gloss : slide.translation}
              <span class="sub"
                >{subCut ?? (slide.kind === 'image' ? slide.gloss : slide.translation)}</span
              >
            {/if}
          </div>
          <span class="from" bind:offsetWidth={fromW}>{fromText}</span>
        </div>
      {/key}
    {/if}
    {#if shown.length > 1}
      <button
        class="nav prev"
        title={t('welcome.galleryPrev')}
        aria-label={t('welcome.galleryPrev')}
        onclick={() => go(-1)}><ChevronLeft size={18} /></button
      >
      <button
        class="nav next"
        title={t('welcome.galleryNext')}
        aria-label={t('welcome.galleryNext')}
        onclick={() => go(1)}><ChevronRight size={18} /></button
      >
    {/if}
  </div>
{/if}

<style>
  .gallery {
    position: relative;
    width: 100%;
    /* 高度按当前这张有几行算（cardH）：文字写法一套一行，多的不会被挤掉 */
    height: var(--card-h, 84px);
    transition: height 0.2s;
    /* 开始页主栏是纵向 flex：内容比窗口高时（有恢复提示条、英文模板说明更长）会把这个 overflow:hidden 的块压扁 */
    flex-shrink: 0;
    margin-bottom: 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    background: var(--bg-elev);
    /* 渐变里混进多少颜色（gradientOf）；深色底上同样的比例显得又闷又艳，少混一点 */
    --tint-a: 30%;
    --tint-b: 26%;
  }
  :global([data-theme='dark']) .gallery {
    --tint-a: 18%;
    --tint-b: 16%;
  }
  .slide {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 12px 56px;
  }
  /* 顶上一行：左边一个小图标说明这张是什么，右边写「每日一句」 */
  .head {
    position: absolute;
    z-index: 1;
    top: 8px;
    left: 14px;
    right: 14px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-3);
    pointer-events: none;
  }
  .badge-icon {
    display: inline-flex;
    color: var(--accent-text);
  }
  .daily {
    letter-spacing: 0.04em;
  }
  .photo .head,
  .photo .daily {
    color: rgba(255, 255, 255, 0.85);
  }
  .photo .badge-icon {
    color: #fff;
  }
  .content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    margin-top: 10px;
  }
  /*
   * 落款贴在右下角，跟最后一行（译文，没有译文就是原文）在同一高度：只有这一行让出落款的宽度，
   * 让多少按落款实际多宽算（原来所有行固定留 96px，项目名、语言名一长还是压上去）
   */
  .content > :last-child {
    padding-inline-end: var(--from-room, 0px);
  }
  .main {
    font-size: 18px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* 文字写法那一行：按这套文字的字体画，排在原文上面 */
  .script {
    font-size: 22px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-bottom: 2px;
  }
  .sub {
    font-size: 13px;
    color: var(--text-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* 落款（项目 · 语言）：贴右下角，正文那一栏给它让出地方，不会压在一起 */
  .from {
    position: absolute;
    z-index: 1;
    right: 20px;
    bottom: 10px;
    /* 落款再长也只占这么宽（多的省略），译文才是主角 */
    max-width: 34%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    color: var(--text-3);
  }
  /* 量字宽用的探针：藏在画廊外面，只拿它的字体 */
  .probes {
    position: absolute;
    left: -9999px;
    top: 0;
    visibility: hidden;
    pointer-events: none;
    white-space: nowrap;
  }
  .probes .from-probe {
    font-size: 11px;
  }
  /* 换行模式：放不下就换行，卡片高度按量出来的正文高度 */
  .wrap .main,
  .wrap .sub,
  .wrap .script {
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
    overflow-wrap: anywhere;
  }
  .w.link {
    cursor: pointer;
  }
  .w.link:hover {
    text-decoration: underline dotted;
    text-underline-offset: 3px;
  }
  /* 带配图的词：图片裁满横条再模糊，压一层暗色，字用白色 */
  .blur {
    position: absolute;
    inset: -24px;
    background-size: cover;
    background-position: center;
    filter: blur(14px);
    transform: scale(1.08);
  }
  .shade {
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.18));
  }
  .photo .main,
  .photo .sub,
  .photo .from {
    color: #fff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
  }
  .photo .sub,
  .photo .from {
    color: rgba(255, 255, 255, 0.85);
  }
  .nav {
    position: absolute;
    z-index: 2;
    top: 50%;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    color: var(--text);
    background: color-mix(in srgb, var(--bg-elev) 55%, transparent);
    opacity: 0;
    cursor: pointer;
    transition:
      opacity 0.2s,
      background 0.2s;
  }
  .nav.prev {
    left: 12px;
  }
  .nav.next {
    right: 12px;
  }
  .gallery:hover .nav,
  .nav:focus-visible {
    opacity: 1;
  }
  .nav:hover {
    background: color-mix(in srgb, var(--bg-elev) 88%, transparent);
  }
</style>
