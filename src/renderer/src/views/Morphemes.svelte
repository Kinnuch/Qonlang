<script lang="ts">
  import { FilterX } from '@lucide/svelte'
  import {
    filterScope,
    restoreFilters,
    reconcileLegacyFilters,
    hasFilters,
    setColumnFilter,
    type FilterMemory
  } from '$lib/ui/languageFilters'
  import { etymologyPaths } from '$lib/core/etymologyPaths'
  import { gEquivalent } from '$lib/ipa/equivalence'
  import { onDestroy, untrack } from 'svelte'
  import RecordClipboardTools from '$lib/ui/RecordClipboardTools.svelte'
  import { copyRecords, pasteRecords } from '$lib/state/recordClipboard.svelte'
  import { deletable } from '$lib/ui/deletable'
  import { navScroll } from '$lib/ui/navScroll'
  import { shortcutAria } from '$lib/state/shortcuts.svelte'
  import { recordRowKeys } from '$lib/ui/recordRowKeys'
  import { lazy, lazyMore } from '$lib/ui/lazy.svelte'
  import { scrollToItem } from '$lib/ui/reveal'
  import type { PageView } from '$lib/state/ui.svelte'
  import { platform } from '$lib/platform'
  import Menu from '$lib/ui/Menu.svelte'
  import CsvImportWizard from '$lib/ui/CsvImportWizard.svelte'
  import { toCsv } from '$lib/core/csv'
  import { morphemesToRows } from '$lib/importers/csvImport'
  import { formFromSearch, matchQuery, parseQuery } from '$lib/core/query'
  import { SEARCH_FIELDS, categoryFields, featureValueTexts } from '$lib/core/searchFields'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t, pickText } from '$lib/i18n/index.svelte'
  import { createMorpheme, MORPHEME_TYPES } from '$lib/core/factory'
  import { removeMorphemes, restoreMorphemes } from '$lib/core/morphemeDeletion'
  import type { Allomorph, Id, Morpheme } from '$lib/core/model'
  import { findValue, valueLabel } from '$lib/engine/morph/allomorph'
  import Portal from '$lib/ui/Portal.svelte'
  import Hint from '$lib/ui/Hint.svelte'
  import { makeCollator } from '$lib/core/collate'
  import TagInput from '$lib/ui/TagInput.svelte'
  import BadgeColorPicker from '$lib/ui/BadgeColorPicker.svelte'
  import {
    badgeColorStyle,
    setMorphemeTypeColor,
    lexiconTagColor,
    setLexiconTagColor,
    pruneLexiconTagColors
  } from '$lib/core/lexemeColors'
  import LocalizedInput from '$lib/ui/LocalizedInput.svelte'
  import {
    Plus,
    Trash2,
    X,
    ChevronUp,
    ChevronDown,
    Eye,
    Pencil,
    ListOrdered,
    Upload,
    Download
  } from '@lucide/svelte'
  import GuideLink from '$lib/ui/GuideLink.svelte'
  import HelpDot from '$lib/ui/HelpDot.svelte'
  import EtymologyEditor from '$lib/ui/EtymologyEditor.svelte'
  import MorphemeCard from '$lib/ui/MorphemeCard.svelte'
  import ColHead from '$lib/ui/ColHead.svelte'
  import StatsPanel from '$lib/ui/StatsPanel.svelte'
  import { morphemeStats } from '$lib/engine/stats'
  import { fiveRows } from '$lib/ui/fiveRows'
  import StressSettingsEditor from '$lib/ui/StressSettingsEditor.svelte'
  import MorphemeToneEditor from '$lib/ui/MorphemeToneEditor.svelte'

  let { inspectorTitle = $bindable('') }: { inspectorTitle?: string } = $props()

  const project = $derived(projectState.project!)
  const langId = $derived(projectState.currentLanguageId)
  /** 回到这一页时接着用上次的筛选、排序、子页与选中项；换了语言就不恢复选中与滚动 */
  const memo = ui.memo<
    FilterMemory & {
      selectedId: Id | null
      mode: 'entries' | 'stats'
      sortKey: string | null
      sortDir: 'asc' | 'desc'
      customOrder: boolean
      editMode: boolean
    }
  >('morphemes')
  const sameLang = memo.lang === projectState.currentLanguageId
  // 同一组件内可以直接切语言。读写都按当前语言定位，避免延后的 effect 覆盖跳转或恢复操作。
  const filterScopes = $state(restoreFilters(memo, 'morphemes'))
  const filters = $derived(filterScopes[filterScope(langId)] ?? {})
  const colFilters = $derived(filters.colFilters ?? {})
  function clearFilters(): void {
    delete filterScopes[filterScope(langId)]
  }

  let selectedId = $state<Id | null>(sameLang ? (memo.selectedId ?? null) : null)
  let multiIds = $state<Id[]>([])
  let toolbarWidth = $state(1000)
  const compactTools = $derived(toolbarWidth < 820)
  const iconModes = $derived(toolbarWidth < 580)
  onDestroy(() => {
    if (multiIds.length > 1) ui.clearViewSelection('morphemes')
  })
  function clearBulkSelection(): void {
    multiIds = []
    selectedId = null
    anchorId = null
  }
  const selectionActions = $derived([{ label: t('lexicon.clearSel'), run: clearBulkSelection }])
  let previousLanguage = projectState.currentLanguageId
  $effect.pre(() => {
    if (previousLanguage === langId) return
    previousLanguage = langId
    anchorId = null
    multiIds = []
  })
  let anchorId = $state<Id | null>(null)
  let mode = $state<'entries' | 'stats' | 'csv'>(memo.mode ?? 'entries')
  const mStats = $derived(mode === 'stats' ? morphemeStats(project, langId) : null)
  const pctOf = (n: number, total: number): string =>
    total ? `${Math.round((n / total) * 100)}%` : '—'
  /** 双击一行：选中这一条，右侧检视器切到录入模式直接改 */
  function editRow(e: MouseEvent, id: Id): void {
    if ((e.target as Element | null)?.closest('button, input, select, textarea, a')) return
    window.getSelection()?.removeAllRanges()
    multiIds = []
    selectedId = id
    editMode = true
    ui.inspectorOpen = true
    ui.syntaxOpen = false
  }
  function filterFromStats(key: string, value: string): void {
    setFilter(key, new Set([value]))
    mode = 'entries'
  }
  const query = $derived(ui.search)
  let sortKey = $state<string | null>(memo.sortKey ?? null)
  let sortDir = $state<'asc' | 'desc'>(memo.sortDir ?? 'desc')
  let customOrder = $state(memo.customOrder ?? false)
  const sort = $derived(customOrder ? 'custom' : 'alphabet')
  function cycleSort(key: string): void {
    if (customOrder) customOrder = false
    if (sortKey !== key) {
      sortKey = key
      sortDir = 'desc'
    } else if (sortDir === 'desc') sortDir = 'asc'
    else sortKey = null
  }
  function setFilter(key: string, sel: Set<string> | null): void {
    setColumnFilter(filterScopes, langId, key, sel)
  }
  function initialOf(form: string): string {
    const w = form.replace(/^[-=*·]+/, '')
    const alpha = projectState.currentLanguage?.alphabet ?? []
    for (const a of [...alpha].sort((x, y) => y.length - x.length))
      if (a && w.toLowerCase().startsWith(a.toLowerCase())) return a
    return Array.from(w)[0]?.toUpperCase() ?? ''
  }
  function colValue(m: Morpheme, key: string): string {
    if (key === 'form') return m.form
    if (key === 'type') return m.type
    if (key === 'gloss') return m.gloss
    if (key === 'meaning') return pickText(m.meaning, glossLangs)
    if (key === 'language') return langName(m.languageId)
    return ''
  }
  function filterValues(m: Morpheme, key: string): string[] {
    if (key === 'form') return [initialOf(m.form)]
    if (key === 'tags') return m.tags.length ? m.tags : ['']
    return [colValue(m, key)]
  }
  function filterOptions(key: string): { value: string; label: string; count: number }[] {
    const counts = new Map<string, number>()
    const base = project.morphemes.filter((m) => !langId || m.languageId === langId)
    for (const m of base)
      for (const v of filterValues(m, key)) counts.set(v, (counts.get(v) ?? 0) + 1)
    const label = (v: string): string => (key === 'type' ? t(`morphemes.types.${v}`) : v || '—')
    const out = [...counts].map(([value, count]) => ({ value, label: label(value), count }))
    return out.sort((a, b) => (key === 'form' ? collator(a.value, b.value) : b.count - a.count))
  }
  const filterable = (key: string): boolean =>
    key === 'form' || key === 'type' || key === 'tags' || key === 'language'
  let editMode = $state(sameLang && (memo.editMode ?? false))
  const collator = $derived(makeCollator(projectState.currentLanguage?.alphabet ?? []))

  if (!memo.filterScopes && sameLang)
    untrack(() => {
      if (project.morphemes.some((m) => !langId || m.languageId === langId))
        reconcileLegacyFilters(filterScopes, langId, (key) =>
          filterOptions(key).map((o) => o.value)
        )
    })
  const parsedSearch = $derived(
    parseQuery(query, [...SEARCH_FIELDS.morphemes, ...categoryFields(project.categories)])
  )
  const filtered = $derived.by(() => {
    const pq = parsedSearch
    return project.morphemes.filter((m) => {
      if (langId && m.languageId !== langId) return false
      for (const [key, sel] of Object.entries(colFilters))
        if (!filterValues(m, key).some((v) => sel.has(v))) return false
      if (pq.terms.length && !matchQuery(pq, (f) => morphemeFieldValues(m, f))) return false
      return true
    })
  })
  /** 搜索用：语素在某个字段里的文字 */
  function morphemeFieldValues(m: Morpheme, field: string | null): string[] {
    const meaning = Object.values(m.meaning)
    switch (field) {
      case 'form':
        return [m.form]
      case 'gloss':
        return [m.gloss]
      case 'meaning':
        return meaning
      case 'type':
        return [m.type, t(`morphemes.types.${m.type}`)]
      case 'allo':
        return m.allomorphs.map((a) => a.form)
      case 'tag':
        return m.tags
      case 'note':
        return [m.notes]
      case 'feature':
        return featureValueTexts(project.categories, m.features)
      default:
        if (field?.startsWith('feat:'))
          return featureValueTexts(project.categories, m.features, field.slice(5))
        return [m.form, m.gloss, ...meaning]
    }
  }
  const list = $derived.by(() => {
    const arr = [...filtered]
    const byForm = (a: Morpheme, b: Morpheme): number =>
      collator(a.form.replace(/^[-=]+/, ''), b.form.replace(/^[-=]+/, ''))
    if (customOrder) return arr
    if (!sortKey) arr.sort(byForm)
    else {
      const key = sortKey
      const dir = sortDir === 'asc' ? 1 : -1
      arr.sort((a, b) => {
        const c =
          key === 'type'
            ? MORPHEME_TYPES.indexOf(a.type) - MORPHEME_TYPES.indexOf(b.type)
            : key === 'tags'
              ? collator(a.tags.join(','), b.tags.join(','))
              : collator(colValue(a, key), colValue(b, key))
        return (c || byForm(a, b)) * dir
      })
    }
    return arr
  })
  // 筛选、换语言后只保留当前列表里的选择，避免删除已经看不见的旧选中项。
  $effect(() => {
    const visible = new Set(list.map((m) => m.id))
    const kept = multiIds.filter((id) => visible.has(id))
    if (kept.length !== multiIds.length) multiIds = kept
    if (anchorId && !visible.has(anchorId)) anchorId = null
  })
  function rowClick(e: MouseEvent, m: Morpheme, index: number): void {
    // 修饰键点选是在选条目，清掉浏览器随 Shift 点选拉出的原生文字范围。
    if (e.shiftKey || e.ctrlKey || e.metaKey) window.getSelection()?.removeAllRanges()
    const anchor = list.findIndex((item) => item.id === anchorId)
    if (e.shiftKey && anchor >= 0) {
      multiIds = list.slice(Math.min(anchor, index), Math.max(anchor, index) + 1).map((x) => x.id)
      selectedId = m.id
    } else if (e.ctrlKey || e.metaKey) {
      const ids = multiIds.length
        ? multiIds
        : selectedId && list.some((item) => item.id === selectedId)
          ? [selectedId]
          : []
      multiIds = ids.includes(m.id) ? ids.filter((id) => id !== m.id) : [...ids, m.id]
      selectedId = multiIds.includes(m.id) ? m.id : (multiIds.at(-1) ?? null)
      anchorId = m.id
    } else {
      multiIds = []
      selectedId = m.id
      anchorId = m.id
    }
  }
  function move(m: Morpheme, dir: -1 | 1): void {
    const i = list.indexOf(m)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    const a = project.morphemes.indexOf(m)
    const b = project.morphemes.indexOf(list[j])
    ;[project.morphemes[a], project.morphemes[b]] = [project.morphemes[b], project.morphemes[a]]
    projectState.touch()
  }
  const selected = $derived(
    project.morphemes.find((m) => m.id === selectedId && (!langId || m.languageId === langId)) ??
      null
  )
  const allTags = $derived([...new Set(project.morphemes.flatMap((m) => m.tags))].sort())
  const tagColor = (tag: string): string | undefined => lexiconTagColor(project, tag)
  function changeTagColor(tag: string, color: string | undefined): void {
    if (
      projectState.project === project &&
      !projectState.readOnly &&
      setLexiconTagColor(project, tag, color)
    )
      projectState.touch()
  }
  function tagsChanged(): void {
    if (projectState.readOnly) return
    pruneLexiconTagColors(project)
    projectState.touch()
  }
  const bulkTags = $derived.by(() => {
    const ids = new Set(multiIds)
    return [...new Set(project.morphemes.filter((m) => ids.has(m.id)).flatMap((m) => m.tags))]
  })
  function changeBulkTags(tags: string[]): void {
    if (projectState.readOnly) return
    const ids = new Set(multiIds)
    const removed = new Set(bulkTags.filter((tag) => !tags.includes(tag))),
      added = tags.filter((tag) => !bulkTags.includes(tag))
    for (const morpheme of project.morphemes)
      if (ids.has(morpheme.id))
        morpheme.tags = [
          ...morpheme.tags.filter((tag) => !removed.has(tag)),
          ...added.filter((tag) => !morpheme.tags.includes(tag))
        ]
    tagsChanged()
  }
  const usedBy = $derived(
    selected
      ? project.lexemes.filter((l) =>
          etymologyPaths(l).some((path) =>
            path.sources.some((s) => s.kind === 'morpheme' && s.id === selected.id)
          )
        )
      : []
  )
  const glossLangs = $derived(project.settings.glossLanguages)

  // ── 异体形的语法条件：只在这些维度取值下用 ──
  /** 小方块上写的取值名 */
  function valueName(vid: Id): string {
    return valueLabel(project.categories, vid, glossLangs)
  }
  /** 悬浮时写全「维度 · 取值」，免得两个维度有同名取值时分不清 */
  function valueTitle(vid: Id): string {
    const hit = findValue(project.categories, vid)
    return hit
      ? `${pickText(hit.category.name, glossLangs) || '?'} · ${valueName(vid)}`
      : valueName(vid)
  }
  function addAlloValue(a: Allomorph, vid: Id): void {
    if (!vid || (a.values ?? []).includes(vid)) return
    a.values = [...(a.values ?? []), vid]
    projectState.touch()
  }
  function dropAlloValue(a: Allomorph, vid: Id): void {
    const left = (a.values ?? []).filter((x) => x !== vid)
    // 一个都不剩就把字段去掉：老文件里本来就没有这一项
    if (left.length) a.values = left
    else delete a.values
    projectState.touch()
  }

  $effect(() => {
    inspectorTitle =
      mode === 'csv'
        ? t('importPreview.title')
        : mode === 'stats'
          ? t('stats.title')
          : selected
            ? selected.form || t('morphemes.title')
            : t('morphemes.title')
  })
  $effect(() => {
    const id = ui.takePending('morpheme')
    if (id) reveal(id)
  })
  // 「返回」用：报上当前位置，返回时原样恢复
  $effect(() =>
    ui.reportView('morphemes', () => ({
      kind: 'morpheme',
      multiple: multiIds.length > 1 ? '1' : '',
      lang: projectState.currentLanguageId,
      id: selectedId,
      mode,
      edit: editMode ? '1' : ''
    }))
  )
  $effect(() => {
    const r = ui.takeRestore('morphemes')
    if (!r) return
    const v: PageView = r.view ?? {}
    selectedId = v.id ?? null
    mode = v.mode === 'stats' ? 'stats' : 'entries'
    editMode = v.edit === '1'
    ui.restoreScroll('morphemes', r.scroll)
  })
  $effect(() => {
    Object.assign(memo, {
      lang: projectState.currentLanguageId,
      selectedId,
      mode: mode === 'stats' ? 'stats' : 'entries',
      sortKey,
      sortDir,
      customOrder,
      filterScopes,
      editMode
    })
  })
  if (sameLang && !ui.restoring('morphemes'))
    ui.restoreScroll('morphemes', ui.lastScroll('morphemes'))
  /** 从别处跳过来：清掉筛选、选中、滚到那一行并短暂高亮 */
  let flashId = $state<Id | null>(null)
  function reveal(id: Id): void {
    const m = project.morphemes.find((x) => x.id === id)
    if (!m) return
    if (langId && m.languageId !== langId) projectState.currentLanguageId = m.languageId
    ui.search = ''
    clearFilters()
    multiIds = []
    selectedId = id
    void scrollToItem('morphemes', `tr[data-id="${id}"]`, () => {
      const i = list.findIndex((x) => x.id === id)
      if (i >= 0) lz.ensure(i + 1)
    }).then(() => flash(id))
  }
  /** 滚到了再闪：高亮从头到尾都看得见 */
  function flash(id: Id): void {
    flashId = id
    setTimeout(() => {
      if (flashId === id) flashId = null
    }, 1800)
  }

  async function exportCsv(): Promise<void> {
    const rows = morphemesToRows(
      project.morphemes.filter((m) => !langId || m.languageId === langId),
      project.settings.glossLanguages,
      project.posList
    )
    const name = projectState.currentLanguage?.name ?? project.meta.name
    await platform.saveTextFile(`${name}-morphemes.csv`, '\ufeff' + toCsv(rows))
  }
  function langName(id: Id): string {
    return project.languages.find((l) => l.id === id)?.name ?? ''
  }

  function add(form?: string): void {
    if (projectState.readOnly) return
    const lid = langId ?? project.settings.defaultLanguageId ?? project.languages[0]?.id
    if (!lid) return
    const m = createMorpheme(lid, 'root')
    m.form = form ?? ''
    project.morphemes.push(m)
    if (form !== undefined) {
      editMode = true
      ui.search = ''
      clearFilters()
      ui.inspectorOpen = true
    }
    multiIds = []
    selectedId = m.id
    projectState.touch()
    queueMicrotask(() => document.getElementById('m-form')?.focus())
  }

  function remove(m: Morpheme): void {
    removeItems(new Set([m.id]), t('morphemes.deleted', { form: m.form }))
  }
  function removeSelected(): void {
    removeItems(new Set(multiIds))
  }
  function removeItems(ids: ReadonlySet<Id>, message?: string): void {
    if (projectState.readOnly) return
    const owner = project,
      selectionLanguage = langId
    const removed = removeMorphemes(owner, ids)
    if (!removed.length) return
    if (selectedId && ids.has(selectedId)) selectedId = null
    multiIds = []
    projectState.touch()
    ui.toast(message ?? t('morphemes.bulkDeleted', { n: removed.length }), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (projectState.project !== owner || projectState.readOnly) return
          const restored = restoreMorphemes(owner, removed)
          if (!restored.length) return
          if (langId === selectionLanguage) selectedId = restored[0]
          projectState.touch()
        }
      }
    })
  }

  // 分批渲染：先画一屏，滚到快见底了再画下一批
  const lz = lazy(50)
  let lastCount = -1
  $effect(() => {
    const n = list.length
    if (n === lastCount) return
    lastCount = n
    lz.reset()
  })
  const clipboardIds = $derived(
    list
      .filter((row) => (multiIds.length ? multiIds.includes(row.id) : selectedId === row.id))
      .map((row) => row.id)
  )
  async function pasteClipboard(): Promise<void> {
    const result = await pasteRecords(project, 'morpheme', langId)
    if (result?.ok) {
      multiIds = result.ids
      selectedId = result.ids[0] ?? null
    }
  }
  const clipboardActions = $derived([
    {
      label: t('clipboard.copy'),
      disabled: projectState.readOnly,
      run: () => void copyRecords(project, 'morpheme', clipboardIds, 'copy')
    },
    {
      label: t('clipboard.cut'),
      disabled: projectState.readOnly,
      run: () => void copyRecords(project, 'morpheme', clipboardIds, 'cut')
    },
    {
      label: t('clipboard.paste'),
      disabled: projectState.readOnly,
      run: () => void pasteClipboard()
    }
  ])
  const searchForm = $derived(formFromSearch(parsedSearch, 'form'))
  const showSearchCreate = $derived(
    !projectState.readOnly &&
      project.languages.length > 0 &&
      !!query.trim() &&
      list.length <= 5 &&
      (!searchForm ||
        !list.some((item) =>
          gEquivalent(
            item.form.normalize('NFC').toLowerCase(),
            searchForm.normalize('NFC').toLowerCase()
          )
        ))
  )
