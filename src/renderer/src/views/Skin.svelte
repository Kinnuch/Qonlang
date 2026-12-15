<script lang="ts">
  import DocumentToolbarSettings from '$lib/ui/DocumentToolbarSettings.svelte'
  import ScriptText from '$lib/ui/ScriptText.svelte'
  import { matchQuery, parseQuery } from '$lib/core/query'
  import { rangeFill } from '$lib/ui/rangeFill'
  import { sectionCollapsed } from '$lib/ui/section.svelte'
  import SectionHead from '$lib/ui/SectionHead.svelte'
  import {
    CARD_BASE_PX,
    CARD_SIZE_MAX,
    CARD_SIZE_MIN,
    blockSize,
    cardBlocks,
    cardBlockVisible,
    setCardBlockVisible,
    type CardBlock
  } from '$lib/ui/cardBlocks'
  import { SEARCH_FIELDS } from '$lib/core/searchFields'
  /** 皮肤：预设 / 颜色 / 字体 / 字体库；检视器里是实时预览。 */
  import { ui } from '$lib/state/ui.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { fontLibrary } from '$lib/state/fonts.svelte'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import HelpDot from '$lib/ui/HelpDot.svelte'
  import {
    SKIN_PRESETS,
    SKIN_VARS,
    FONT_CATALOG,
    COMMON_SYSTEM_FONTS,
    fontSample,
    previewFamily,
    DEFAULT_SKIN,
    corpusBoldSettings,
    type CorpusBold,
    EMPTY_FONTS,
    BACKGROUND_FITS,
    DEFAULT_BACKGROUND,
    type FontSlot,
    type FontEntry,
    type Skin,
    type SkinBackground
  } from '$lib/skin/presets'
  import { exportSkinFile, parseSkinFile } from '$lib/skin/transfer'
  import {
    FONT_SIZE_MIN,
    FONT_SIZE_MAX,
    FONT_SIZE_STEP,
    fontSize,
    validFontSize
  } from '$lib/skin/fontSizes'
  import {
    corpusTextSize,
    CORPUS_TEXT_SIZE_MIN,
    CORPUS_TEXT_SIZE_MAX,
    CORPUS_TEXT_SIZE_STEP
  } from '$lib/ui/corpusTextSize'
  import { platform } from '$lib/platform'
  import { inkTransition } from '$lib/skin/ink'
  import Portal from '$lib/ui/Portal.svelte'
  import Hint from '$lib/ui/Hint.svelte'
  import { flashOn } from '$lib/ui/flash'
  import {
    Download,
    Check,
    Trash2,
    RotateCcw,
    FolderPlus,
    Loader,
    Save,
    Pencil,
    GripVertical,
    ImagePlus,
    FileDown,
    FileUp
  } from '@lucide/svelte'
  import { newId } from '$lib/core/factory'
  import { interlinear } from '$lib/engine/gloss'
  import { ensureScriptFont, fontFamilyCss } from '$lib/script/fonts'
  import GuideLink from '$lib/ui/GuideLink.svelte'
  import LexemeCard from '$lib/ui/LexemeCard.svelte'
  import { createLexeme } from '$lib/core/factory'
  import type { Lexeme, Project } from '$lib/core/model'

  let { inspectorTitle = $bindable('') }: { inspectorTitle?: string } = $props()
  $effect(() => {
    inspectorTitle = t('skin.preview')
  })

  const skin = $derived(ui.prefs.skin)
  const theme = $derived(ui.resolvedTheme)
  const zh = $derived(i18n.locale.startsWith('zh'))
  const SLOTS: FontSlot[] = ['ui', 'data', 'mono', 'corpusText', 'corpusTr', 'gloss', 'script']
  const exampleSize = $derived(corpusTextSize(ui.prefs.corpusTextScale))
  const sourceBold = $derived(corpusBoldSettings(skin.corpusBold))
  function setSourceBold(change: Partial<CorpusBold>): void {
    skin.corpusBold = corpusBoldSettings({ ...sourceBold, ...change })
    skin.preset = 'custom'
    bump('font:corpusText')
    save()
  }
  /** 顶栏搜索：字体按名称、说明、标签筛 */
  const fontQuery = $derived(parseQuery(ui.search, SEARCH_FIELDS.skin))
  const catalogShown = $derived(
    FONT_CATALOG.filter((f) =>
      matchQuery(fontQuery, (field) =>
        field === 'name'
          ? [f.family, f.zhName ?? '']
          : field === 'tag'
            ? f.tags
            : [f.family, f.zhName ?? '', f.desc.zh, f.desc.en, ...f.tags]
      )
    )
  )
  const fontOptions = $derived([
    ...new Set([...fontLibrary.fonts.map((f) => f.family), ...COMMON_SYSTEM_FONTS])
  ])
  let presetFlash = $state(0)
  /** 预览里的高亮：改了哪一项就闪哪一处；悬停左侧某项时右侧对应处描边 */
  let flash = $state<Record<string, number>>({})
  let hoverKey = $state('')
  function bump(key: string): void {
    flash = { ...flash, [key]: (flash[key] ?? 0) + 1 }
  }
  const pvp = (key: string): { key: string; n: number; hover: boolean } => ({
    key,
    n: flash[key] ?? 0,
    hover: hoverKey === key
  })
  /** action：n 变了就闪一下，hover 时描边 */
  function pvMark(
    node: HTMLElement,
    p: { key: string; n: number; hover: boolean }
  ): { update(p: { key: string; n: number; hover: boolean }): void } {
    let last = p.n
    node.dataset.pv = p.key
    const apply = (q: { key: string; n: number; hover: boolean }): void => {
      node.classList.toggle('pv-hover', q.hover)
      if (q.n !== last) {
        last = q.n
        node.classList.remove('pv-hit')
        void node.offsetWidth
        node.classList.add('pv-hit')
        setTimeout(() => node.classList.remove('pv-hit'), 1200)
      }
    }
    apply(p)
    return { update: apply }
  }
  const varLabel = (name: string): string => {
    const v = SKIN_VARS.find((x) => x.name === name)
    return v ? t(`skin.vars.${v.key}`) : name
  }

  /** 读出当前主题下某变量的实际值（未覆盖时取计算样式，供取色器显示） */
  function currentValue(name: string): string {
    const v = skin[theme]?.[name]
    if (v) return v
    if (typeof getComputedStyle === 'undefined') return '#000000'
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#000000'
  }
  function toHex(c: string): string {
    if (/^#[0-9a-f]{6}$/i.test(c)) return c
    if (/^#[0-9a-f]{3}$/i.test(c))
      return (
        '#' +
        c
          .slice(1)
          .split('')
          .map((x) => x + x)
          .join('')
      )
    const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    if (m)
      return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')
    return '#000000'
  }
  function save(): void {
    void ui.savePrefs()
  }
  function setVar(name: string, value: string): void {
    skin[theme][name] = value
    skin.preset = 'custom'
    bump(name)
    save()
  }
  function clearVar(name: string): void {
    delete skin[theme][name]
    skin.preset = 'custom'
    bump(name)
    save()
  }
  function applyPreset(id: string, e?: MouseEvent): void {
    const p = SKIN_PRESETS.find((x) => x.id === id)
    if (!p) return
    inkTransition(e, () => {
      skin.preset = id
      skin.light = { ...p.light }
      skin.dark = { ...p.dark }
      skin.fonts = { ...EMPTY_FONTS, ...p.fonts }
      delete skin.corpusBold
      skin.fontSizes = {}
      presetFlash++
      save()
    })
  }
  const userPresets = $derived(ui.prefs.skinPresets)
  function applyUserPreset(id: string, e?: MouseEvent): void {
    const p = userPresets.find((x) => x.id === id)
    if (!p) return
    inkTransition(e, () => {
      skin.preset = id
      skin.light = { ...p.light }
      skin.dark = { ...p.dark }
      skin.fonts = { ...EMPTY_FONTS, ...p.fonts }
      skin.corpusBold = p.corpusBold ? corpusBoldSettings(p.corpusBold) : undefined
      skin.fontSizes = { ...p.fontSizes }
      skin.scriptFontSizes = { ...p.scriptFontSizes }
      presetFlash++
      save()
    })
  }
  async function saveAsPreset(): Promise<void> {
    const name = (await ui.prompt(t('skin.presetName'), ''))?.trim()
    if (!name) return
    const existing = userPresets.find((x) => x.name === name)
    const data = {
      name,
      light: { ...skin.light },
      dark: { ...skin.dark },
      fonts: { ...skin.fonts },
      corpusBold: skin.corpusBold ? corpusBoldSettings(skin.corpusBold) : undefined,
      fontSizes: { ...skin.fontSizes },
      scriptFontSizes: { ...skin.scriptFontSizes }
    }
    if (existing) Object.assign(existing, data)
    else ui.prefs.skinPresets.push({ id: newId(), ...data })
    skin.preset = (existing ?? ui.prefs.skinPresets[ui.prefs.skinPresets.length - 1]).id
    save()
    ui.toast(t('skin.presetSaved', { name }))
  }
  async function renamePreset(id: string): Promise<void> {
    const p = userPresets.find((x) => x.id === id)
    if (!p) return
    const name = (await ui.prompt(t('skin.presetName'), p.name))?.trim()
    if (!name) return
    p.name = name
    save()
  }
  function deletePreset(id: string): void {
    const idx = userPresets.findIndex((x) => x.id === id)
    if (idx < 0) return
    const snap = $state.snapshot(userPresets[idx])
    ui.prefs.skinPresets.splice(idx, 1)
    if (skin.preset === id) skin.preset = 'custom'
    save()
    ui.toast(t('skin.presetDeleted', { name: snap.name }), {
      action: {
        label: t('common.undo'),
        run: () => {
          ui.prefs.skinPresets.splice(Math.min(idx, ui.prefs.skinPresets.length), 0, snap)
          save()
        }
      }
    })
  }
  /** 预设卡片的三色：背景 / 强调 / 文字，取浅色配置，缺省回落默认 */
  function swatchOf(p: { light: Record<string, string> }): [string, string, string] {
    return [
      p.light['--bg'] || '#fafaf7',
      p.light['--accent'] || '#0e9f8a',
      p.light['--text'] || '#1f1f1f'
    ]
  }
  // ── 皮肤的导出与导入 ──
  /** 导出时带上背景图（整张图嵌在文件里，会大很多） */
  let exportBg = $state(false)
  /** 正在试看的导入皮肤：套用前先看样子，取消就还原 */
  let pending = $state<{ name: string } | null>(null)
  /** 试看前的那套（普通变量：销毁时也读得到） */
  let beforeImport: Skin | null = null
  // 没确认就离开皮肤页：当没导过，不然界面变了又没处确认
  $effect(() => () => {
    if (!beforeImport) return
    ui.prefs.skin = beforeImport
    beforeImport = null
    save()
    ui.toast(t('skin.importDropped'))
  })
  /** 当前这套皮肤叫什么：预设名，改过的就是「自定义」 */
  function skinName(): string {
    const p = SKIN_PRESETS.find((x) => x.id === skin.preset)
    if (p) return zh ? p.name.zh : p.name.en
    return userPresets.find((x) => x.id === skin.preset)?.name ?? t('skin.custom')
  }
  async function exportSkin(): Promise<void> {
    const name = skinName()
    const text = exportSkinFile($state.snapshot(skin) as Skin, {
      name,
      withBackground: exportBg && !!bg.image
    })
    const file = name.replace(/[\\/:*?"<>|]/g, '') + '.qonlang-skin.json'
    if (await platform.saveTextFile(file, text))
      ui.toast(t('skin.exported', { size: mb(text.length) }))
  }
  async function importSkin(): Promise<void> {
    const [f] = await platform.readTextFiles({ multiple: false, extensions: ['json'] })
    if (!f) return
    const r = parseSkinFile(f.content)
    if (!r.ok) {
      ui.error(t(r.reason === 'version' ? 'skin.importNewer' : 'skin.importBad'))
      return
    }
    // 先写进界面让人看见，不落盘；文件里没背景图就留着现在这张
    const before = $state.snapshot(skin) as Skin
    ui.prefs.skin = {
      ...r.skin,
      mirror: before.mirror,
      background: r.skin.background ?? before.background
    }
    beforeImport = before
    pending = { name: r.name || f.name }
    ui.applyTheme()
    presetFlash++
  }
  function applyImport(): void {
    pending = null
    beforeImport = null
    save()
    ui.toast(t('skin.imported'))
  }
  function cancelImport(): void {
    if (!beforeImport) return
    ui.prefs.skin = beforeImport
    beforeImport = null
    pending = null
    // 试看期间可能有别的改动把它写进了偏好：还原后也存一下
    save()
    presetFlash++
  }
  function reset(): void {
    // 背景图单独留着：挑图、调好不容易，要去掉在背景图那里点移除
    const background = $state.snapshot(skin.background)
    ui.prefs.skin = { ...structuredClone(DEFAULT_SKIN), background }
    ui.prefs.corpusTextScale = 100
    save()
    ui.toast(t('skin.resetDone'))
  }
  // ── 背景图 ──
  const bg = $derived<SkinBackground>({ ...DEFAULT_BACKGROUND, ...(skin.background ?? {}) })
  let bgInput = $state<HTMLInputElement | null>(null)
  let bgLoading = $state(false)
  function setBg(patch: Partial<SkinBackground>): void {
    skin.background = { ...bg, ...patch }
    bump('background')
    ui.savePrefsSoon()
  }
  /** 读进一张图：长边缩到 2400 像素以内再存（存在偏好文件里，原图太大每次保存都慢） */
  async function pickBackground(file: File | undefined): Promise<void> {
    if (!file) return
    bgLoading = true
    try {
      // 页面的内容安全策略只放行 data: 图片（blob: 读不出来），先读成 data URL 再缩
      const src = await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result))
        r.onerror = () => reject(r.error ?? new Error('read failed'))
        r.readAsDataURL(file)
      })
      const img = new Image()
      img.src = src
      await img.decode()
      const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight))
      const w = Math.max(1, Math.round(img.naturalWidth * k))
      const h = Math.max(1, Math.round(img.naturalHeight * k))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h)
      const image = canvas.toDataURL('image/webp', 0.86)
      skin.background = { ...bg, image, width: w, height: h }
      bump('background')
      save()
    } catch (err) {
      ui.error(t('skin.bg.loadFailed', { msg: (err as Error).message }))
    } finally {
      bgLoading = false
      if (bgInput) bgInput.value = ''
    }
  }
  function removeBackground(): void {
    delete skin.background
    save()
  }
  /** 当前项目里的每套文字，皮肤里可以单独给它换字体 */
  const projectScripts = $derived(
    (projectState.project?.languages ?? []).flatMap((l) =>
      l.scripts.map((sc) => ({ script: sc, lang: l.name }))
    )
  )
  function setScriptFont(id: string, v: string): void {
    const next = { ...(skin.scriptFonts ?? {}) }
    if (v.trim()) next[id] = v.trim()
    else delete next[id]
    skin.scriptFonts = next
    save()
  }
  function setFont(slot: FontSlot, v: string): void {
    skin.fonts[slot] = v
    bump('font:' + slot)
    save()
  }
  function setFontSize(key: string, raw: string, script = false): void {
    const next = { ...(script ? skin.scriptFontSizes : skin.fontSizes) }
    const size = raw.trim() ? validFontSize(Number(raw)) : undefined
    if (size === undefined) delete next[key]
    else next[key] = size
    if (script) skin.scriptFontSizes = next
    else skin.fontSizes = next
    skin.preset = 'custom'
    bump('font:' + (script ? 'script' : key))
    save()
  }
  async function download(entry: FontEntry): Promise<void> {
    const err = entry.builtin
      ? await fontLibrary.install(entry)
      : await fontLibrary.download(entry, skin.mirror)
    if (err === false) return
    if (err) ui.toast(t('skin.downloadFailed', { err }), { kind: 'error' })
    else ui.toast(t('skin.downloaded', { name: entry.family }))
  }
  async function importLocal(): Promise<void> {
    const n = await fontLibrary.importLocal()
    if (n) ui.toast(t('skin.importedLocal', { n }))
  }
  function pct(file: string): number {
    const p = fontLibrary.progress[file]
    if (!p || !p.total) return 0
    return Math.round((p.received / p.total) * 100)
  }
  function mb(n: number): string {
    return (n / 1048576).toFixed(1) + ' MB'
  }
  // 词条卡：字号倍数与各块的顺序（拖着排）
  const cardOrder = $derived(cardBlocks(ui.prefs.cardOrder))
  let dragBlock = $state('')
  let dragOver = $state('')
  function dropBlock(target: string): void {
    const from = dragBlock
    dragOver = ''
    dragBlock = ''
    if (!from || from === target) return
    const order = cardBlocks(ui.prefs.cardOrder).filter((b) => b !== from)
    const at = order.indexOf(target as CardBlock)
    order.splice(at < 0 ? order.length : at, 0, from as CardBlock)
    ui.prefs.cardOrder = order
    void ui.savePrefs()
    pulseBlock(from)
  }
  function resetCard(): void {
    ui.prefs.cardOrder = []
    ui.prefs.cardBlockSize = {}
    ui.prefs.cardHidden = []
    ui.prefs.showHistory = true
    void ui.savePrefs()
  }
  /** 某一块的字号（px）：跟默认字号一样就当没设过 */
  function setBlockSize(key: string, v: number): void {
    const next = { ...ui.prefs.cardBlockSize }
    const n = Math.round(v)
    if (!(n >= CARD_SIZE_MIN && n <= CARD_SIZE_MAX) || n === CARD_BASE_PX) delete next[key]
    else next[key] = n
    ui.prefs.cardBlockSize = next
    void ui.savePrefs()
  }
  function setBlockVisible(key: string, visible: boolean): void {
    ui.prefs.cardHidden = setCardBlockVisible(ui.prefs.cardHidden, key, visible)
    if (key === 'history') ui.prefs.showHistory = visible
    void ui.savePrefs()
    pulseBlock(key)
  }
  /** 这次按下去是不是按在字号滑块上：是的话这一行不跟着拖去排序 */
  let onSlider = false
  /** 预览里描边的那一块：悬停左边哪一行就是哪一块；拖完顺序那一块描一会儿 */
  let cardHover = $state('')
  let cardPulse = $state('')
  let pulseTimer: ReturnType<typeof setTimeout> | null = null
  function pulseBlock(key: string): void {
    cardPulse = key
    if (pulseTimer) clearTimeout(pulseTimer)
    pulseTimer = setTimeout(() => (cardPulse = ''), 1200)
  }
  let entryPreview = $state<HTMLElement | null>(null)
  /** 动手调词条卡时把右边的预览卡滚进视野 */
  function showEntryPreview(): void {
    entryPreview?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  /**
   * 词条卡预览用的词：当前语言里内容最全的一条（义项、标签、词源、词干与屈折形、关系、派生词、备注各算一分），
   * 这样调哪一块都看得见。词头至少两个字母；屈折形一长串的（超过 12 行）扣半分，免得预览卡太长。
   * 项目里还没有词条就用内置的示例。
   */
  const cardSample = $derived.by((): Lexeme | null => {
    const p = projectState.project
    if (!p) return null
    const usedAsSource = new Set<string>()
    for (const l of p.lexemes)
      for (const s of l.etymology.sources) if (s.kind === 'lexeme') usedAsSource.add(s.id)
    const lid = projectState.currentLanguageId
    const pool = p.lexemes.some((l) => l.languageId === lid && l.lemma)
      ? p.lexemes.filter((l) => l.languageId === lid)
      : p.lexemes
    let best: Lexeme | null = null
    let bestScore = -1
    for (const l of pool) {
      if (!/\p{L}.*\p{L}/u.test(l.lemma)) continue
      const formRows =
        Object.values(l.stems).filter((v) => v.trim()).length +
        Object.values(l.forms).filter((f) => f.surface.trim()).length
      const score =
        (l.senses.some((s) => Object.values(s.definition).some(Boolean)) ? 2 : 0) +
        (l.tags.length ? 1 : 0) +
        (l.etymology.sources.length || l.etymology.stages.length ? 1 : 0) +
        (formRows ? (formRows > 12 ? 0.5 : 1) : 0) +
        (l.relations.length ? 1 : 0) +
        (usedAsSource.has(l.id) ? 1 : 0) +
        (l.notes.trim() ? 1 : 0)
      if (score > bestScore) {
        best = l
        bestScore = score
      }
    }
    return best ?? sampleLexeme(p)
  })
  function sampleLexeme(p: Project): Lexeme {
    const l = createLexeme(projectState.currentLanguageId ?? p.languages[0]?.id ?? '', 'lorem')
    const g = p.settings.glossLanguages[0] ?? i18n.locale
    l.senses[0].definition = { [g]: zh ? '词条释义示例' : 'sample definition' }
    l.tags = [zh ? '标签' : 'tag']
    l.etymology.sources = [{ kind: 'external', language: '', form: '*lorem', meaning: '' }]
    l.forms = {
      [zh ? '复数' : 'plural']: { surface: 'loremi', derived: false, override: false, trace: [] }
    }
    l.notes = zh ? '备注示例' : 'sample note'
    return l
  }

  const previewLexeme = $derived(projectState.project?.lexemes.find((l) => l.lemma) ?? null)
  /** 预览用的例句：当前语言里第一句每个词都分析过的，没有就第一句有原文的；项目里没有例句时用内置示例 */
  const previewSentence = $derived.by(() => {
    const p = projectState.project
    if (!p) return null
    const withText = p.sentences.filter((s) => s.text.trim())
    const lid = projectState.currentLanguageId
    const pool = withText.some((s) => s.languageId === lid)
      ? withText.filter((s) => s.languageId === lid)
      : withText
    return (
      pool.find((s) => s.tokens.length > 0 && s.tokens.every((tk) => tk.analyses[tk.chosen])) ??
      pool[0] ??
      null
    )
  })
  /** 这一句的切分、gloss、译文与文字行（跟语料页同一套算法） */
  const previewLines = $derived(
    previewSentence && projectState.project
      ? interlinear(projectState.project, previewSentence)
      : null
  )
  /** 文字行是哪套文字：用它自己的字体（内嵌字体先注册），不然私用区字形会显示成方框 */
  const previewScript = $derived.by(() => {
    const id = previewLines?.scripts[0]?.scriptId
    if (!id) return null
    for (const lg of projectState.project?.languages ?? []) {
      const sc = lg.scripts.find((x) => x.id === id)
      if (sc) return sc
    }
    return null
  })
  $effect(() => {
    if (previewScript) ensureScriptFont(previewScript)
  })
  const previewWords = $derived(
    previewLines
      ? previewLines.words.map((w) => ({ morphs: w.morphs, gloss: w.gloss }))
      : [
          { morphs: 'ilen-ler', gloss: `${zh ? '孩子' : 'child'}-PL` },
          { morphs: 'kaso-da', gloss: `${zh ? '房子' : 'house'}-LOC` },
          { morphs: 'jat-du', gloss: `${zh ? '睡' : 'sleep'}-PST` }
        ]
  )
</script>

<div class="page">
  <div class="page-head row">
    <h1>{t('skin.title')}</h1>
    <GuideLink section="skin" />
    <span class="grow"></span>
    <button class="btn ghost sm" onclick={reset}><RotateCcw size={14} />{t('skin.reset')}</button>
  </div>
  <Hint id="skin" text={t('skin.hint')} />

  <div class="scroll">
    {#if pending}
      <div class="pending row wrap">
        <span class="grow">{t('skin.importPreviewing', { name: pending.name })}</span>
        <button class="btn sm" onclick={applyImport}
          ><Check size={13} />{t('skin.applyImport')}</button
        >
        <button class="btn ghost sm" onclick={cancelImport}>{t('common.cancel')}</button>
      </div>
    {/if}
    <section>
      <h3>{t('skin.presets')} <HelpDot tip={t('skin.presetHint')} /></h3>
      <div class="presets-wrap" use:flashOn={presetFlash}>
        {#each [1, 2] as row (row)}
          <div class="presets">
            {#each SKIN_PRESETS.filter((x) => x.row === row) as p (p.id)}
              <button
                class="preset"
                class:active={skin.preset === p.id}
                onclick={(e) => applyPreset(p.id, e)}
              >
                <span
                  class="swatch"
                  style:background-color={p.swatch[0]}
                  style:border-color={p.swatch[1]}
                  style:background-image={p.swatchPattern ?? null}
                  style:background-size={p.swatchPattern
                    ? '31px 29px, 23px 27px, 17px 19px, 41px 37px'
                    : null}
                >
                  <span class="dot" style:background={p.swatch[1]}></span>
                  <span class="line" style:background={p.swatch[2]}></span>
                  <span class="line short" style:background={p.swatch[2]}></span>
                </span>
                <span class="pname">{zh ? p.name.zh : p.name.en}</span>
              </button>
            {/each}
          </div>
        {/each}
        <div class="presets">
          {#each userPresets as p (p.id)}
            {@const sw = swatchOf(p)}
            <div class="preset user" class:active={skin.preset === p.id}>
              <button class="preset-main" onclick={(e) => applyUserPreset(p.id, e)}>
                <span class="swatch" style:background={sw[0]} style:border-color={sw[1]}>
                  <span class="dot" style:background={sw[1]}></span>
                  <span class="line" style:background={sw[2]}></span>
                  <span class="line short" style:background={sw[2]}></span>
                </span>
                <span class="pname">{p.name}</span>
              </button>
              <span class="preset-tools">
                <button
                  class="btn ghost icon sm"
                  title={t('skin.renamePreset')}
                  onclick={() => renamePreset(p.id)}><Pencil size={11} /></button
                >
                <button
                  class="btn ghost icon sm"
                  title={t('skin.deletePreset')}
                  onclick={() => deletePreset(p.id)}><Trash2 size={11} /></button
                >
              </span>
            </div>
          {/each}
          <button class="preset add" onclick={saveAsPreset}>
            <span class="swatch dashed"><Save size={20} /></span>
            <span class="pname">{t('skin.saveAsPreset')}</span>
          </button>
          {#if skin.preset === 'custom'}<span class="badge accent self">{t('skin.custom')}</span
            >{/if}
        </div>
      </div>
      <div class="row wrap skin-io" data-tour="skin-io">
        <button class="btn ghost sm" onclick={exportSkin}
          ><FileUp size={13} />{t('skin.exportSkin')}</button
        >
        <button class="btn ghost sm" onclick={importSkin}
          ><FileDown size={13} />{t('skin.importSkin')}</button
        >
        {#if bg.image}
          <label class="row small muted with-bg">
            <input type="checkbox" bind:checked={exportBg} />{t('skin.exportWithBg')}
          </label>
        {/if}
      </div>
    </section>

    <section>
      <h3>{t('skin.bg.title')} <HelpDot tip={t('skin.bg.hint')} /></h3>
      <div class="bg-box">
        <button
          class="bg-thumb"
          class:empty={!bg.image}
          title={t('skin.bg.pick')}
          disabled={bgLoading}
          onclick={() => bgInput?.click()}
          style:background-image={bg.image ? `url("${bg.image}")` : null}
        >
          {#if !bg.image}<ImagePlus size={22} /><span class="small">{t('skin.bg.pick')}</span>{/if}
        </button>
        <input
          bind:this={bgInput}
          type="file"
          accept="image/*"
          hidden
          onchange={(e) => pickBackground((e.currentTarget as HTMLInputElement).files?.[0])}
        />
        <div class="bg-controls" class:off={!bg.image}>
          <div class="row wrap">
            <span class="small muted bg-label">{t('skin.bg.fit')}</span>
            <div class="seg">
              {#each BACKGROUND_FITS as f (f)}
                <button
                  class:active={bg.fit === f}
                  disabled={!bg.image}
                  onclick={() => setBg({ fit: f })}>{t(`skin.bg.fits.${f}`)}</button
                >
              {/each}
            </div>
          </div>
          {#if bg.fit !== 'cover' && bg.fit !== 'stretch'}
            <div class="row wrap">
              <span class="small muted bg-label">{t('skin.bg.position')}</span>
              <select
                class="select sm"
                disabled={!bg.image}
                value={bg.position}
                onchange={(e) =>
                  setBg({
                    position: (e.currentTarget as HTMLSelectElement)
                      .value as SkinBackground['position']
                  })}
              >
                {#each ['center', 'top', 'bottom', 'left', 'right'] as pos (pos)}
                  <option value={pos}>{t(`skin.bg.positions.${pos}`)}</option>
                {/each}
              </select>
            </div>
          {/if}
          <label class="row bg-slider">
            <span class="small muted bg-label">{t('skin.bg.opacity')}</span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              disabled={!bg.image}
              value={Math.round(bg.opacity * 100)}
              use:rangeFill={bg.opacity}
              oninput={(e) =>
                setBg({ opacity: Number((e.currentTarget as HTMLInputElement).value) / 100 })}
            />
            <span class="small mono">{Math.round(bg.opacity * 100)}%</span>
          </label>
          {#if bg.fit === 'tile' || bg.fit === 'center'}
            <label class="row bg-slider">
              <span class="small muted bg-label">{t('skin.bg.scale')}</span>
              <input
                type="range"
                min="5"
                max="300"
                step="5"
                disabled={!bg.image}
                value={Math.round(bg.scale * 100)}
                use:rangeFill={bg.scale}
                oninput={(e) =>
                  setBg({ scale: Number((e.currentTarget as HTMLInputElement).value) / 100 })}
              />
              <span class="small mono">{Math.round(bg.scale * 100)}%</span>
            </label>
          {/if}
          <label class="row bg-slider">
            <span class="small muted bg-label">{t('skin.bg.blur')}</span>
            <input
              type="range"
              min="0"
              max="30"
              step="1"
              disabled={!bg.image}
              value={bg.blur}
              use:rangeFill={bg.blur}
              oninput={(e) => setBg({ blur: Number((e.currentTarget as HTMLInputElement).value) })}
            />
            <span class="small mono">{bg.blur}px</span>
          </label>
          <div class="row">
            <button class="btn sm" disabled={bgLoading} onclick={() => bgInput?.click()}
              >{#if bgLoading}<Loader size={14} />{:else}<ImagePlus size={14} />{/if}{bg.image
                ? t('skin.bg.change')
                : t('skin.bg.pick')}</button
            >
            {#if bg.image}
              <button class="btn ghost sm danger" onclick={removeBackground}
                ><Trash2 size={14} />{t('skin.bg.remove')}</button
              >
            {/if}
          </div>
        </div>
      </div>
    </section>

    <section>
      <h3>
        {t('skin.colors')}
        <span class="small muted"
          >{t('skin.colorsFor', {
            theme: t(theme === 'dark' ? 'settings.themeDark' : 'settings.themeLight')
          })}</span
        >
      </h3>
      <div class="colors">
        {#each SKIN_VARS as v (v.name)}
          {@const cur = currentValue(v.name)}
          <div
            class="color-row"
            class:set={!!skin[theme]?.[v.name]}
            role="group"
            onmouseenter={() => (hoverKey = v.name)}
            onmouseleave={() => (hoverKey = '')}
          >
            <input
              type="color"
              value={toHex(cur)}
              oninput={(e) => setVar(v.name, (e.currentTarget as HTMLInputElement).value)}
            />
            <span class="grow">{t(`skin.vars.${v.key}`)}</span>
            <code class="mono">{cur}</code>
            {#if skin[theme]?.[v.name]}<button
                class="btn ghost icon sm"
                title={t('skin.reset')}
                onclick={() => clearVar(v.name)}><RotateCcw size={12} /></button
              >{/if}
          </div>
        {/each}
      </div>
    </section>

    <section>
      <h3>{t('skin.fonts')}<HelpDot tip={t('skin.fontSizesHint')} /></h3>
      <div class="text-size row" data-corpus-text-size-controls>
        <label for="corpus-text-size">{t('corpus.textSize')}</label><HelpDot
          tip={t('skin.exampleSizeHint')}
        />
        <input
          id="corpus-text-size"
          data-corpus-text-size
          type="range"
          min={CORPUS_TEXT_SIZE_MIN}
          max={CORPUS_TEXT_SIZE_MAX}
          step={CORPUS_TEXT_SIZE_STEP}
          value={exampleSize}
          oninput={(event) => {
            ui.prefs.corpusTextScale = Number(event.currentTarget.value)
          }}
          onchange={save}
        />
        <output for="corpus-text-size">{exampleSize}%</output>
        <button
          class="btn ghost sm"
          data-corpus-text-size-reset
          disabled={exampleSize === 100}
          onclick={() => {
            ui.prefs.corpusTextScale = 100
            save()
          }}>{t('corpus.resetTextSize')}</button
        >
      </div>
      <div class="corpus-bold-controls" data-corpus-bold-controls>
        <label class="check"
          ><input
            type="checkbox"
            data-corpus-bold-toggle
            checked={sourceBold.enabled}
            onchange={(e) => setSourceBold({ enabled: e.currentTarget.checked })}
          />{t('skin.boldCorpusOriginal')}</label
        >
        {#if sourceBold.enabled}
          <label class="row"
            ><span>{t('skin.corpusBoldMode')}</span>
            <select
              class="select"
              data-corpus-bold-mode
              value={sourceBold.mode}
              onchange={(e) =>
                setSourceBold({ mode: e.currentTarget.value === 'custom' ? 'custom' : 'auto' })}
            >
              <option value="auto">{t('skin.corpusBoldAuto')}</option>
              <option value="custom">{t('skin.corpusBoldCustom')}</option>
            </select>
          </label>
          {#if sourceBold.mode === 'custom'}
            <label class="row"
              ><span>{t('skin.corpusBoldFont')}</span>
              <input
                class="input"
                data-corpus-bold-font
                list="font-options"
                value={sourceBold.font}
                placeholder={t('skin.fontPlaceholder')}
                onchange={(e) => setSourceBold({ font: e.currentTarget.value })}
              />
            </label>
          {/if}
        {/if}
      </div>
      {#snippet sizeControl(key: string, name: string, script = false)}
        {@const explicit = script ? skin.scriptFontSizes?.[key] : skin.fontSizes?.[key as FontSlot]}
        {@const inherited = script
          ? fontSize(skin, 'script')
          : fontSize({ fontSizes: { ...skin.fontSizes, [key]: undefined } }, key as FontSlot)}
        <div class="font-size-control">
          <input
            class="input"
            type="number"
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            step={FONT_SIZE_STEP}
            data-font-size={script ? `script:${key}` : key}
            value={explicit ?? ''}
            placeholder={String(inherited)}
            aria-label={t('skin.fontSizeFor', { name })}
            title={t('skin.fontSizeInherited', { size: inherited })}
            onchange={(event) => setFontSize(key, event.currentTarget.value, script)}
          />
          <span>%</span>
          <button
            class="btn ghost icon sm"
            data-font-size-reset={script ? `script:${key}` : key}
            disabled={explicit === undefined}
            aria-label={t('skin.fontSizeReset', { name })}
            title={t('skin.fontSizeReset', { name })}
            onclick={() => setFontSize(key, '', script)}><RotateCcw size={13} /></button
          >
        </div>
      {/snippet}
      <datalist id="font-options"
        >{#each fontOptions as f (f)}<option value={f}></option>{/each}</datalist
      >
      <div class="fonts">
        {#each SLOTS as slot (slot)}
          <div
            class="font-row"
            data-font-slot={slot}
            role="group"
            aria-label={t(`skin.fontSlots.${slot}`)}
            onmouseenter={() => (hoverKey = 'font:' + slot)}
            onmouseleave={() => (hoverKey = '')}
          >
            <span class="fl">{t(`skin.fontSlots.${slot}`)}</span>
            <input
              class="input"
              aria-label={t(`skin.fontSlots.${slot}`)}
              list="font-options"
              value={skin.fonts[slot]}
              placeholder={t('skin.fontPlaceholder')}
              onchange={(e) => setFont(slot, (e.currentTarget as HTMLInputElement).value)}
            />
            {@render sizeControl(slot, t(`skin.fontSlots.${slot}`))}
          </div>
        {/each}
      </div>
      {#if projectScripts.length}
        <p class="small muted">{t('skin.scriptFontsHint')}</p>
        <div class="fonts">
          {#each projectScripts as ps (ps.script.id)}
            <div class="font-row" data-script-font={ps.script.id}>
              <span class="fl"
                >{t('skin.scriptFontFor', { name: ps.script.name, lang: ps.lang })}</span
              >
              <input
                class="input"
                aria-label={t('skin.scriptFontFor', { name: ps.script.name, lang: ps.lang })}
                list="font-options"
                value={skin.scriptFonts?.[ps.script.id] ?? ''}
                placeholder={ps.script.font.fileName ||
                  ps.script.font.family ||
                  t('skin.fontPlaceholder')}
                onchange={(e) =>
                  setScriptFont(ps.script.id, (e.currentTarget as HTMLInputElement).value)}
              />
              {@render sizeControl(
                ps.script.id,
                t('skin.scriptFontFor', { name: ps.script.name, lang: ps.lang }),
                true
              )}
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <section data-tour="skin-card">
      <SectionHead id="skin.card" title={t('skin.card')} tip={t('skin.cardHint')} />
      {#if !sectionCollapsed('skin.card')}
        <!-- 每一块一个字号滑块（px），就放在这一行右边 -->
        {#snippet sizeCtl(key: string)}
          {@const n = blockSize(ui.prefs.cardBlockSize, key)}
          <input
            class="bsz"
            use:rangeFill={n}
            type="range"
            min={CARD_SIZE_MIN}
            max={CARD_SIZE_MAX}
            step="1"
            title={t('skin.cardBlockSize')}
            aria-label={t('skin.cardBlockSize')}
            value={n}
            oninput={(e) => setBlockSize(key, Number((e.currentTarget as HTMLInputElement).value))}
          />
          <span class="small px" class:changed={n !== CARD_BASE_PX}>{n}px</span>
        {/snippet}
        {#snippet visibleCtl(key: string)}
          <label class="block-visible">
            <input
              type="checkbox"
              data-card-visible={key}
              checked={cardBlockVisible(ui.prefs.cardHidden, key, ui.prefs.showHistory)}
              aria-label={t('skin.cardBlockVisible', { block: t(`skin.cardBlocks.${key}`) })}
              onchange={(e) => setBlockVisible(key, e.currentTarget.checked)}
            />
            <span>{t('skin.cardShow')}</span>
          </label>
        {/snippet}
        <span class="small muted">{t('skin.cardOrder')}</span>
        <div class="blocks" role="list" onpointerdown={showEntryPreview}>
          <div
            class="blk fixed"
            role="listitem"
            onmouseenter={() => (cardHover = 'header')}
            onmouseleave={() => (cardHover = '')}
          >
            <span class="grow block-name">{t('skin.cardBlocks.header')}</span>
            <div class="block-controls">
              {@render visibleCtl('header')}{@render sizeCtl('header')}
            </div>
          </div>
          {#each cardOrder as b (b)}
            <div
              class="blk"
              class:over={dragOver === b}
              draggable="true"
              role="listitem"
              onmouseenter={() => (cardHover = b)}
              onmouseleave={() => (cardHover = '')}
              onpointerdown={(e) =>
                (onSlider = !!(e.target as HTMLElement).closest('.block-controls'))}
              ondragstart={(e) => {
                // 按在字号滑块上拖动的是滑块，这一行不跟着去排序
                if (onSlider) {
                  e.preventDefault()
                  return
                }
                dragBlock = b
              }}
              ondragover={(e) => {
                e.preventDefault()
                dragOver = b
              }}
              ondragleave={() => {
                if (dragOver === b) dragOver = ''
              }}
              ondrop={(e) => {
                e.preventDefault()
                dropBlock(b)
              }}
              ondragend={() => {
                dragBlock = ''
                dragOver = ''
              }}
            >
              <GripVertical size={13} /><span class="grow block-name"
                >{t(`skin.cardBlocks.${b}`)}</span
              >
              <div class="block-controls">{@render visibleCtl(b)}{@render sizeCtl(b)}</div>
            </div>
          {/each}
        </div>
        <button class="btn ghost sm self-start" onclick={resetCard}
          ><RotateCcw size={13} />{t('skin.cardReset')}</button
        >
      {/if}
    </section>

    <section data-tour="skin-doc-toolbar">
      <SectionHead
        id="skin.documentToolbar"
        title={t('docs.tools.layout')}
        tip={t('docs.tools.layoutHint')}
      />
      {#if !sectionCollapsed('skin.documentToolbar')}
        <DocumentToolbarSettings />
      {/if}
    </section>

    <section data-tour="skin-library">
      <SectionHead id="skin.library" title={t('skin.library')} tip={t('skin.libraryHint')} />
      {#if !sectionCollapsed('skin.library')}
        <div class="row wrap">
          <button class="btn sm" onclick={importLocal}
            ><FolderPlus size={14} />{t('skin.importLocal')}</button
          >
          <span class="grow"></span>
          <label class="row small muted mirror" title={t('skin.mirrorHint')}>
            {t('skin.mirror')}
            <input
              class="input"
              bind:value={skin.mirror}
              onchange={save}
              placeholder="https://ghfast.top/"
            />
          </label>
        </div>
        <table class="tbl">
          <tbody>
            {#each catalogShown as f (f.file)}
              {@const inst = fontLibrary.fonts.find((x) => x.file === f.file)}
              {@const samp = fontSample(f)}
              <tr>
                <td class="fam">
                  <div style:font-family={inst ? `"${inst.family}"` : ''}>{f.family}</div>
                  {#if f.zhName}<div class="small muted">{f.zhName}</div>{/if}
                </td>
                <td title={zh ? f.desc.zh : f.desc.en}>
                  {#if samp}
                    <!-- 装了就用装好的那一份；没装用随软件带的预览子集（同一款字，只含这一行的字） -->
                    <div
                      class="samp"
                      style:font-family={`"${inst ? inst.family : previewFamily(f.file)}"`}
                    >
                      {samp}
                    </div>
                  {:else}
                    <div class="muted small">{zh ? f.desc.zh : f.desc.en}</div>
                  {/if}
                </td>
                <td class="act">
                  {#if inst}
                    <span class="badge accent"
                      ><Check size={12} />{t('skin.installed')} · {mb(inst.size)}</span
                    >
                    <button
                      class="btn ghost icon sm"
                      title={t('skin.removeFont')}
                      onclick={() => fontLibrary.remove(f.file)}><Trash2 size={13} /></button
                    >
                  {:else if fontLibrary.isDownloading(f)}
                    <div class="font-download-progress">
                      <span class="badge"
                        ><Loader size={12} />{t('skin.downloading', { pct: pct(f.file) })}</span
                      >
                      <button
                        class="btn ghost sm"
                        data-cancel-font={f.file}
                        onclick={() => platform.cancelFontDownload(f.file)}
                        >{t('common.cancel')}</button
                      >
                    </div>
                  {:else}
                    <button class="btn sm" onclick={() => download(f)}
                      ><Download size={13} />{f.builtin
                        ? t('skin.installBuiltin')
                        : t('skin.download')}</button
                    >
                  {/if}
                </td>
              </tr>
            {/each}
            {#each fontLibrary.fonts.filter((x) => !FONT_CATALOG.some((c) => c.file === x.file)) as x (x.file)}
              <tr>
                <td class="fam" style:font-family={`"${x.family}"`}>{x.family}</td>
                <td title={x.file}>
                  <div class="samp" style:font-family={`"${x.family}"`}>
                    {fontSample({ tags: [] })}
                  </div>
                </td>
                <td class="act">
                  <span class="badge accent"
                    ><Check size={12} />{t('skin.installed')} · {mb(x.size)}</span
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('skin.removeFont')}
                    onclick={() => fontLibrary.remove(x.file)}><Trash2 size={13} /></button
                  >
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </section>
  </div>
</div>

<Portal>
  <div class="pv-board" use:pvMark={pvp('--bg')} title={varLabel('--bg')}>
    <div class="pv card" use:pvMark={pvp('--bg-elev')} title={varLabel('--bg-elev')}>
      <div class="pv-ui" use:pvMark={pvp('font:ui')} title={t('skin.fontSlots.ui')}>
        {t('lexicon.title')} · {t('skin.fontSlots.ui')}
      </div>
      <div class="pv-lemma data" use:pvMark={pvp('font:data')} title={t('skin.fontSlots.data')}>
        {previewLexeme?.lemma ?? 'lorem'}
      </div>
      <div class="pv-pos" use:pvMark={pvp('--accent-text')} title={varLabel('--accent-text')}>
        n. · {varLabel('--accent-text')}
      </div>
      <div class="pv-def" use:pvMark={pvp('--text')} title={varLabel('--text')}>
        {previewLexeme?.senses[0]?.definition[i18n.locale] ??
          (zh ? '词条释义示例' : 'sample definition')}
      </div>
      <div class="pv-t2" use:pvMark={pvp('--text-2')} title={varLabel('--text-2')}>
        {varLabel('--text-2')} · {zh ? '次要说明文字' : 'secondary text'}
      </div>
      <div class="pv-t3 small" use:pvMark={pvp('--text-3')} title={varLabel('--text-3')}>
        {varLabel('--text-3')} · {zh ? '弱化提示' : 'muted hint'}
      </div>
    </div>
    <div class="pv card" style:--corpus-text-scale={exampleSize / 100}>
      <div
        class="pv-text"
        use:pvMark={pvp('font:corpusText')}
        title={t('skin.fontSlots.corpusText')}
      >
        {previewSentence?.text ?? 'ilenler kasoda jatdu'}
      </div>
      <!-- 切分与 gloss 逐词上下对齐，跟语料页一样 -->
      <div class="pv-il">
        {#each previewWords as w, i (i)}
          <span class="pv-w">
            <span class="pv-gl" use:pvMark={pvp('font:corpusText')}>{w.morphs}</span>
            <span class="pv-gloss" use:pvMark={pvp('font:gloss')} title={t('skin.fontSlots.gloss')}
              >{w.gloss}</span
            >
          </span>
        {/each}
      </div>
      <div class="pv-tr" use:pvMark={pvp('font:corpusTr')} title={t('skin.fontSlots.corpusTr')}>
        {previewLines
          ? previewLines.translation
          : zh
            ? '孩子们在房子里睡了。'
            : 'The children slept in the house.'}
      </div>
      <div
        class="pv-scr"
        use:pvMark={pvp('font:script')}
        title={t('skin.fontSlots.script')}
        style={previewScript ? fontFamilyCss(previewScript) : undefined}
      >
        <ScriptText
          script={previewScript}
          text={previewLines
            ? (previewLines.scripts[0]?.text ?? previewSentence?.text ?? '')
            : 'ᛁᛚᛖᚾᛚᛖᚱ ᚲᚨᛊᛟᛞᚨ ᛃᚨᛏᛞᚢ'}
        />
      </div>
    </div>
    <!-- 词条卡：用项目里内容最全的一个词，皮肤里调的字号、顺序马上反映在这里；悬停左边哪一行描出哪一块 -->
    {#if cardSample && projectState.project}
      <div class="pv card pv-entry" bind:this={entryPreview}>
        <div class="pv-ui">{t('skin.card')}</div>
        <LexemeCard
          lexeme={cardSample}
          project={projectState.project}
          highlight={cardHover || cardPulse}
        />
      </div>
    {/if}
    <div class="row wrap pv-row">
      <button class="btn primary sm" use:pvMark={pvp('--accent')} title={varLabel('--accent')}
        >{t('common.save')}</button
      >
      <button
        class="btn primary sm pv-hovered"
        use:pvMark={pvp('--accent-hover')}
        title={varLabel('--accent-hover')}>{varLabel('--accent-hover')}</button
      >
      <button class="btn sm" use:pvMark={pvp('--border')} title={varLabel('--border')}
        >{t('common.cancel')}</button
      >
      <button class="btn sm danger" use:pvMark={pvp('--danger')} title={varLabel('--danger')}
        >{t('common.delete')}</button
      >
      <span class="badge accent" use:pvMark={pvp('--accent-soft')} title={varLabel('--accent-soft')}
        >{varLabel('--accent-soft')}</span
      >
      <span class="chip pv-warn" use:pvMark={pvp('--warn')} title={varLabel('--warn')}
        >{varLabel('--warn')}</span
      >
    </div>
    <div class="pv-list">
      <div class="pv-li" use:pvMark={pvp('--border-strong')} title={varLabel('--border-strong')}>
        {varLabel('--border-strong')}
      </div>
      <div class="pv-li hov" use:pvMark={pvp('--bg-hover')} title={varLabel('--bg-hover')}>
        {varLabel('--bg-hover')}
      </div>
    </div>
    <pre class="pv-mono mono" use:pvMark={pvp('--bg-sunken')} title={varLabel('--bg-sunken')}><span
        use:pvMark={pvp('font:mono')}
        >V=a e i o u
a > e / _i</span
      ></pre>
    <div class="pv-swatches">
      {#each SKIN_VARS as v (v.name)}
        <div class="sw" use:pvMark={pvp(v.name)} title={v.name}>
          <span class="swc" style:background="var({v.name})"></span>
          <span class="swl small">{t(`skin.vars.${v.key}`)}</span>
        </div>
      {/each}
    </div>
  </div>
</Portal>

<style>
  .font-download-progress {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }
  .page {
    padding: 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100%;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding-inline-end: 4px;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h3 {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .presets-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-radius: var(--radius-sm);
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .presets:empty {
    display: none;
  }
  /* 背景图：左边缩略图（点了换图），右边铺法、不透明度这些 */
  .bg-box {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .bg-thumb {
    width: 176px;
    height: 112px;
    flex: none;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background-color: var(--bg-sunken);
    background-size: cover;
    background-position: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    color: var(--text-3);
    cursor: pointer;
  }
  .bg-thumb.empty {
    border-style: dashed;
    border-color: var(--border-strong);
  }
  .bg-thumb:hover {
    border-color: var(--accent);
    color: var(--accent-text);
  }
  .bg-controls {
    flex: 1;
    min-width: 280px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .bg-label {
    width: 72px;
    flex: none;
  }
  .bg-slider input {
    flex: 1;
    max-width: 260px;
  }
  .preset {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 8px 10px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
    cursor: pointer;
    color: var(--text);
  }
  .preset.user {
    position: relative;
    padding: 0;
  }
  .preset-main {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 8px 10px 6px;
    border: 0;
    background: none;
    cursor: pointer;
    color: inherit;
    font: inherit;
  }
  .preset-tools {
    position: absolute;
    top: 4px;
    right: 4px;
    display: none;
    gap: 0;
    background: var(--bg-elev);
    border-radius: var(--radius-sm);
  }
  .preset.user:hover .preset-tools {
    display: inline-flex;
  }
  .preset.add {
    border-style: dashed;
    color: var(--text-2);
  }
  .swatch.dashed {
    display: grid;
    place-items: center;
    border-style: dashed;
    border-color: var(--border-strong);
    background: var(--bg);
  }
  .preset.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .swatch {
    position: relative;
    width: 96px;
    height: 56px;
    border-radius: 6px;
    border: 1px solid;
    overflow: hidden;
  }
  .dot {
    position: absolute;
    left: 8px;
    top: 8px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
  }
  .line {
    position: absolute;
    left: 28px;
    top: 12px;
    width: 56px;
    height: 5px;
    border-radius: 3px;
    opacity: 0.85;
  }
  .line.short {
    top: 24px;
    width: 36px;
    opacity: 0.45;
  }
  .pname {
    font-size: 13px;
  }
  .self {
    align-self: center;
  }
  .colors {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 4px 16px;
  }
  .color-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 6px;
    border-radius: var(--radius-sm);
    font-size: 13px;
  }
  .color-row.set {
    background: var(--accent-soft);
  }
  .color-row input[type='color'] {
    width: 28px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    cursor: pointer;
  }
  .mono {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-3);
  }
  .fonts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
    gap: 6px 16px;
  }
  .font-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .fl {
    grid-column: 1 / -1;
    color: var(--text-2);
  }
  .font-size-control {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .font-size-control input {
    width: calc(70px * var(--font-scale-ui, 1));
    padding-inline: 6px;
  }
  .corpus-bold-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    margin: 0 0 12px;
  }
  .corpus-bold-controls .input,
  .corpus-bold-controls .select {
    width: auto;
    max-width: 100%;
  }
  .text-size {
    flex-wrap: wrap;
    margin-block: 10px 16px;
    font-size: 12px;
  }
  .text-size input {
    width: 140px;
    max-width: 32vw;
    accent-color: var(--accent);
  }
  .text-size output {
    min-width: 38px;
    font-variant-numeric: tabular-nums;
  }
  .mirror {
    gap: 8px;
  }
  .mirror .input {
    width: 220px;
  }
  .tbl {
    border-collapse: collapse;
    font-size: 13px;
    width: 100%;
  }
  .tbl td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  .fam {
    font-size: 16px;
    white-space: nowrap;
  }
  .fam .small {
    font-size: 12px;
  }
  .samp {
    font-size: 15px;
  }
  .skin-io {
    margin-top: 10px;
  }
  .skin-io .with-bg {
    gap: 5px;
  }
  .pending {
    padding: 7px 12px;
    margin-bottom: 10px;
    border: 1px solid var(--accent);
    background: var(--accent-soft);
    border-radius: 8px;
  }
  .act {
    text-align: end;
    white-space: nowrap;
  }
  .act .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .chip {
    padding: 2px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    font-size: 13px;
  }
  /* 预览 */
  .pv {
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 10px;
  }
  .pv-lemma {
    font-size: 24px;
  }
  .pv-pos {
    color: var(--accent-text);
    font-style: italic;
    font-size: 13px;
  }
  .pv-def {
    font-size: 14px;
  }
  .pv-text {
    font-family: var(--corpus-source-font, var(--font-corpus-text));
    font-weight: var(--corpus-source-weight, 600);
    font-synthesis-weight: var(--corpus-source-synthesis, auto);
    font-size: calc(17px * var(--corpus-text-scale, 1));
  }
  .pv-il {
    display: flex;
    flex-wrap: wrap;
    column-gap: 12px;
    row-gap: 2px;
  }
  .pv-w {
    display: inline-flex;
    flex-direction: column;
  }
  .pv-gl {
    font-family: var(--font-corpus-text);
    font-size: calc(14px * var(--corpus-text-scale, 1));
  }
  .pv-gloss {
    font-family: var(--font-gloss);
    font-size: calc(12px * var(--corpus-text-scale, 1));
    color: var(--text-2);
  }
  .pv-tr {
    font-family: var(--font-corpus-tr);
    font-size: calc(14px * var(--corpus-text-scale, 1));
    font-style: italic;
    color: var(--text-2);
  }
  .pv-scr {
    font-family: var(--font-script);
    font-size: calc(20px * var(--corpus-text-scale, 1));
  }
  .pv-board {
    padding: 10px;
    border-radius: var(--radius);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .pv-ui {
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--text-2);
  }
  .pv-entry {
    gap: 8px;
  }
  .pv-t2 {
    color: var(--text-2);
    font-size: 13px;
  }
  .pv-t3 {
    color: var(--text-3);
  }
  .pv-row {
    margin: 8px 0;
    gap: 6px;
    /* 预览里的按钮、标签排不下时换行，不要被面板边缘裁掉 */
    flex-wrap: wrap;
  }
  .pv-row > * {
    white-space: nowrap;
    flex: none;
  }
  .pv-hovered {
    background: var(--accent-hover);
  }
  .pv-warn {
    border-color: var(--warn);
    color: var(--warn);
  }
  .pv-list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    overflow: hidden;
    font-size: 13px;
  }
  .pv-li {
    padding: 4px 8px;
  }
  .pv-li.hov {
    background: var(--bg-hover);
  }
  .pv-swatches {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 4px;
    margin-top: 10px;
  }
  .sw {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 4px;
    border-radius: var(--radius-sm);
  }
  .swc {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    flex: none;
  }
  .swl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.pv-hover) {
    outline: 2px dashed var(--accent);
    outline-offset: 2px;
  }
  :global(.pv-hit) {
    animation: pv-hit 1.2s ease-out;
  }
  @keyframes pv-hit {
    0% {
      box-shadow: 0 0 0 4px var(--accent);
    }
    100% {
      box-shadow: 0 0 0 4px transparent;
    }
  }
  .pv-mono {
    margin: 10px 0 0;
    padding: 8px 10px;
    background: var(--bg-sunken);
    border-radius: var(--radius-sm);
    color: var(--text);
  }
  .blocks {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0 8px;
  }
  /* 拖着排顺序：悬停时描一圈虚线 */
  .blk {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bg-sunken);
    cursor: grab;
    font-size: 13px;
  }
  .block-name {
    min-width: 90px;
    flex-basis: 110px;
  }
  .block-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    cursor: default;
  }
  .block-visible {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    cursor: pointer;
  }
  .block-visible input {
    margin: 0;
  }
  /* 「词头与发音」只调字号，不参与排序 */
  .blk.fixed {
    cursor: default;
  }
  .blk .bsz {
    width: 132px;
  }
  .blk .px {
    width: 34px;
    text-align: end;
    font-variant-numeric: tabular-nums;
    color: var(--text-3);
  }
  .blk .px.changed {
    color: var(--accent-text);
  }
  /* 悬停只描一圈虚线提示能拖；主题色的底留给拖到这里时 */
  .blk:not(.fixed):hover {
    border-style: dashed;
    border-color: var(--border-strong);
  }
  .blk.over {
    border-style: dashed;
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .self-start {
    align-self: flex-start;
  }
</style>
