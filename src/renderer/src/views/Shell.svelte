<script lang="ts">
  import { projectReadingHeight } from '$lib/script/spacing'
  import { moduleWindows } from '$lib/state/moduleWindows.svelte'
  import { moduleDrag } from '$lib/ui/moduleDrag'
  import ContextMenu from '$lib/ui/ContextMenu.svelte'
  import type { ContextAction } from '$lib/ui/contextActions'
  import { platform } from '$lib/platform'
  import { hintTitles } from '$lib/ui/hintTitles'
  import markSvg from '../assets/brand/mark.svg?raw'
  import type { Component } from 'svelte'
  import { ui, SECTIONS, type Section } from '$lib/state/ui.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import {
    Globe,
    AudioLines,
    PenTool,
    GitBranch,
    Puzzle,
    BookOpen,
    BookOpenText,
    Table2,
    MessageSquareQuote,
    FileText,
    Settings,
    Save,
    PanelRight,
    X,
    Keyboard,
    Shirt,
    Quote,
    ArrowLeft,
    Eye,
    Undo2,
    Redo2,
    RotateCw,
    Copy,
    Sparkles,
    Languages as LanguagesIcon,
    GraduationCap,
    LogIn
  } from '@lucide/svelte'
  import { refreshPage } from '$lib/ui/refresh'
  import { chars } from '$lib/state/chars.svelte'
  import CharPanel from '$lib/ui/CharPanel.svelte'
  import WordPopover from '$lib/ui/WordPopover.svelte'
  import ScriptView from './ScriptView.svelte'
  import Skin from './Skin.svelte'
  import Phrasebook from './Phrasebook.svelte'
  import Docs from './Docs.svelte'
  import CommandPalette from '$lib/ui/CommandPalette.svelte'
  import NewLexemeDialog from '$lib/ui/NewLexemeDialog.svelte'
  import { errorMessage } from '$lib/ui/errorText'
  import GuideTour from '$lib/ui/GuideTour.svelte'
  import SearchBar from '$lib/ui/SearchBar.svelte'
  import { searchMark } from '$lib/ui/searchMark'
  import PluginViews from '$lib/plugins/PluginViews.svelte'
  import UiTranslate from './UiTranslate.svelte'
  import StudyExport from './StudyExport.svelte'
  import { BUILTIN_PLUGINS } from '$lib/plugins/builtin'
  const pluginPages = $derived(
    pluginRegistry.views.filter((v) => v.item.where === 'page').map((v) => v.item)
  )
  import { pluginRegistry } from '$lib/plugins/registry.svelte'
  import RuleSyntax from '$lib/ui/RuleSyntax.svelte'
  import { SEARCH_FIELDS } from '$lib/core/searchFields'
  import SentenceMergeDialog from '$lib/ui/SentenceMergeDialog.svelte'
  import SelectionMenu from '$lib/ui/SelectionMenu.svelte'
  import { shortcutTitle } from '$lib/state/shortcuts.svelte'
  import { ensureScriptFont } from '$lib/script/fonts'
  import Languages from './Languages.svelte'
  import SoundChanges from './SoundChanges.svelte'
  import Morphemes from './Morphemes.svelte'
  import Lexicon from './Lexicon.svelte'
  import Phonology from './Phonology.svelte'
  import Paradigms from './Paradigms.svelte'
  import Corpus from './Corpus.svelte'
  import SettingsView from './Settings.svelte'
  import Placeholder from './Placeholder.svelte'

  const icons: Record<Section, Component<{ size?: number }>> = {
    uiTranslate: LanguagesIcon,
    studyExport: GraduationCap,
    languages: Globe,
    phonology: AudioLines,
    script: PenTool,
    soundChanges: GitBranch,
    morphemes: Puzzle,
    lexicon: BookOpen,
    paradigms: Table2,
    corpus: MessageSquareQuote,
    phrasebook: Quote,
    docs: FileText,
    skin: Shirt,
    settings: Settings
  }

  let inspectorTitle = $state('')
  let locateHeadword = $state<(() => void) | null>(null)
  /** 检视器标题的额外样式（文字页显示字形时要换成那套文字的字体） */
  let inspectorTitleStyle = $state('')
  $effect(() => {
    if (ui.section !== 'script') inspectorTitleStyle = ''
  })
  // 注册各语言内嵌的文字字体
  $effect(() => {
    for (const l of projectState.project?.languages ?? [])
      for (const sc of l.scripts) ensureScriptFont(sc)
  })

  /**
   * 页面出错：底部挂一条红色的条（哪一页、报错信息，手动关），项目退回到上一次操作之前，再把这一页重新画出来。
   * 退回之后 3 秒内又出错，说明跟刚才的改动无关，不再退、也不再重画，留在出错卡片上（能重试、换页面、保存）
   */
  let lastPageError = 0
  function onPageError(error: unknown, reset: () => void): void {
    console.error(error)
    const again = Date.now() - lastPageError < 3000
    lastPageError = Date.now()
    const page = t(`nav.${ui.section}`)
    const msg = errorMessage(error)
    if (again) {
      ui.crash(t('errors.crashTitle', { page }), msg)
      return
    }
    const undone = projectState.recoverFromCrash()
    ui.crash(
      t('errors.crashTitle', { page }),
      msg + '\n' + t(undone ? 'errors.crashUndone' : 'errors.crashReloaded')
    )
    setTimeout(reset, 0)
  }

  let moduleMenu = $state<{ items: ContextAction[]; x: number; y: number } | null>(null)
  function moduleContext(event: MouseEvent, section: Section): void {
    event.preventDefault()
    event.stopPropagation()
    moduleMenu = {
      x: event.clientX,
      y: event.clientY,
      items: [
        { id: 'module-navigate', label: t('moduleWindows.navigate'), run: () => ui.go(section) },
        {
          id: 'module-window',
          label: t('moduleWindows.open'),
          enabled: platform.kind === 'electron',
          run: () => moduleWindows.open(section)
        }
      ]
    }
  }
  // 拖动分隔条调整检视器宽度
  const MIN_W = 280
  const MAX_W = 900
  /** 跟着窗口走时：主区留够 960px（语言、设置这类页面内容的宽度），其余给检视器 */
  const MAIN_W = 960
  const NAV_W = 72
  let windowW = $state(typeof window === 'undefined' ? 1600 : window.innerWidth)
  const inspectorW = $derived(
    ui.prefs.inspectorAuto
      ? Math.round(Math.min(MAX_W, Math.max(360, windowW - NAV_W - MAIN_W)))
      : ui.prefs.inspectorWidth
  )
  let dragging = $state(false)
  function startDrag(e: PointerEvent): void {
    e.preventDefault()
    dragging = true
    const startX = e.clientX
    const startW = inspectorW
    const move = (ev: PointerEvent): void => {
      ui.prefs.inspectorAuto = false
      ui.prefs.inspectorWidth = Math.min(MAX_W, Math.max(MIN_W, startW + (startX - ev.clientX)))
    }
    const up = (): void => {
      dragging = false
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      void ui.savePrefs()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function closeProject(): void {
    if (moduleWindows.isClient || moduleWindows.peerCount) {
      void moduleWindows.closeProject()
      return
    }
    if (projectState.dirty) {
      ui.toast(t('dialog.unsavedBody'), {
        timeout: 0,
        action: {
          label: t('dialog.saveAndClose'),
          run: async () => {
            if (await projectState.save()) projectState.close()
          }
        },
        secondary: { label: t('dialog.discardAndClose'), run: () => projectState.close() }
      })
      return
    }
    projectState.close()
  }
  /** 顶栏搜索框：只在有列表可搜的页面出现，占位文字跟页面走 */
  const SEARCHABLE: Partial<Record<Section, string>> = {
    languages: 'languages.search',
    phonology: 'phonology.search',
    script: 'script.search',
    soundChanges: 'soundChanges.search',
    morphemes: 'morphemes.search',
    lexicon: 'lexicon.search',
    paradigms: 'paradigms.search',
    corpus: 'corpus.search',
    phrasebook: 'phrasebook.search',
    docs: 'docs.search',
    skin: 'skin.search',
    settings: 'settings.search'
  }
  const searchPlaceholder = $derived(SEARCHABLE[ui.section] ? t(SEARCHABLE[ui.section]!) : '')
  /** 搜索框旁的「?」：通用写法 + 本页认得的字段名 */
  const searchHelp = $derived.by(() => {
    const zh = i18n.locale.startsWith('zh')
    const fields = (SEARCH_FIELDS[ui.section] ?? [])
      .map((f) => {
        const name = zh ? f.aliases.find((a) => /[\u4e00-\u9fff]/.test(a)) : ''
        return name ? `${f.key}（${name}）` : f.key
      })
      .join(zh ? '、' : ', ')
    const dims =
      (ui.section === 'lexicon' || ui.section === 'morphemes') &&
      projectState.project?.categories.length
        ? `\n${t('search.dimFields')}`
        : ''
    const hint = fields
      ? `${t('search.help')}\n${t('search.fields', { fields })}${dims}`
      : t('search.help')
    return `${hint}\n${t('search.uiFields')}`
  })
  /** 顶栏「规则语法」：在各模块打开时直接滚到跟这一页相关的那一节 */
  const SYNTAX_ANCHORS: Partial<Record<Section, string>> = {
    morphemes: 'allomorph',
    paradigms: 'adjust',
    phonology: 'places',
    script: 'places',
    soundChanges: 'rule'
  }
  function toggleSyntax(): void {
    if (ui.syntaxOpen) ui.syntaxOpen = false
    else ui.openSyntax(SYNTAX_ANCHORS[ui.section] ?? '')
  }
  const readingHeight = $derived(
    projectReadingHeight(projectState.project?.settings.readingLineHeight)
  )
</script>

<SelectionMenu />
{#if moduleMenu}
  <ContextMenu
    x={moduleMenu.x}
    y={moduleMenu.y}
    onclose={() => (moduleMenu = null)}
    items={moduleMenu.items}
  />
{/if}

<svelte:window bind:innerWidth={windowW} />

<div
  class="shell"
  data-reading-height={readingHeight}
  style:--project-reading-height={readingHeight?.toString()}
  class:no-inspector={!ui.inspectorOpen}
  class:module-window={moduleWindows.isClient}
  class:readonly={projectState.readOnly}
  class:dragging
  style:--inspector-w={`${inspectorW}px`}
  use:searchMark={{ query: ui.visibleSearch, section: ui.section }}
>
  {#if !moduleWindows.isClient}<nav class="nav">
      <button
        class="nav-logo"
        title={t(moduleWindows.isClient ? 'native.closeWindow' : 'nav.home')}
        onclick={closeProject}>{@html markSvg}</button
      >
      {#each SECTIONS.filter((s) => s !== 'settings' && s !== 'skin') as s (s)}
        {@const Icon = icons[s]}
        <button
          class="nav-btn"
          class:active={ui.section === s}
          title={t(`nav.${s}`)}
          data-module-nav={s}
          use:moduleDrag={s}
          oncontextmenu={(event) => moduleContext(event, s)}
          onclick={() => ui.go(s)}
        >
          <Icon size={20} />
          <span class="nav-label">{t(`nav.${s}`)}</span>
        </button>
      {/each}
      {#each BUILTIN_PLUGINS.filter((b) => ui.builtinOn(b.id)) as b (b.id)}
        {#if b.section}
          {@const section = b.section}
          <button
            class="nav-btn"
            class:active={ui.section === section}
            title={t(b.nameKey)}
            data-module-nav={section}
            use:moduleDrag={section}
            oncontextmenu={(event) => moduleContext(event, section)}
            onclick={() => ui.go(section)}
          >
            <LanguagesIcon size={20} />
            <span class="nav-label">{t(b.nameKey)}</span>
          </button>
        {/if}
      {/each}
      {#each pluginPages as pv (pv.id)}
        <button
          class="nav-btn"
          class:active={ui.pluginPage === pv.id}
          title={pv.title}
          onclick={() => ui.goPlugin(pv.id)}
        >
          <span class="pico">{pv.icon || pv.title.slice(0, 1)}</span>
          <span class="nav-label">{pv.title}</span>
        </button>
      {/each}
      <div class="grow"></div>
      <button
        class="nav-btn"
        class:active={ui.section === 'skin'}
        title={ui.section === 'skin' && ui.previousSection
          ? t('nav.backTo', { name: t(`nav.${ui.previousSection}`) })
          : t('nav.skin')}
        data-module-nav="skin"
        use:moduleDrag={'skin'}
        oncontextmenu={(event) => moduleContext(event, 'skin')}
        onclick={() => ui.go('skin')}
      >
        <Shirt size={20} />
        <span class="nav-label">{t('nav.skin')}</span>
      </button>
      <button
        class="nav-btn"
        class:active={chars.open}
        title={t('chars.tooltip')}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => chars.toggle()}
      >
        <Keyboard size={20} />
        <span class="nav-label">{t('chars.title')}</span>
      </button>
      <button
        class="nav-btn"
        class:active={ui.section === 'settings'}
        title={ui.section === 'settings' && ui.previousSection
          ? t('nav.backTo', { name: t(`nav.${ui.previousSection}`) })
          : t('nav.settings')}
        data-module-nav="settings"
        use:moduleDrag={'settings'}
        oncontextmenu={(event) => moduleContext(event, 'settings')}
        onclick={() => ui.go('settings')}
      >
        <Settings size={20} />
        <span class="nav-label">{t('nav.settings')}</span>
      </button>
    </nav>{/if}

  <header class="topbar" class:compact={moduleWindows.isClient}>
    {#if moduleWindows.isClient}
      {@const CurrentIcon = icons[ui.section]}
      <button
        class="module-title"
        data-module-title
        title={t('moduleWindows.dragTitle')}
        use:moduleDrag={ui.section}
        ><CurrentIcon size={17} /><span>{t(`nav.${ui.section}`)}</span></button
      >
      {#if searchPlaceholder}<div class="module-search">
          <SearchBar
            bind:value={ui.searchText}
            placeholder={searchPlaceholder}
            compact
            help={searchHelp}
          />
        </div>{:else}<span class="grow"></span>{/if}
      {#if (projectState.project?.languages.length ?? 0) > 1}
        <select
          class="select module-language"
          bind:value={projectState.currentLanguageId}
          title={t('topbar.currentLanguage')}
          aria-label={t('topbar.currentLanguage')}
          data-module-language
        >
          <option value={null}>{t('topbar.allLanguages')}</option
          >{#each projectState.project?.languages ?? [] as language (language.id)}<option
              value={language.id}>{language.abbr || language.name}</option
            >{/each}
        </select>
      {/if}
      <button
        class="btn ghost icon"
        data-module-dock
        title={t('moduleWindows.dock')}
        aria-label={t('moduleWindows.dock')}
        disabled={!moduleWindows.connected || moduleWindows.conflict}
        onclick={() => moduleWindows.dock()}><LogIn size={16} /></button
      >
      <button
        class="btn ghost icon"
        title={t('nav.inspector')}
        aria-label={t('nav.inspector')}
        class:active={ui.inspectorOpen}
        onclick={() => (ui.inspectorOpen = !ui.inspectorOpen)}><PanelRight size={16} /></button
      >
      <button
        class="btn ghost icon"
        data-module-close
        title={t('native.closeWindow')}
        aria-label={t('native.closeWindow')}
        onclick={() => moduleWindows.closeProject()}><X size={16} /></button
      >
    {:else}
      <div class="row grow">
        <button
          class="btn ghost icon"
          title={shortcutTitle('back', t('common.backPage'))}
          disabled={!ui.canBack}
          onclick={() => ui.back()}><ArrowLeft size={16} /></button
        >
        <button
          class="btn ghost icon"
          title={shortcutTitle('undo', t('common.undo'))}
          data-project-undo
          disabled={!projectState.canUndo}
          onclick={() => projectState.undo()}><Undo2 size={16} /></button
        >
        <button
          class="btn ghost icon"
          title={shortcutTitle('redo', t('common.redo'))}
          data-project-redo
          disabled={!projectState.canRedo}
          onclick={() => projectState.redo()}><Redo2 size={16} /></button
        >
        <button
          class="btn ghost icon"
          title={shortcutTitle('refresh', t('common.refreshPage'))}
          onclick={refreshPage}><RotateCw size={16} /></button
        >
        <strong class="pname">{projectState.project?.meta.name || t('app.untitled')}</strong>
        {#if projectState.readOnly}
          <span class="badge ro" title={t('readonly.hint')}
            ><Eye size={12} />{t('readonly.badge')}</span
          >
        {/if}
        {#if projectState.example}
          <span class="badge ro" title={t('example.hint')}
            ><Sparkles size={12} />{t('example.badge')}</span
          >
        {/if}
        {#if projectState.dirty}
          <span class="badge">{t('common.unsaved')}</span>
        {:else if projectState.lastSavedAt}
          <span class="badge">{t('common.saved')}</span>
        {/if}
        {#if searchPlaceholder}
          <SearchBar
            bind:value={ui.searchText}
            placeholder={searchPlaceholder}
            compact
            help={searchHelp}
          />
        {/if}
      </div>
      <div class="topbar-actions">
        <label class="row small muted">
          {t('topbar.currentLanguage')}
          <select
            class="select lang-select"
            data-tour="topbar-language"
            bind:value={projectState.currentLanguageId}
          >
            <option value={null}>{t('topbar.allLanguages')}</option>
            {#each projectState.project?.languages ?? [] as l (l.id)}
              <option value={l.id}>{l.name}</option>
            {/each}
          </select>
        </label>
        {#if projectState.example}
          <button
            class="btn sm"
            title={t('example.copyHint')}
            disabled={projectState.saving}
            onclick={() => projectState.save(true)}
          >
            <Copy size={14} />{t('example.copy')}
          </button>
        {:else if !projectState.readOnly}
          <button
            class="btn icon"
            title={shortcutTitle('save', t('topbar.saveShortcut'))}
            data-save-project
            aria-busy={projectState.saving}
            onclick={() => projectState.save()}
          >
            <Save size={16} />
          </button>
        {/if}
        <button
          class="btn ghost icon"
          title={t('nav.inspector')}
          class:active={ui.inspectorOpen}
          onclick={() => (ui.inspectorOpen = !ui.inspectorOpen)}
        >
          <PanelRight size={16} />
        </button>
        <button
          class="btn ghost icon"
          title={t('syntax.hint')}
          data-rule-syntax
          class:syntax-reminder={!ui.syntaxSeenThisSession}
          class:active={ui.syntaxOpen}
          onclick={toggleSyntax}
        >
          <BookOpenText size={16} />
        </button>
        <button
          class="btn ghost icon"
          data-close-project
          title={moduleWindows.isClient
            ? t('native.closeWindow')
            : shortcutTitle('closeProject', t('dialog.closeProject'))}
          onclick={closeProject}><X size={16} /></button
        >
      </div>
    {/if}
  </header>
  <main
    class="main"
    data-working-scroll="shell-main"
    id="module-workspace-panel"
    aria-label={t(`nav.${ui.section}`)}
  >
    <svelte:boundary onerror={onPageError}>
      {#snippet failed(error, reset)}
        <div class="crash card">
          <strong>{t('errors.pageCrashed')}</strong>
          <pre class="mono">{String((error as Error)?.message ?? error)}</pre>
          <div class="row wrap">
            <button class="btn primary sm" onclick={reset}>{t('errors.retry')}</button>
            <button
              class="btn sm"
              onclick={() => {
                ui.section = 'languages'
                reset()
              }}>{t('errors.goLanguages')}</button
            >
            <button class="btn sm" onclick={() => projectState.save()}>{t('common.save')}</button>
          </div>
        </div>
      {/snippet}
      <!-- 刷新当前页：pageNonce 一变整页重新挂 -->
      {#key ui.pageNonce}
        {#if ui.pluginPage}
          <div class="page plugin-page"><PluginViews where="page" pageId={ui.pluginPage} /></div>
        {:else if ui.section === 'languages'}
          <Languages bind:inspectorTitle />
        {:else if ui.section === 'soundChanges'}
          <SoundChanges bind:inspectorTitle />
        {:else if ui.section === 'script'}
          <ScriptView bind:inspectorTitle bind:inspectorTitleStyle />
        {:else if ui.section === 'uiTranslate'}
          <UiTranslate bind:inspectorTitle />
        {:else if ui.section === 'studyExport'}
          <StudyExport bind:inspectorTitle />
        {:else if ui.section === 'phonology'}
          <Phonology bind:inspectorTitle />
        {:else if ui.section === 'paradigms'}
          <Paradigms bind:inspectorTitle />
        {:else if ui.section === 'corpus'}
          <Corpus bind:inspectorTitle />
        {:else if ui.section === 'phrasebook'}
          <Phrasebook bind:inspectorTitle />
        {:else if ui.section === 'docs'}
          <Docs bind:inspectorTitle />
        {:else if ui.section === 'morphemes'}
          <Morphemes bind:inspectorTitle />
        {:else if ui.section === 'lexicon'}
          <Lexicon bind:inspectorTitle bind:locateHeadword />
        {:else if ui.section === 'skin'}
          <Skin bind:inspectorTitle />
        {:else if ui.section === 'settings'}
          <SettingsView bind:inspectorTitle />
        {:else}
          <Placeholder section={ui.section} bind:inspectorTitle />
        {/if}
      {/key}
    </svelte:boundary>
    {#if moduleWindows.dockPreview}<div
        class="dock-target"
        data-module-dock-target
        aria-hidden="true"
      >
        <span>{t('moduleWindows.dropToDock')}</span>
      </div>{/if}
  </main>

  <aside class="inspector" hidden={!ui.inspectorOpen}>
    <div
      class="resizer"
      role="separator"
      aria-orientation="vertical"
      title={t('topbar.resizerHint')}
      onpointerdown={startDrag}
      ondblclick={() => {
        ui.prefs.inspectorAuto = true
        void ui.savePrefs()
      }}
    ></div>
    <div class="inspector-head row">
      {#if ui.syntaxOpen}
        <h3 class="grow">
          {t(ui.syntaxAnchor === 'script-starter' ? 'common.guide' : 'syntax.title')}
        </h3>
        <button
          class="btn ghost icon sm"
          title={t('common.close')}
          onclick={() => (ui.syntaxOpen = false)}><X size={14} /></button
        >
      {:else if ui.section === 'lexicon' && !ui.pluginPage && locateHeadword}
        <h3>
          <button
            type="button"
            class="headword-link"
            data-locate-headword
            title={t('lexicon.locateHeadword', { word: inspectorTitle })}
            aria-label={t('lexicon.locateHeadword', { word: inspectorTitle })}
            onclick={locateHeadword}>{inspectorTitle}</button
          >
        </h3>
      {:else}
        <h3 style={inspectorTitleStyle}>{inspectorTitle || t('nav.inspector')}</h3>
      {/if}
    </div>
    <!-- 规则语法盖在检视器上面；原来的内容只是藏起来，关掉就回来 -->
    <div class="inspector-body" id="inspector-slot" hidden={ui.syntaxOpen} use:hintTitles></div>
    {#if !ui.syntaxOpen && pluginRegistry.views.some((v) => (v.item.where ?? 'inspector') === 'inspector')}
      <div class="inspector-body plugins"><PluginViews where="inspector" /></div>
    {/if}
    {#if ui.syntaxOpen}
      <div class="inspector-body">
        <RuleSyntax anchor={ui.syntaxAnchor} />
      </div>
    {/if}
  </aside>
</div>
<CharPanel />
<WordPopover />
{#if !moduleWindows.isClient}<GuideTour />{/if}
<CommandPalette />
<NewLexemeDialog />
<SentenceMergeDialog />

<style>
  .shell.module-window {
    grid-template-columns: minmax(0, 1fr) var(--inspector-w);
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-areas: 'top top' 'main insp';
    --page-max: none;
  }
  .shell.module-window.no-inspector {
    grid-template-columns: minmax(0, 1fr) 0;
  }
  .compact {
    min-height: 42px;
    gap: 6px;
    padding: 5px 10px;
  }
  .module-title {
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: 180px;
    min-width: 0;
    border: 0;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-weight: 600;
    cursor: grab;
    touch-action: none;
    padding: 5px;
  }
  .module-title span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .module-title:active {
    cursor: grabbing;
  }
  .module-title:focus-visible {
    outline: 2px solid var(--accent);
    border-radius: 4px;
  }
  .module-search {
    flex: 1;
    min-width: 120px;
  }
  .module-language {
    max-width: 130px;
    width: auto;
    padding: 4px 7px;
  }
  .dock-target {
    position: absolute;
    inset: 7px;
    border: 2px dashed var(--accent);
    background: var(--accent-soft);
    border-radius: 8px;
    z-index: 100;
    pointer-events: none;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 14px;
  }
  .dock-target span {
    background: var(--bg-elev);
    border: 1px solid var(--accent);
    color: var(--accent-text);
    border-radius: 6px;
    padding: 8px 14px;
  }
  .pico {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    font-size: 14px;
  }
  .plugin-page {
    padding: 16px 20px;
  }
  .badge.ro {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    border-color: var(--accent);
    color: var(--accent);
  }
  /* 纯欣赏模式：藏起编辑入口，检视器里的输入框只读 */
  .shell.readonly
    :global(
      .btn.primary:not(
          [data-local-setting] *,
          [data-translation-panel] *,
          [data-translation-view] *
        )
    ),
  .shell.readonly
    :global(
      .btn.danger:not([data-local-setting] *, [data-translation-panel] *, [data-translation-view] *)
    ) {
    display: none;
  }
  .shell.readonly :global(.inspector input:not([data-local-setting] *, [data-translation-panel] *)),
  .shell.readonly
    :global(.inspector textarea:not([data-local-setting] *, [data-translation-panel] *)),
  .shell.readonly
    :global(.inspector select:not([data-local-setting] *, [data-translation-panel] *)),
  .shell.readonly
    :global(.inspector .btn.ghost.sm:not([data-local-setting] *, [data-translation-panel] *)),
  .shell.readonly
    :global(.inspector .btn.ghost.icon:not([data-local-setting] *, [data-translation-panel] *)) {
    pointer-events: none;
    opacity: 0.75;
  }
  .shell {
    /* 页面内容的宽度上限：检视器开着时留一个舒服的阅读宽度，收起来就铺满 */
    --page-max: 960px;
    height: 100%;
    display: grid;
    grid-template-columns: var(--nav-w) 1fr var(--inspector-w);
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-areas:
      'nav top top'
      'nav main insp';
  }
  .shell.no-inspector {
    grid-template-columns: var(--nav-w) 1fr 0;
    /* 检视器收起来时页面不再留窄栏，内容铺满（各页的 .page 用这个变量当上限） */
    --page-max: none;
  }
  .nav {
    grid-area: nav;
    background: var(--bg-elev);
    border-inline-end: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    align-items: stretch;
    padding: 8px 6px;
    gap: 2px;
    min-height: 0;
    overflow-y: auto;
  }
  .nav-logo {
    height: 36px;
    /* 往上提 4px：中线对上顶栏（搜索框、项目名都在 22px 那条线上）；下边多留 4px，下面的模块按钮不动 */
    margin: -4px 0 12px;
    display: grid;
    place-items: center;
    color: var(--brand-mark);
    border: 0;
    background: transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .nav-logo:hover {
    background: var(--accent-soft);
  }
  .nav-logo :global(svg) {
    display: block;
    width: 26px;
    height: auto;
    /* Q 字形的笔画偏左（外框居中时视觉重心比下面的图标左 2px 多），往右挪一点按看上去的中心对齐 */
    transform: translateX(2px);
  }
  .nav-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 7px 0 5px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    /* 图标带一点皮肤的颜色，换皮肤时整条导航跟着变 */
    color: var(--nav-icon);
    cursor: pointer;
    flex-shrink: 0;
  }
  .nav-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .nav-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .nav-label {
    font-size: 10px;
    line-height: 1.1;
    text-align: center;
    padding: 0 2px;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar {
    grid-area: top;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    min-height: var(--topbar-h);
    gap: 4px 8px;
    padding: 4px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elev);
  }
  .topbar > .grow {
    flex: 1 1 calc(220px + 10em);
    min-width: 0;
  }
  .topbar .badge,
  .topbar-actions label {
    white-space: nowrap;
  }
  .topbar-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-inline-start: auto;
    max-width: 100%;
  }
  .syntax-reminder {
    position: relative;
    animation: syntax-glow 2.2s ease-in-out infinite;
  }
  .syntax-reminder::after {
    content: '';
    position: absolute;
    inset: -1px;
    border: 2px solid #d69a20;
    border-radius: inherit;
    pointer-events: none;
    animation: syntax-ripple 2.2s ease-out infinite;
  }
  @keyframes syntax-glow {
    0%,
    100% {
      box-shadow: 0 0 0 transparent;
    }
    42% {
      color: var(--syntax-gold, #9b6500);
      box-shadow: 0 0 10px 2px #eeb0309c;
    }
  }
  :global([data-theme='dark']) .syntax-reminder {
    --syntax-gold: #ffda78;
  }
  @keyframes syntax-ripple {
    0% {
      transform: scale(0.93);
      opacity: 0;
    }
    18% {
      opacity: 0.85;
    }
    85%,
    100% {
      transform: scale(1.58);
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .syntax-reminder {
      animation: none;
      box-shadow: 0 0 0 2px #d69a20;
    }
    .syntax-reminder::after {
      display: none;
    }
  }
  .pname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lang-select {
    width: 180px;
    padding-top: 4px;
    padding-bottom: 4px;
  }
  .btn.active {
    color: var(--accent-text);
  }
  .crash {
    margin: 24px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-color: var(--danger);
  }
  .crash pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--danger);
  }
  .main {
    position: relative;
    grid-area: main;
    overflow: auto;
    min-width: 0;
  }
  .inspector {
    grid-area: insp;
    position: relative;
    border-inline-start: 1px solid var(--border);
    background: var(--bg-elev);
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }
  .resizer {
    position: absolute;
    left: -3px;
    top: 0;
    bottom: 0;
    width: 7px;
    cursor: col-resize;
    z-index: 5;
  }
  .resizer:hover,
  .dragging .resizer {
    background: var(--accent-soft);
  }
  .dragging {
    user-select: none;
    cursor: col-resize;
  }
  .inspector[hidden] {
    display: none;
  }
  .inspector-head {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }
  .inspector-head h3 {
    text-transform: none;
    letter-spacing: 0;
    font-size: 14px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .headword-link {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    border: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .headword-link:hover,
  .headword-link:focus-visible {
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .inspector-body {
    flex: 1;
    overflow: auto;
    padding: 16px;
  }
  /* 顶部留白随内容滚走，让文件夹操作栏贴到检视器标题下沿。 */
  .inspector-body:has(:global([data-directory-bulk])) {
    padding-block-start: 0;
  }
  .inspector-body:has(:global([data-directory-bulk]))::before {
    content: '';
    display: block;
    block-size: 16px;
  }
</style>