</script>

{#snippet searchCreate()}
  <button class="btn sm" data-create-from-search onclick={() => add(searchForm)}>
    <Plus size={14} />{searchForm
      ? t('table.createFromSearch', { form: searchForm })
      : t('morphemes.add')}
  </button>
{/snippet}

<div class="page">
  <div
    class="page-head row file-toolbar"
    bind:clientWidth={toolbarWidth}
    class:compact={compactTools}
    data-morpheme-toolbar
  >
    <h1>{t('morphemes.title')}</h1>
    <GuideLink section="morphemes" />
    <span class="badge">{t('morphemes.count', { n: list.length })}</span>
    <div class="seg" data-tour="morphemes-tabs">
      <button class:active={mode === 'entries'} onclick={() => (mode = 'entries')}
        >{t('lexicon.entries')}</button
      >
      <button class:active={mode === 'stats'} onclick={() => (mode = 'stats')}
        >{t('stats.title')}</button
      >
    </div>
    <div class="seg" data-tour="morphemes-mode">
      <button
        class:active={!editMode}
        title={t('lexicon.modeView')}
        aria-label={t('lexicon.modeView')}
        onclick={() => (editMode = false)}
        ><Eye size={14} />{#if !iconModes}{t('lexicon.modeView')}{/if}</button
      >
      <button
        class:active={editMode}
        title={t('lexicon.modeEdit')}
        aria-label={t('lexicon.modeEdit')}
        onclick={() => (editMode = true)}
        ><Pencil size={14} />{#if !iconModes}{t('lexicon.modeEdit')}{/if}</button
      >
    </div>
    <div class="row file-actions">
      <Menu
        label={t('lexicon.import')}
        icon={Download}
        tour="morphemes-io"
        floating
        iconOnly={compactTools}
      >
        <button onclick={() => (mode = 'csv')}>{t('lexicon.importCsv')}</button>
      </Menu>
      <Menu
        label={t('common.export')}
        icon={Upload}
        tour="morphemes-io"
        floating
        iconOnly={compactTools}
      >
        <button onclick={exportCsv}>{t('lexicon.exportMorphemesCsv')}</button>
      </Menu>
      <button class="btn primary" data-tour="morphemes-add" onclick={() => add()}
        ><Plus size={16} />{t('morphemes.add')}</button
      >
    </div>
  </div>
  <Hint id="morphemes" text={t('morphemes.hint')} />
  <RecordClipboardTools
    controls={false}
    {project}
    kind="morpheme"
    ids={clipboardIds}
    targetLanguageId={langId}
    enabled={mode === 'entries'}
    onpasted={(ids) => {
      multiIds = ids
      selectedId = ids[0] ?? null
    }}
  />

  {#if mode === 'csv'}
    <div class="scroll">
      <CsvImportWizard initialTarget="morphemes" onclose={() => (mode = 'entries')} />
    </div>
  {:else if mode === 'stats' && mStats}
    {@const st = mStats}
    <div class="scroll">
      <StatsPanel
        facts={[
          { label: t('stats.morph.total'), value: st.total },
          {
            label: t('stats.morph.withGloss'),
            value: st.withGloss,
            sub: pctOf(st.withGloss, st.total)
          },
          {
            label: t('stats.morph.withMeaning'),
            value: st.withMeaning,
            sub: pctOf(st.withMeaning, st.total)
          },
          { label: t('stats.morph.withAllomorphs'), value: st.withAllomorphs },
          {
            label: t('stats.morph.withEtymology'),
            value: st.withEtymology,
            sub: pctOf(st.withEtymology, st.total)
          },
          {
            label: t('stats.morph.usedInCorpus'),
            value: st.usedInCorpus,
            sub: pctOf(st.usedInCorpus, st.total)
          },
          { label: t('stats.morph.usedInEtymology'), value: st.usedInEtymology },
          { label: t('stats.morph.usedInParadigms'), value: st.usedInParadigms },
          { label: t('stats.morph.unused'), value: st.unused.length },
          { label: t('stats.morph.duplicates'), value: st.duplicateForms }
        ]}
        groups={[
          {
            title: t('stats.morph.byType'),
            buckets: st.byType.map((b) => ({ ...b, label: t(`morphemes.types.${b.key}`) })),
            onpick: (k) => filterFromStats('type', k)
          },
          {
            title: t('stats.morph.byTag'),
            buckets: st.byTag,
            onpick: (k) => filterFromStats('tags', k)
          },
          {
            title: t('stats.morph.byInitial'),
            buckets: st.byInitial,
            max: 40,
            onpick: (k) => filterFromStats('form', k)
          }
        ]}
        rankings={[
          {
            title: t('stats.morph.topUsed'),
            items: st.topUsed.map((x) => ({ id: x.morphemeId, label: x.form, n: x.n })),
            onpick: (id) => {
              mode = 'entries'
              reveal(id)
            }
          },
          {
            title: t('stats.morph.unusedList'),
            items: st.unused.slice(0, 60).map((x) => ({ id: x.id, label: x.form, n: 0 })),
            onpick: (id) => {
              mode = 'entries'
              reveal(id)
            }
          }
        ]}
      />
    </div>
  {:else if !project.morphemes.some((m) => !langId || m.languageId === langId)}
    <p class="muted">{t('morphemes.empty')}</p>
    {#if showSearchCreate}{@render searchCreate()}{/if}
  {:else}
    {#if hasFilters(filters)}
      <div class="row small muted">
        <button type="button" class="btn ghost sm" data-clear-filters onclick={clearFilters}
          ><FilterX size={14} />{t('table.clearFilters')}</button
        >
      </div>
    {/if}
    {#if multiIds.length > 1}
      <div class="row bulk" data-morpheme-selection>
        <span class="small">{t('lexicon.selectedN', { n: multiIds.length })}</span>
        <RecordClipboardTools
          {project}
          kind="morpheme"
          ids={clipboardIds}
          targetLanguageId={langId}
          listen={false}
          onpasted={(ids) => {
            multiIds = ids
            selectedId = ids[0] ?? null
          }}
        />

        <button class="btn ghost sm" onclick={clearBulkSelection}>{t('lexicon.clearSel')}</button>

        <Menu label={t('common.tags')}>
          <div class="bulk-tag-editor" data-morpheme-bulk-tags>
            <span class="small muted">{t('morphemeColors.bulkHint')}</span>
            <TagInput
              tags={[...bulkTags]}
              suggestions={allTags}
              colorOf={tagColor}
              oncolor={changeTagColor}
              readOnly={projectState.readOnly}
              onchange={changeBulkTags}
            />
          </div>
        </Menu>

        <button
          class="btn ghost sm danger"
          disabled={projectState.readOnly}
          onclick={removeSelected}><Trash2 size={14} />{t('common.delete')}</button
        >
      </div>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (滚动表格用一个稳定的焦点接收上下键) -->
    <div
      class="table-wrap"
      data-multiselect-active={multiIds.length > 1}
      use:navScroll={'morphemes'}
      tabindex="0"
      role="region"
      aria-label={t('nav.morphemes')}
      aria-keyshortcuts={shortcutAria('recordPrev', 'recordNext')}
      use:recordRowKeys={{
        section: 'morphemes',
        items: list,
        selected: selectedId,
        select: (id) => {
          multiIds = []
          anchorId = id
          selectedId = id
        },
        ensure: (index) => lz.ensure(index + 1)
      }}
    >
      <table class="tbl">
        <thead>
          <tr>
            <th class="order">
              <button
                class="btn ghost icon sm"
                class:active={customOrder}
                title={t('table.customOrder')}
                onclick={() => (customOrder = !customOrder)}><ListOrdered size={14} /></button
              >
            </th>
            {#each [['form', t('morphemes.form')], ['type', t('morphemes.type')], ['gloss', t('morphemes.gloss')], ['meaning', t('morphemes.meaning')]] as [key, label] (key)}
              <th>
                <ColHead
                  {label}
                  sort={sortKey === key ? sortDir : null}
                  onsort={() => cycleSort(key)}
                  options={filterable(key) ? filterOptions(key) : undefined}
                  selected={colFilters[key] ?? null}
                  onfilter={(sel) => setFilter(key, sel)}
                />
              </th>
            {/each}
            {#if !langId}
              <th>
                <ColHead
                  label={t('nav.languages')}
                  sort={sortKey === 'language' ? sortDir : null}
                  onsort={() => cycleSort('language')}
                  options={filterOptions('language')}
                  selected={colFilters.language ?? null}
                  onfilter={(sel) => setFilter('language', sel)}
                />
              </th>
            {/if}
            <th>
              <ColHead
                label={t('common.tags')}
                sort={sortKey === 'tags' ? sortDir : null}
                onsort={() => cycleSort('tags')}
                options={filterOptions('tags')}
                selected={colFilters.tags ?? null}
                onfilter={(sel) => setFilter('tags', sel)}
              />
            </th>
          </tr>
        </thead>
        <tbody>
          {#each list.slice(0, lz.shown) as m, index (m.id)}
            <tr
              data-id={m.id}
              use:deletable={{
                identity: m.id,
                actions: [
                  ...clipboardActions,
                  ...(multiIds.length > 1 && multiIds.includes(m.id) ? selectionActions : [])
                ],
                selected: multiIds.length ? multiIds.includes(m.id) : selectedId === m.id,
                select: () => {
                  if (!multiIds.includes(m.id)) multiIds = []
                  selectedId = m.id
                },
                remove: () => {
                  if (multiIds.includes(m.id) && multiIds.length > 1) removeSelected()
                  else remove(m)
                }
              }}
              class:sel={multiIds.length ? multiIds.includes(m.id) : selectedId === m.id}
              class:flash={flashId === m.id}
              onclick={(e) => rowClick(e, m, index)}
              ondblclick={(e) => editRow(e, m.id)}
            >
              <td class="mv">
                {#if sort === 'custom'}
                  <button
                    class="btn ghost icon sm"
                    title={t('lexicon.moveUp')}
                    onclick={(e) => {
                      e.stopPropagation()
                      move(m, -1)
                    }}><ChevronUp size={12} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('lexicon.moveDown')}
                    onclick={(e) => {
                      e.stopPropagation()
                      move(m, 1)
                    }}><ChevronDown size={12} /></button
                  >
                {/if}
              </td>
              <td class="data form"
                >{m.form}{#if m.type === 'circumfix' && m.form2}…{m.form2}{/if}</td
              >
              <td
                ><span
                  class="badge"
                  data-morpheme-type={m.type}
                  style={badgeColorStyle(project.settings.morphemeTypeColors?.[m.type])}
                  >{t(`morphemes.types.${m.type}`)}</span
                ></td
              >
              <td class="mono">{m.gloss}</td>
              <td class="meaning">{pickText(m.meaning, glossLangs)}</td>
              {#if !langId}<td class="small muted">{langName(m.languageId)}</td>{/if}
              <td class="tags-cell"
                >{#each m.tags as tg (tg)}<span
                    class="badge"
                    data-morpheme-tag={tg}
                    style={badgeColorStyle(tagColor(tg))}>{tg}</span
                  >{/each}</td
              >
            </tr>
          {:else}
            <tr class="empty"><td colspan="99" class="muted">{t('table.noMatch')}</td></tr>
          {/each}
          {#if showSearchCreate}
            <tr class="empty"><td colspan="99">{@render searchCreate()}</td></tr>
          {/if}
        </tbody>
      </table>
      {#if list.length > lz.shown}<div class="more-mark" use:lazyMore={lz}></div>{/if}
    </div>
  {/if}
</div>

{#if selected && !editMode && mode !== 'csv'}
  {@const m = selected}
  <Portal>
    <div class="row card-actions">
      <button class="btn ghost sm" onclick={() => (editMode = true)}
        ><Pencil size={14} />{t('lexicon.modeEdit')}</button
      >
    </div>
    <MorphemeCard morpheme={m} {project} onselect={(id) => ui.jump('lexicon', 'lexeme', id)} />
  </Portal>
{/if}

{#if selected && editMode && mode !== 'csv'}
  {@const m = selected}
  <Portal>
    <div class="row card-actions">
      <button class="btn ghost sm" onclick={() => (editMode = false)}
        ><Eye size={14} />{t('lexicon.modeView')}</button
      >
    </div>
    <div class="field">
      <label for="m-form">{t('morphemes.form')}</label>
      <input
        id="m-form"
        class="input data"
        bind:value={m.form}
        oninput={() => projectState.touch()}
      />
    </div>
    <div class="row two">
      <div class="field grow">
        <label for="m-type">{t('morphemes.type')}</label>
        <div class="row type-color">
          <select
            id="m-type"
            class="select"
            bind:value={m.type}
            onchange={() => projectState.touch()}
          >
            {#each MORPHEME_TYPES as mt (mt)}<option value={mt}>{t(`morphemes.types.${mt}`)}</option
              >{/each}
          </select>
          <BadgeColorPicker
            value={project.settings.morphemeTypeColors?.[m.type]}
            label={t('badgeColors.morphemeType', { name: t(`morphemes.types.${m.type}`) })}
            dataKey={'morpheme-type-' + m.type}
            readOnly={projectState.readOnly}
            onchange={(color) => {
              if (
                projectState.project === project &&
                !projectState.readOnly &&
                setMorphemeTypeColor(project, m.type, color)
              )
                projectState.touch()
            }}
          />
        </div>
      </div>
      <div class="field grow">
        <label for="m-lang">{t('nav.languages')}</label>
        <select
          id="m-lang"
          class="select"
          bind:value={m.languageId}
          onchange={() => projectState.touch()}
        >
          {#each project.languages as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </div>
    </div>
    {#if m.type === 'circumfix' || m.type === 'infix' || m.type === 'pattern'}
      <div class="field">
        <label for="m-form2"
          >{t('morphemes.form2')} <HelpDot tip={t('morphemes.form2Hint')} /></label
        >
        <input
          id="m-form2"
          class="input data"
          bind:value={m.form2}
          oninput={() => projectState.touch()}
        />
      </div>
    {/if}
    <div class="field">
      <label for="m-gloss">{t('morphemes.gloss')}</label>
      <input
        id="m-gloss"
        class="input mono"
        bind:value={m.gloss}
        oninput={() => projectState.touch()}
      />
    </div>
    <div class="field">
      <span class="small muted">{t('morphemes.meaning')}</span>
      <LocalizedInput bind:value={m.meaning} onchange={() => projectState.touch()} />
    </div>
    <div class="field">
      <div class="row allomorph-head">
        <span class="small muted"
          >{t('morphemes.allomorphs')}<HelpDot tip={t('morphemes.environmentHint')} /></span
        >
        <button
          class="btn ghost sm"
          disabled={projectState.readOnly}
          data-add-allomorph
          onclick={() => {
            m.allomorphs.push({ form: '', environment: '' })
            projectState.touch()
          }}><Plus size={14} />{t('morphemes.addAllomorph')}</button
        >
      </div>
      {#each m.allomorphs as a, i (i)}
        <div class="row allo">
          <input
            class="input data"
            bind:value={a.form}
            placeholder={t('morphemes.form')}
            oninput={() => projectState.touch()}
          />
          <input
            class="input data"
            bind:value={a.environment}
            placeholder={t('morphemes.environment')}
            oninput={() => projectState.touch()}
          />
          <button
            class="btn ghost icon sm"
            onclick={() => {
              m.allomorphs.splice(i, 1)
              projectState.touch()
            }}><X size={14} /></button
          >
        </div>
        <label class="row allo-context">
          <span class="small muted">{t('morphemes.environmentMatch')}</span>
          <select
            class="select"
            data-allo-match-by={i}
            disabled={projectState.readOnly}
            value={a.matchBy ?? 'both'}
            onchange={(event) => {
              const mode = event.currentTarget.value
              a.matchBy = mode === 'spelling' || mode === 'ipa' ? mode : 'both'
              projectState.touch()
            }}
          >
            <option value="spelling">{t('morphemes.environmentModes.spelling')}</option>
            <option value="ipa">{t('morphemes.environmentModes.ipa')}</option>
            <option value="both">{t('morphemes.environmentModes.both')}</option>
          </select>
        </label>
        {#if project.categories.length}
          <!-- 这一形只在哪些维度取值下用：选的是正在推导的那一格的取值，留空是不限 -->
          <div class="row allo-vals">
            {#if i === 0}
              <span class="small muted">{t('morphemes.alloValues')}</span><HelpDot
                tip={t('morphemes.alloValuesHint')}
              />
            {/if}
            <select
              class="select vpick match-mode"
              data-allo-match
              aria-label={t('morphemes.alloMatch')}
              value={a.valueMatch ?? 'all'}
              onchange={(e) => {
                if (e.currentTarget.value === 'any') a.valueMatch = 'any'
                else delete a.valueMatch
                projectState.touch()
              }}
            >
              <option value="all">{t('morphemes.alloAll')}</option>
              <option value="any">{t('morphemes.alloAny')}</option>
            </select>
            {#each a.values ?? [] as vid (vid)}
              <span class="badge val" title={valueTitle(vid)}
                >{valueName(vid)}<button
                  class="vx"
                  title={t('morphemes.alloValueRemove')}
                  onclick={() => dropAlloValue(a, vid)}><X size={11} /></button
                ></span
              >
            {/each}
            <select
              class="select vpick"
              value=""
              title={t('morphemes.alloValues')}
              onchange={(e) => {
                addAlloValue(a, (e.currentTarget as HTMLSelectElement).value)
                e.currentTarget.value = ''
              }}
            >
              <option value="">＋{t('morphemes.alloValuesAdd')}</option>
              {#each project.categories as c (c.id)}
                <optgroup label={pickText(c.name, glossLangs) || '?'}>
                  {#each c.values as v (v.id)}
                    <option value={v.id} disabled={(a.values ?? []).includes(v.id)}
                      >{pickText(v.name, glossLangs) || v.abbr || '?'}</option
                    >
                  {/each}
                </optgroup>
              {/each}
            </select>
          </div>
        {/if}
      {/each}
    </div>
    {#if project.categories.length}
      <div class="field">
        <span class="small muted">{t('lexicon.features')}</span>
        {#each project.categories as c (c.id)}
          <label class="row feat">
            <span class="grow small">{pickText(c.name, glossLangs)}</span>
            <select
              class="select"
              value={m.features[c.id] ?? ''}
              onchange={(e) => {
                const v = (e.currentTarget as HTMLSelectElement).value
                if (v) m.features[c.id] = v
                else delete m.features[c.id]
                projectState.touch()
              }}
            >
              <option value="">—</option>
              {#each c.values as v (v.id)}<option value={v.id}
                  >{pickText(v.name, glossLangs)}{v.abbr ? ` (${v.abbr})` : ''}</option
                >{/each}
            </select>
          </label>
        {/each}
      </div>
    {/if}
    <div class="field">
      <span class="small muted">{t('common.tags')}</span>
      <TagInput
        bind:tags={m.tags}
        suggestions={allTags}
        colorOf={tagColor}
        oncolor={changeTagColor}
        readOnly={projectState.readOnly}
        placeholder={t('lexicon.tagsPlaceholder')}
        onchange={tagsChanged}
      />
    </div>
    <StressSettingsEditor
      value={m.stress}
      posChoices={project.posList.map((p) => ({
        id: p.id,
        label: pickText(p.name, glossLangs) || p.abbr
      }))}
      onchange={(v) => {
        m.stress = v
        projectState.touch()
      }}
    />
    {#if project.languages.find((l) => l.id === m.languageId)}<MorphemeToneEditor
        language={project.languages.find((l) => l.id === m.languageId)!}
        value={m.tone}
        disabled={projectState.readOnly}
        onchange={(value) => {
          m.tone = value
          projectState.touch()
        }}
      />{/if}
    <div class="field">
      <div class="row">
        <span class="small muted">{t('lexicon.etymology')}</span><HelpDot key="etymology" />
      </div>
      <EtymologyEditor
        bind:etymology={m.etymology}
        {project}
        ownerId={m.id}
        languageId={m.languageId}
        ownerForm={m.form}
        {glossLangs}
        onchange={() => projectState.touch()}
      />
    </div>
    <div class="field">
      <label for="m-notes">{t('common.notes')}</label>
      <textarea
        id="m-notes"
        class="textarea"
        bind:value={m.notes}
        oninput={() => projectState.touch()}
      ></textarea>
    </div>
    <div class="field">
      <span class="small muted">{t('morphemes.usedBy')}</span>
      {#if usedBy.length === 0}
        <span class="small muted">{t('morphemes.unused')}</span>
      {:else}
        <div class="chips" use:fiveRows>
          {#each usedBy as l (l.id)}<span class="badge data">{l.lemma}</span>{/each}
        </div>
      {/if}
    </div>
    <button class="btn sm danger" onclick={() => remove(m)}
      ><Trash2 size={14} />{t('common.delete')}</button
    >
  </Portal>
{/if}

<style>
  .type-color .select {
    flex: 1;
    min-width: 0;
  }
  .bulk-tag-editor {
    inline-size: min(360px, 80vw);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  th.order {
    width: 34px;
    text-align: center;
  }
  th.order .btn.active {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  tr.flash td {
    animation: flash 1.8s ease-out;
  }
  @keyframes flash {
    0%,
    35% {
      background: color-mix(in srgb, var(--accent) 34%, transparent);
    }
    100% {
      background: transparent;
    }
  }
  .mv {
    width: 44px;
    white-space: nowrap;
  }
  .page {
    padding: 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100%;
  }
  .page-head {
    gap: 8px;
    flex-wrap: wrap;
  }
  .table-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .tbl {
    border-collapse: collapse;
    width: 100%;
    font-size: 13px;
  }
  .tbl th {
    position: sticky;
    top: 0;
    background: var(--bg);
    text-align: start;
    font-weight: 600;
    color: var(--text-2);
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
  }
  .tbl td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  .tbl tbody tr {
    cursor: pointer;
  }
  .tbl tbody tr:hover {
    background: var(--bg-hover);
  }
  .tbl tbody tr.sel {
    background: var(--accent-soft);
  }
  .form {
    font-weight: 500;
  }
  .meaning {
    max-width: 360px;
  }
  .mono {
    font-family: var(--font-mono);
    font-size: 12px;
  }
  .tags-cell {
    white-space: nowrap;
  }
  .tags-cell > :global(.badge) {
    margin-inline-end: 3px;
  }
  .card-actions {
    gap: 6px;
    margin-bottom: 10px;
  }
  .two {
    gap: 10px;
    align-items: flex-start;
  }
  .allo {
    gap: 6px;
    margin-bottom: 4px;
  }
  /** 异体形下面那一行：取值小方块 + 挑取值的下拉，挤不下就折行 */
  .allo-context {
    flex-wrap: wrap;
    gap: 4px 8px;
    margin-block: 3px 6px;
  }
  .allo-context .select {
    flex: 1 1 130px;
    min-inline-size: 0;
    max-inline-size: 100%;
    padding-block: 4px;
  }
  .allo-vals {
    gap: 4px;
    flex-wrap: wrap;
    margin: -1px 0 6px;
  }
  .allo-vals .badge.val {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding-inline-end: 2px;
  }
  .allo-vals .vx {
    display: inline-flex;
    align-items: center;
    border: 0;
    background: none;
    padding: 0 1px;
    color: inherit;
    opacity: 0.6;
    cursor: pointer;
  }
  .allo-vals .vx:hover {
    opacity: 1;
  }
  .allo-vals .vpick {
    width: auto;
    max-width: min(150px, 100%);
    padding-block: 2px;
    padding-inline: 6px 24px;
    background-position: right 6px center;
    font-size: 12px;
    color: var(--text-3);
  }
  .allo-vals .match-mode {
    flex: 0 0 auto;
    max-width: 100%;
  }
  .feat {
    gap: 8px;
    margin: 3px 0;
  }
  .feat .select {
    width: 180px;
    padding-top: 3px;
    padding-bottom: 3px;
  }
  .allomorph-head {
    justify-content: space-between;
    gap: 4px;
    flex-wrap: wrap;
  }
  .allomorph-head > span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .allomorph-head .btn {
    margin-inline-start: auto;
    white-space: normal;
    text-align: end;
  }
  .allomorph-head .btn :global(svg) {
    flex: none;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .more-mark {
    height: 1px;
  }
</style>
