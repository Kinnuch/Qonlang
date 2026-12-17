<script lang="ts">
  /**
   * 界面翻译（自带插件）：把软件里所有能翻的文案按模块列出来逐条翻，
   * 翻好的作为一种新的界面语言出现在语言选单里。译文存在本机偏好（prefs.uiLocales），不进项目文件。
   */
  import { onMount, tick } from 'svelte'
  import Portal from '$lib/ui/Portal.svelte'
  import { revealSettingsInspector } from '$lib/ui/settingsLayout'
  import { ui } from '$lib/state/ui.svelte'
  import {
    i18n,
    t,
    LOCALES,
    localeDict,
    type CustomLocale,
    type LocaleCode
  } from '$lib/i18n/index.svelte'
  import { allTextEntries, flattenDict, groupsOf, paramsMatch } from '$lib/i18n/keys'
  import { fontLibrary } from '$lib/state/fonts.svelte'
  import { platform } from '$lib/platform'
  import GuideLink from '$lib/ui/GuideLink.svelte'
  import HelpDot from '$lib/ui/HelpDot.svelte'
  import {
    Plus,
    Trash2,
    Upload,
    Download,
    Check,
    X,
    Image as ImageIcon,
    ChevronLeft,
    ChevronRight,
    Settings2,
    Languages
  } from '@lucide/svelte'
  import type { PageView } from '$lib/state/ui.svelte'

  let { inspectorTitle = $bindable('') }: { inspectorTitle?: string } = $props()

  const reveal = revealSettingsInspector()
  const memo = ui.memo<{
    code: string | null
    group: string
    onlyTodo: string
    onlyStale: boolean
    query: string
    sourceLocale: LocaleCode | ''
    selectedKey: string
  }>('uiTranslate')
  /** 正在翻的是哪一种 */
  const entries = allTextEntries()
  const groups = groupsOf(entries)

  let code = $state<string | null>(memo.code ?? null)
  /** 记下的分类在这一版已经并进别的类了（0.12.3 起按模块归类），就回到「全部」 */
  let group = $state<string>(
    memo.group && groups.some((g) => g.group === memo.group) ? memo.group : ''
  )
  let onlyTodo = $state(memo.onlyTodo === '1')
  /** 只看原文改过、译文可能跟不上的那几条 */
  let onlyStale = $state(memo.onlyStale ?? false)
  let query = $state(memo.query ?? '')
  /** 原文用哪种语言显示（默认跟着这一种的兜底语言） */
  let sourceLocale = $state<LocaleCode | ''>(
    LOCALES.some((l) => l.code === memo.sourceLocale) ? memo.sourceLocale! : ''
  )
  let adding = $state(!ui.prefs.uiLocales?.length && !memo.selectedKey)

  const list = $derived(ui.prefs.uiLocales ?? [])
  const current = $derived(list.find((l) => l.code === code) ?? null)

  // 新建表单
  let form = $state({
    name: '',
    base: 'zh' as LocaleCode,
    rtl: false,
    script: 'latin',
    font: '',
    wordmarkText: '',
    wordmarkImage: ''
  })

  const entryByKey = new Map(entries.map((entry) => [entry.key, entry]))
  let selectedKey = $state(
    memo.selectedKey && entryByKey.has(memo.selectedKey) ? memo.selectedKey : ''
  )
  const selected = $derived(entryByKey.get(selectedKey))
  let initialLocale = $state.raw<CustomLocale | null>(null)
  const before = $derived(initialLocale?.code === current?.code ? initialLocale : current)
  const rowCount = 100
  let pageNumber = $state(0)
  let rows = $state<HTMLDivElement>()
  let panel = $state<HTMLDivElement>()
  // 改译文时只替换对应语言的记录，保留此次编辑开始前的版本用于对照。
  function capture(): void {
    if (current && initialLocale?.code !== current.code) initialLocale = $state.snapshot(current)
  }
  const base = $derived(current?.base ?? form.base)
  const fallback = $derived(flattenDict(localeDict(base)))
  const wordmark = $derived((localeDict(form.base) as { app: { name: string } }).app.name)
  const sourceDict = $derived(
    sourceLocale && sourceLocale !== base ? flattenDict(localeDict(sourceLocale)) : fallback
  )
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((e) => {
      if (group && e.group !== group) return false
      // 编辑第一笔后不能因「未翻译」、原文变动或搜索命中状态改变而让当前条目消失。
      if (e.key === selectedKey) return true
      if (onlyTodo && current?.values[e.key]?.trim()) return false
      if (onlyStale && !staleOf(e.key, e.source)) return false
      if (!q) return true
      return (
        e.key.toLowerCase().includes(q) ||
        (sourceDict[e.key] ?? e.source).toLowerCase().includes(q) ||
        (current?.values[e.key] ?? '').toLowerCase().includes(q)
      )
    })
  })
  const itemIndex = $derived(selected ? shown.findIndex((e) => e.key === selectedKey) : -1)
  const lastPage = $derived(Math.max(0, Math.ceil(shown.length / rowCount) - 1))
  const pageIndex = $derived(Math.min(lastPage, pageNumber))
  const visibleRows = $derived(shown.slice(pageIndex * rowCount, (pageIndex + 1) * rowCount))
  const completed = $derived.by(() => {
    const totals = new Map<string, number>()
    let count = 0
    if (current)
      for (const e of entries) {
        if (current.values[e.key]?.trim()) {
          totals.set(e.group, (totals.get(e.group) ?? 0) + 1)
          count++
        }
      }
    return { totals, count }
  })
  function showPanel(focus?: string): void {
    reveal()
    void tick().then(() => {
      const slot = panel?.closest<HTMLElement>('#inspector-slot')
      if (slot) slot.scrollTop = 0
      if (focus) panel?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
    })
  }
  function addLanguage(): void {
    adding = true
    showPanel('#tl-name')
  }
  function chooseLanguage(next: string): void {
    if (next !== code) {
      initialLocale = null
      onlyStale = false
      code = next
    }
    adding = false
    selectedKey = ''
    showPanel()
  }
  function chooseEntry(key: string): void {
    adding = false
    selectedKey = key
    showPanel('#tl-value')
  }
  function changeFilter(): void {
    selectedKey = ''
    pageNumber = 0
    if (rows) rows.scrollTop = 0
  }
  function goToPage(n: number): void {
    selectedKey = ''
    pageNumber = Math.max(0, Math.min(lastPage, n))
    if (rows) rows.scrollTop = 0
  }
  function step(delta: number): void {
    const index = itemIndex + delta
    const entry = shown[index]
    if (!entry) return
    chooseEntry(entry.key)
    void tick().then(() =>
      rows?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
    )
  }
  /**
   * 这一条的原文在译完之后改过没有（软件更新改了文案）：改过就给出当时的原文，没改过给 null。
   * 译文写下时记了当时的简体原文（seen），跟现在的比
   */
  function staleOf(key: string, source: string): string | null {
    if (!current?.values[key]?.trim()) return null
    const was = current.seen?.[key]
    return was !== undefined && was !== source ? was : null
  }
  const staleCount = $derived(
    current ? entries.filter((e) => staleOf(e.key, e.source) !== null).length : 0
  )

  function newCode(name: string): string {
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 12) || 'lang'
    let c = `x-${slug}`
    for (let i = 2; list.some((l) => l.code === c); i++) c = `x-${slug}-${i}`
    return c
  }

  async function create(): Promise<void> {
    const name = form.name.trim()
    if (!name) return
    const made: CustomLocale = {
      code: newCode(name),
      name,
      base: form.base,
      rtl: form.rtl,
      font: form.script === 'font' ? form.font.trim() : '',
      wordmarkText: form.wordmarkText.trim(),
      wordmarkImage: form.wordmarkImage,
      values: {},
      seen: {}
    }
    ui.prefs.uiLocales = [...list, made]
    await ui.savePrefs()
    chooseLanguage(made.code)
    form = {
      name: '',
      base: 'zh',
      rtl: false,
      script: 'latin',
      font: '',
      wordmarkText: '',
      wordmarkImage: ''
    }
    ui.toast(t('uiTranslate.created', { name }))
  }

  /** 改一条译文：存在偏好里，界面立刻跟着变（正用着这一种的话） */
  function setValue(key: string, value: string, source: string): void {
    if (!current) return
    capture()
    const next = list.map((l) =>
      l.code === current.code
        ? {
            ...l,
            values: { ...l.values, [key]: value },
            seen: { ...(l.seen ?? {}), [key]: source }
          }
        : l
    )
    ui.prefs.uiLocales = next
    i18n.setCustomLocales($state.snapshot(next))
    ui.savePrefsSoon()
  }

  function patch(p: Partial<CustomLocale>): void {
    if (!current) return
    capture()
    const next = list.map((l) => (l.code === current.code ? { ...l, ...p } : l))
    ui.prefs.uiLocales = next
    i18n.setCustomLocales($state.snapshot(next))
    ui.savePrefsSoon()
  }

  async function remove(): Promise<void> {
    if (!current) return
    if (!(await ui.confirm(t('uiTranslate.deleteConfirm', { name: current.name })))) return
    const gone = current.code
    ui.prefs.uiLocales = list.filter((l) => l.code !== gone)
    if (ui.prefs.locale === gone) ui.prefs.locale = current.base
    initialLocale = null
    selectedKey = ''
    onlyStale = false
    code = null
    await ui.savePrefs()
  }

  /** 用这一种看看：直接切过去（不喜欢再切回来） */
  async function useIt(): Promise<void> {
    if (!current) return
    ui.prefs.locale = current.code
    await ui.savePrefs()
  }

  async function exportFile(): Promise<void> {
    if (!current) return
    const doc = {
      qonlangUiLocale: 1,
      name: current.name,
      base: current.base,
      rtl: current.rtl,
      font: current.font ?? '',
      wordmarkText: current.wordmarkText ?? '',
      wordmarkImage: current.wordmarkImage ?? '',
      values: current.values,
      seen: current.seen ?? {}
    }
    await platform.saveTextFile(
      `${current.name || current.code}.qonlang-ui.json`,
      JSON.stringify(doc, null, 1)
    )
  }

  async function importFile(): Promise<void> {
    const [got] = await platform.readTextFiles({ multiple: false, extensions: ['json'] })
    if (!got) return
    try {
      const doc = JSON.parse(got.content) as Partial<CustomLocale> & { qonlangUiLocale?: number }
      if (!doc.values || typeof doc.values !== 'object') throw new Error('values')
      const name = (doc.name || t('uiTranslate.untitled')).toString()
      const made: CustomLocale = {
        code: newCode(name),
        name,
        base: (LOCALES.some((l) => l.code === doc.base) ? doc.base : 'zh') as LocaleCode,
        rtl: !!doc.rtl,
        font: typeof doc.font === 'string' ? doc.font : '',
        wordmarkText: typeof doc.wordmarkText === 'string' ? doc.wordmarkText : '',
        wordmarkImage:
          typeof doc.wordmarkImage === 'string' && doc.wordmarkImage.startsWith('data:image/')
            ? doc.wordmarkImage
            : '',
        // 只收还在用的键，免得旧文件把不存在的条目带进来
        values: Object.fromEntries(
          entries.map((e) => [e.key, String((doc.values as Record<string, unknown>)[e.key] ?? '')])
        ),
        seen:
          doc.seen && typeof doc.seen === 'object'
            ? Object.fromEntries(
                entries
                  .filter((e) => typeof (doc.seen as Record<string, unknown>)[e.key] === 'string')
                  .map((e) => [e.key, (doc.seen as Record<string, string>)[e.key]])
              )
            : {}
      }
      ui.prefs.uiLocales = [...list, made]
      await ui.savePrefs()
      chooseLanguage(made.code)
      ui.toast(
        t('uiTranslate.imported', { name, n: Object.values(made.values).filter(Boolean).length })
      )
    } catch {
      ui.error(t('uiTranslate.importBad'))
    }
  }

  /** 字标换成一张图：PNG / SVG / JPG / WebP，存成 data URL（太大的不收，免得偏好文件撑得很大） */
  async function pickWordmark(): Promise<string | null> {
    const [f] = await platform.readBinaryFiles({
      multiple: false,
      extensions: ['png', 'svg', 'jpg', 'jpeg', 'webp']
    })
    if (!f) return null
    if (f.base64.length > 400_000) {
      ui.error(t('uiTranslate.wordmarkTooBig'))
      return null
    }
    const ext = f.name.split('.').pop()?.toLowerCase() ?? 'png'
    const mime =
      ext === 'svg'
        ? 'image/svg+xml'
        : ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : `image/${ext}`
    return `data:${mime};base64,${f.base64}`
  }

  // 只有一份（或者刚进页面还没挑）时直接摊开第一份，免得进来一片空白
  $effect(() => {
    if (!current && list.length) code = list[0].code
  })
  $effect(() => {
    inspectorTitle = adding
      ? t('uiTranslate.add')
      : selected
        ? t('uiTranslate.title')
        : current?.name || t('uiTranslate.title')
  })
  $effect(() => {
    ui.reportView('uiTranslate', { kind: 'locale', id: code, group } as PageView)
  })
  $effect(() => {
    Object.assign(memo, {
      code,
      group,
      onlyTodo: onlyTodo ? '1' : '',
      onlyStale,
      query,
      sourceLocale,
      selectedKey
    })
  })
  // 从其他页面返回时，将原先选中的条目和分类都滚回可视区。
  onMount(() => {
    void tick().then(() => {
      rows?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
      rows
        ?.closest('.split')
        ?.querySelector('.groups .grp.on')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  })
  $effect(() => {
    if (itemIndex < 0) return
    const n = Math.floor(itemIndex / rowCount)
    if (pageNumber !== n) pageNumber = n
  })
</script>

<div class="page" data-translation-view>
  <div class="row page-head">
    <h1>{t('uiTranslate.title')}<GuideLink section="extending" anchor="ui-translate" /></h1>
    <span class="badge">{t('uiTranslate.builtin')}</span>
    <div class="grow"></div>
    <button class="btn sm" onclick={() => void importFile()}
      ><Upload size={13} />{t('io.import')}</button
    >
    <button class="btn sm primary" data-translation-add onclick={addLanguage}
      ><Plus size={13} />{t('uiTranslate.add')}</button
    >
  </div>
  <p class="small muted">{t('uiTranslate.hint')}</p>

  {#if list.length}
    <div class="row picks">
      {#each list as l (l.code)}
        <button
          class="btn sm"
          class:active={l.code === code && !adding}
          data-translation-locale={l.code}
          onclick={() => chooseLanguage(l.code)}
        >
          <Languages size={14} /><span class="locale-name">{l.name || l.code}</span>
          <span class="tiny muted"
            >{l === current
              ? completed.count
              : Object.values(l.values).filter((v) => v.trim()).length}/{entries.length}</span
          >
        </button>
      {/each}
      <button
        class="btn ghost sm"
        data-translation-settings
        class:active={!selected && !adding}
        onclick={() => chooseLanguage(current?.code ?? '')}
      >
        <Settings2 size={14} />{t('nav.settings')}
      </button>
    </div>
  {:else}
    <div class="card empty">
      <Languages size={20} /><span class="small">{t('uiTranslate.empty')}</span>
    </div>
  {/if}
  <div class="row tools">
    <input
      class="input find"
      data-translation-search
      value={query}
      placeholder={t('uiTranslate.search')}
      aria-label={t('uiTranslate.search')}
      oninput={(e) => {
        query = e.currentTarget.value
        changeFilter()
      }}
    />
    <label class="row small source-choice">
      {t('uiTranslate.showSource')}
      <select
        class="select"
        value={sourceLocale || base}
        onchange={(e) => {
          sourceLocale = e.currentTarget.value as LocaleCode
          changeFilter()
        }}
      >
        {#each LOCALES as l (l.code)}<option value={l.code}>{l.label}</option>{/each}
      </select>
    </label>
    {#if current}
      <label class="row small check">
        <input
          type="checkbox"
          data-translation-todo
          checked={onlyTodo}
          onchange={(e) => {
            onlyTodo = e.currentTarget.checked
            if (onlyTodo) onlyStale = false
            changeFilter()
          }}
        />{t('uiTranslate.onlyTodo')}
      </label>
      {#if staleCount || onlyStale}
        <label class="row small check">
          <input
            type="checkbox"
            data-translation-stale
            checked={onlyStale}
            onchange={(e) => {
              onlyStale = e.currentTarget.checked
              if (onlyStale) onlyTodo = false
              changeFilter()
            }}
          />
          {t('uiTranslate.onlyStale', { n: staleCount })}
        </label>
      {/if}
    {/if}
  </div>
  <div class="split">
    <aside class="groups">
      <button
        class="grp"
        class:on={!group}
        onclick={() => {
          group = ''
          changeFilter()
        }}
      >
        <span class="grow">{t('uiTranslate.allGroups')}</span><span class="tiny muted"
          >{entries.length}</span
        >
      </button>
      {#each groups as g (g.group)}
        {@const label = t(`uiTranslate.groups.${g.group}`)}
        {@const named = label !== `uiTranslate.groups.${g.group}`}
        <button
          class="grp"
          class:on={group === g.group}
          data-translation-group={g.group}
          onclick={() => {
            group = g.group
            changeFilter()
          }}
        >
          <span class="grow" class:raw={!named}>{named ? label : g.group}</span>
          <span class="tiny muted"
            >{current ? (completed.totals.get(g.group) ?? 0) + '/' : ''}{g.count}</span
          >
        </button>
      {/each}
    </aside>
    <div class="list">
      <div class="rows" bind:this={rows}>
        {#each visibleRows as e (e.key)}
          {@const value = current?.values[e.key] ?? ''}
          {@const stale = staleOf(e.key, e.source) !== null}
          <button
            type="button"
            class="entry card pick"
            data-translation-entry={e.key}
            aria-current={selectedKey === e.key && !adding ? 'true' : undefined}
            class:active={selectedKey === e.key && !adding}
            class:stale
            onclick={() => chooseEntry(e.key)}
          >
            <span class="grow copy">
              <span class="tiny muted key">{e.key}</span>
              <span class="text">{sourceDict[e.key] ?? e.source}</span>
              {#if value.trim()}<span
                  class="translated small"
                  dir={current?.rtl ? 'rtl' : 'auto'}
                  style:font-family={current?.font || undefined}>{value}</span
                >{/if}
            </span>
            {#if stale}<span class="tiny warn">{t('uiTranslate.stale')}</span>
            {:else if value.trim()}<Check size={15} />{/if}
            <ChevronRight size={14} />
          </button>
        {:else}
          <p class="small muted">{t('uiTranslate.noneShown')}</p>
        {/each}
      </div>
      {#if lastPage > 0}
        <div class="row pager" aria-live="polite">
          <button
            class="btn icon sm"
            data-translation-page-back
            aria-label={t('recordViews.previous')}
            disabled={!pageIndex}
            onclick={() => goToPage(pageIndex - 1)}><ChevronLeft size={15} /></button
          >
          <span class="small muted"
            >{pageIndex * rowCount + 1}–{Math.min((pageIndex + 1) * rowCount, shown.length)} / {shown.length}</span
          >
          <button
            class="btn icon sm"
            data-translation-page-forward
            aria-label={t('recordViews.next')}
            disabled={pageIndex === lastPage}
            onclick={() => goToPage(pageIndex + 1)}><ChevronRight size={15} /></button
          >
        </div>
      {/if}
    </div>
  </div>
</div>

{#snippet preview(locale: CustomLocale | null, label: string, text?: string)}
  <div class="sample">
    <span class="small muted">{label}</span>
    <div
      class="example"
      dir={locale?.rtl ? 'rtl' : 'auto'}
      style:font-family={locale?.font || undefined}
    >
      {#if text !== undefined}{text}
      {:else if locale?.wordmarkImage}<img
          class="logo"
          src={locale.wordmarkImage}
          alt={locale.name}
        />
      {:else}<strong>{locale?.wordmarkText || fallback['app.name']}</strong>{/if}
      {#if text === undefined && locale}<span class="small lang">{locale.name || locale.code}</span
        >{/if}
    </div>
  </div>
{/snippet}

<Portal>
  <div class="inspector-form" bind:this={panel} data-translation-panel>
    {#if adding}
      <div class="field">
        <label for="tl-name">{t('uiTranslate.name')}</label>
        <input
          id="tl-name"
          class="input"
          bind:value={form.name}
          placeholder={t('uiTranslate.namePlaceholder')}
        />
      </div>
      <div class="grid2">
        <div class="field">
          <label for="tl-base"
            >{t('uiTranslate.base')}<HelpDot tip={t('uiTranslate.baseHint')} /></label
          >
          <select id="tl-base" class="select" bind:value={form.base}>
            {#each LOCALES as l (l.code)}<option value={l.code}>{l.label}</option>{/each}
          </select>
        </div>
        <div class="field">
          <label for="tl-script"
            >{t('uiTranslate.script')}<HelpDot tip={t('uiTranslate.scriptHint')} /></label
          >
          <select id="tl-script" class="select" bind:value={form.script}>
            <option value="latin">{t('uiTranslate.scriptLatin')}</option>
            <option value="font">{t('uiTranslate.scriptCustom')}</option>
          </select>
        </div>
      </div>
      {#if form.script === 'font'}
        <div class="field">
          <label for="tl-font">{t('uiTranslate.font')}</label>
          <input
            id="tl-font"
            class="input"
            list="tl-fonts"
            bind:value={form.font}
            placeholder={t('uiTranslate.fontPlaceholder')}
          />
          <datalist id="tl-fonts">
            {#each fontLibrary.fonts as f (f.file)}<option value={f.family}></option>{/each}
          </datalist>
        </div>
      {/if}
      <label class="row check"
        ><input type="checkbox" bind:checked={form.rtl} />{t('uiTranslate.rtl')}<HelpDot
          tip={t('uiTranslate.rtlHint')}
        /></label
      >
      <div class="field">
        <label for="tl-wordmark"
          >{t('uiTranslate.wordmark')}<HelpDot tip={t('uiTranslate.wordmarkHint')} /></label
        >
        <div class="row wrap wm-row">
          <input
            id="tl-wordmark"
            class="input wm-text"
            bind:value={form.wordmarkText}
            placeholder={t('uiTranslate.wordmarkPlaceholder')}
            style:font-family={form.script === 'font' && form.font ? form.font : undefined}
          />
          <button
            class="btn sm"
            onclick={async () => {
              const img = await pickWordmark()
              if (img) form.wordmarkImage = img
            }}><ImageIcon size={13} />{t('uiTranslate.wordmarkImage')}</button
          >
          {#if form.wordmarkImage}
            <img class="wm-preview" src={form.wordmarkImage} alt="" />
            <button
              class="btn ghost icon sm"
              title={t('uiTranslate.wordmarkClear')}
              onclick={() => (form.wordmarkImage = '')}><X size={13} /></button
            >
          {/if}
        </div>
      </div>
      <div class="row">
        <button class="btn primary sm" onclick={() => void create()} disabled={!form.name.trim()}
          >{t('common.new')}</button
        >
        <button class="btn sm" onclick={() => (adding = false)}>{t('common.cancel')}</button>
      </div>

      <div class="comparison">
        <div class="sample">
          <span class="small muted">{t('skin.preview')}</span>
          <div
            class="example"
            dir={form.rtl ? 'rtl' : 'auto'}
            style:font-family={form.script === 'font' && form.font ? form.font : undefined}
          >
            {#if form.wordmarkImage}<img class="logo" src={form.wordmarkImage} alt={form.name} />
            {:else}<strong>{form.wordmarkText || wordmark}</strong>{/if}
            {#if form.name}<span class="small lang">{form.name}</span>{/if}
          </div>
        </div>
      </div>
    {:else if selected}
      {@const key = selected.key}
      {@const value = current?.values[key] ?? ''}
      {@const was = staleOf(key, selected.source)}
      {@const original = sourceDict[key] ?? selected.source}
      {@const defaultText = fallback[key] ?? selected.source}
      <div class="row navigation">
        <span class="small muted grow"
          >{t('recordViews.position', { n: itemIndex + 1, total: shown.length })}</span
        >
        <button
          class="btn icon sm"
          aria-label={t('recordViews.previous')}
          title={t('recordViews.previous')}
          data-translation-back
          disabled={itemIndex <= 0}
          onclick={() => step(-1)}><ChevronLeft size={16} /></button
        >
        <button
          class="btn icon sm"
          aria-label={t('recordViews.next')}
          title={t('recordViews.next')}
          data-translation-forward
          disabled={itemIndex < 0 || itemIndex >= shown.length - 1}
          onclick={() => step(1)}><ChevronRight size={16} /></button
        >
      </div>
      <div class="field original">
        <div class="row">
          <span class="small muted">{t('corpus.text')}</span><span class="key tiny muted"
            >{key}</span
          >
        </div>
        <span class="text" dir="auto">{original}</span>
      </div>
      {#if was !== null}
        <div class="stale-row">
          <strong class="small warn">{t('uiTranslate.stale')}</strong>
          <span class="small">{t('uiTranslate.staleWas', { text: was })}</span>
          <button
            class="btn sm"
            title={t('uiTranslate.staleKeepHint')}
            onclick={() => setValue(key, value, selected.source)}
            >{t('uiTranslate.staleKeep')}</button
          >
        </div>
      {/if}
      {#if current}
        {#key key}
          <div class="field">
            <label for="tl-value">{t('corpus.translation')} · {current.name || current.code}</label>
            <textarea
              id="tl-value"
              class="textarea"
              rows="3"
              dir={current.rtl ? 'rtl' : 'auto'}
              style:font-family={current.font || undefined}
              {value}
              placeholder={defaultText}
              oninput={(ev) => setValue(key, ev.currentTarget.value, selected.source)}
            ></textarea>
            {#if !paramsMatch(selected.source, value)}
              <span class="small warn"
                >{t('uiTranslate.paramsOff', { list: selected.params.join(' ') })}</span
              >
            {/if}
          </div>
        {/key}
        <div class="comparison" data-translation-preview>
          {@render preview(
            before,
            t('settings.before'),
            before?.values[key]?.trim() || defaultText
          )}
          {@render preview(current, t('settings.after'), value.trim() || defaultText)}
        </div>
      {:else}
        <button class="btn primary" onclick={addLanguage}
          ><Plus size={15} />{t('uiTranslate.add')}</button
        >
      {/if}
    {:else if current}
      <div class="row small muted">
        <span class="grow"
          >{t('uiTranslate.progress', { done: completed.count, total: entries.length })}</span
        >
        <span class="badge">{current.code}</span>
      </div>
      <div class="field">
        <label for="tl-profile-name">{t('uiTranslate.name')}</label>
        <input
          class="input"
          id="tl-profile-name"
          value={current.name}
          oninput={(e) => patch({ name: e.currentTarget.value })}
        />
      </div>
      <div class="field">
        <label for="tl-font-current">{t('uiTranslate.font')}</label>
        <input
          class="input"
          id="tl-font-current"
          list="tl-fonts-cur"
          value={current.font ?? ''}
          placeholder={t('uiTranslate.scriptLatin')}
          oninput={(e) => patch({ font: e.currentTarget.value })}
        />
        <datalist id="tl-fonts-cur">
          {#each fontLibrary.fonts as f (f.file)}<option value={f.family}></option>{/each}
        </datalist>
      </div>
      <label class="row check"
        ><input
          type="checkbox"
          checked={current.rtl}
          onchange={(e) => patch({ rtl: e.currentTarget.checked })}
        />
        {t('uiTranslate.rtl')}<HelpDot tip={t('uiTranslate.rtlHint')} />
      </label>
      <div class="field">
        <label for="tl-mark-current"
          >{t('uiTranslate.wordmark')}<HelpDot tip={t('uiTranslate.wordmarkHint')} /></label
        >
        <input
          id="tl-mark-current"
          class="input"
          value={current.wordmarkText ?? ''}
          placeholder={t('uiTranslate.wordmarkPlaceholder')}
          style:font-family={current.font || undefined}
          oninput={(e) => patch({ wordmarkText: e.currentTarget.value })}
        />
        <div class="row wm-row">
          <button
            class="btn sm"
            onclick={async () => {
              const owner = current?.code
              const img = await pickWordmark()
              if (img && current?.code === owner) patch({ wordmarkImage: img })
            }}><ImageIcon size={13} />{t('uiTranslate.wordmarkImage')}</button
          >
          {#if current.wordmarkImage}
            <button
              class="btn ghost icon sm"
              title={t('uiTranslate.wordmarkClear')}
              onclick={() => patch({ wordmarkImage: '' })}><X size={13} /></button
            >
          {/if}
        </div>
      </div>
      <div class="comparison" data-translation-preview>
        {@render preview(before, t('settings.before'))}
        {@render preview(current, t('settings.after'))}
      </div>
      <div class="row acts">
        {#if ui.prefs.locale !== current.code}
          <button class="btn sm primary" onclick={() => void useIt()}
            ><Check size={13} />{t('uiTranslate.use')}</button
          >
        {/if}
        <button class="btn sm" onclick={() => void exportFile()}
          ><Download size={13} />{t('common.export')}</button
        >
        <button class="btn sm danger" onclick={() => void remove()}
          ><Trash2 size={13} />{t('common.delete')}</button
        >
      </div>
    {:else}
      <div class="intro">
        <span class="mark"><Languages size={22} /></span>
        <p class="small muted">{t('uiTranslate.pluginHint')}</p>
        <div class="row acts">
          <button class="btn primary sm" onclick={addLanguage}
            ><Plus size={14} />{t('uiTranslate.add')}</button
          >
          <button class="btn sm" onclick={() => void importFile()}
            ><Upload size={14} />{t('io.import')}</button
          >
        </div>
      </div>
    {/if}
  </div>
</Portal>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: 100%;
    min-height: 0;
    overflow: auto;
    padding: 16px;
    container-type: inline-size;
  }
  .page-head,
  .tools,
  .picks,
  .wm-row,
  .acts,
  .original .row,
  .inspector-form > .row {
    flex-wrap: wrap;
  }
  .page-head h1,
  .inspector-form,
  .inspector-form label,
  .entry,
  .grp,
  .example {
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  .page-head h1 {
    flex-wrap: wrap;
  }
  .empty {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px;
    color: var(--text-2);
  }
  .empty :global(svg),
  .entry > :global(svg) {
    flex: none;
    color: var(--accent-text);
  }
  .picks {
    gap: 6px;
  }
  .picks .btn {
    max-inline-size: 100%;
  }
  .locale-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tools {
    gap: 8px;
  }
  .find {
    flex: 1 1 210px;
    min-inline-size: 100px;
  }
  .source-choice {
    white-space: nowrap;
  }
  .source-choice .select {
    width: auto;
    min-inline-size: 0;
    max-inline-size: 150px;
  }
  .check {
    gap: 6px;
  }
  .split {
    display: grid;
    grid-template-columns: clamp(154px, 24%, 214px) minmax(0, 1fr);
    gap: 12px;
    flex: 1;
    min-height: 210px;
  }
  .groups {
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow: auto;
    padding-inline-end: 4px;
  }
  .grp {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 5px 8px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
    text-align: start;
  }
  .grp:hover {
    background: var(--bg-hover);
  }
  .grp.on {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .key {
    font-size: 11px;
    font-weight: 400;
  }
  .raw,
  .key {
    font-family: var(--font-mono);
  }
  .raw {
    font-size: 12px;
    color: var(--text-2);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-block-size: 0;
  }
  .rows {
    overflow: auto;
    min-block-size: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 3px 5px;
  }
  .entry {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 8px 11px;
    text-align: start;
    flex: none;
    width: 100%;
    cursor: pointer;
  }
  .entry.active {
    background: var(--accent-soft);
  }
  .entry > :global(svg:last-child) {
    color: var(--text-3);
  }
  .entry.active > :global(svg) {
    color: var(--accent-text);
  }
  .copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .text,
  .example,
  .translated {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .translated {
    color: var(--accent-text);
  }
  .warn {
    color: var(--warn);
  }
  .entry.stale:not(.active) {
    border-color: var(--warn);
  }
  .pager {
    justify-content: center;
    padding-block-start: 6px;
    border-block-start: 1px solid var(--border);
  }
  .inspector-form,
  .intro,
  .stale-row {
    display: flex;
    flex-direction: column;
    gap: 13px;
  }
  .inspector-form .field {
    margin: 0;
  }
  .inspector-form .btn {
    white-space: normal;
    overflow-wrap: anywhere;
    max-inline-size: 100%;
  }
  .inspector-form .btn :global(svg) {
    flex: none;
  }
  .inspector-form .input,
  .inspector-form .select {
    min-inline-size: 0;
  }
  .inspector-form .textarea {
    resize: vertical;
    min-block-size: 4.5em;
  }
  .grid2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
    gap: 12px;
  }
  .wm-row {
    gap: 6px;
  }
  .grid2 .field {
    min-inline-size: 0;
  }
  .wm-preview {
    height: 28px;
    max-width: 130px;
    object-fit: contain;
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    padding: 2px;
    background: var(--bg-elev);
  }
  .mark {
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent-text);
    border-radius: var(--radius-sm);
    inline-size: 40px;
    block-size: 40px;
  }
  .stale-row {
    gap: 7px;
    align-items: flex-start;
  }
  .original .row {
    justify-content: space-between;
    gap: 6px;
  }
  .original .text {
    max-block-size: 12em;
    overflow: auto;
  }
  .comparison {
    border-radius: var(--radius);
    border: 1px solid var(--border);
    overflow: hidden;
  }
  .sample {
    padding: 10px 12px;
    background: var(--bg-sunken);
  }
  .sample + .sample {
    border-block-start: 1px solid var(--border);
    background: var(--accent-soft);
  }
  .sample + .sample .muted {
    color: var(--accent-text);
  }
  .sample .muted {
    color: var(--text-2);
  }
  .example {
    margin-block-start: 5px;
    max-block-size: 14em;
    overflow: auto;
  }
  .example strong {
    font-size: 18px;
  }
  .lang {
    display: block;
    margin-block-start: 4px;
  }
  .logo {
    display: block;
    inline-size: auto;
    max-inline-size: 100%;
    max-block-size: 60px;
    object-fit: contain;
  }
  @container (max-width:570px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      gap: 7px;
    }
    .groups {
      flex-direction: row;
      padding-block-end: 5px;
    }
    .grp {
      width: auto;
      flex: none;
      white-space: nowrap;
    }
    .grp > .grow {
      flex: none;
    }
    .find {
      flex-basis: 140px;
    }
    .source-choice {
      flex-wrap: wrap;
      gap: 3px;
    }
  }
</style>
