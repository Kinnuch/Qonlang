<script lang="ts">
  import { mappingRuleSource } from '$lib/engine/sca'
  import { phonemeMappingBlock } from '$lib/core/pronounce'
  import { onDestroy, tick } from 'svelte'
  import { canonicalG, gEquivalent } from '$lib/ipa/equivalence'
  import { deletable } from '$lib/ui/deletable'
  import { ruleMsg } from '$lib/ui/engineText'
  import { navScroll } from '$lib/ui/navScroll'
  import { sectionCollapsed } from '$lib/ui/section.svelte'
  import SectionHead from '$lib/ui/SectionHead.svelte'
  import type { PageView } from '$lib/state/ui.svelte'
  import { matchQuery, parseQuery } from '$lib/core/query'
  import { SEARCH_FIELDS } from '$lib/core/searchFields'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import { newId, createLexeme, createOrthography } from '$lib/core/factory'
  import type {
    Id,
    Lexeme,
    Orthography,
    Phoneme,
    PhonemeClass,
    SoundFeature,
    OrthographyPhonemeRule,
    StressPosition,
    Project,
    Language
  } from '$lib/core/model'
  import {
    PULMONIC,
    PLACES,
    MANNERS,
    VOWELS,
    HEIGHTS,
    BACKNESS,
    OTHER_PULMONIC,
    NON_PULMONIC,
    OTHER_VOWELS,
    symbolInfo
  } from '$lib/ipa/data'
  import PhonemeNameField from '$lib/ui/PhonemeNameField.svelte'
  import { phonemeLabels } from '$lib/ipa/phonemeLabels'
  import PhonemeFeatureValue from '$lib/ui/PhonemeFeatureValue.svelte'
  import { dimensionKey, dimensionLabel, featureLabel } from '$lib/ipa/featureLabels'
  import { inferFeatures, reinferFeatures } from '$lib/ipa/features'
  import {
    groupOf,
    inventoryGroups,
    moveInventoryPhoneme,
    type InventoryGroup
  } from '$lib/core/phonemeInventory'
  import { consonantCellPossible, emptyConsonantSymbol, consonantName } from '$lib/ipa/data'
  import {
    analyzeWord,
    classSyllableTemplate,
    checkWord,
    languageParseOptions,
    phonemeFeatures,
    type Violation
  } from '$lib/engine/phon'
  import { parseRuleText, mapRuleWords, type RuleProgram, type WordStress } from '$lib/engine/sca'
  import { MIN_LEXICON } from '$lib/engine/phon/wordgen'
  import {
    generationNotation,
    generationLists,
    prepareGenerationAnalysis,
    generationInventory,
    setGenerationNotation,
    generationInput,
    hasLegacyReverse,
    type GeneratedCandidate,
    type GenerationNotation
  } from '$lib/core/wordGeneration'
  import { generateInBackground, type GenerationTask } from '$lib/core/generationBackground'
  import {
    customStressProgram,
    deriveAll,
    ipaUnits,
    orthographyRunner,
    spellToIpa,
    stressWord,
    transcribe
  } from '$lib/core/pronounce'
  import {
    syncPhonemeRules,
    phonemeRules,
    hasPhonemeRules,
    suggestedPhonemeRules,
    editPhonemeRule,
    resetPhonemeRule,
    duplicatePhonemeRules,
    preparePhonemeMapping,
    orthographyInput,
    orthographyIgnoresCase,
    type OrthographyDirection
  } from '$lib/core/phonemeSpelling'
  import Portal from '$lib/ui/Portal.svelte'
  import RuleList from '$lib/ui/RuleList.svelte'
  import DefinitionKindPicker from '$lib/ui/DefinitionKindPicker.svelte'
  import SoundFeatureFields from '$lib/ui/SoundFeatureFields.svelte'
  import { soundFeatureMembers, validSoundFeatureName } from '$lib/core/soundFeatures'
  import RuleEditor from '$lib/ui/RuleEditor.svelte'
  import StressRuleEditor from '$lib/ui/StressRuleEditor.svelte'
  import StressText from '$lib/ui/StressText.svelte'
  import StressSymbolsEditor from '$lib/ui/StressSymbolsEditor.svelte'
  import SyllableClustersEditor from '$lib/ui/SyllableClustersEditor.svelte'
  import PitchPatternsEditor from '$lib/ui/PitchPatternsEditor.svelte'
  import ToneFlowEditor from '$lib/ui/ToneFlowEditor.svelte'
  import PitchContour from '$lib/ui/PitchContour.svelte'
  import { stressSymbols } from '$lib/core/stressSymbols'
  import { lexemeStress } from '$lib/core/stressInfo'
  import Hint from '$lib/ui/Hint.svelte'
  import {
    Plus,
    Trash2,
    X,
    Wand2,
    RefreshCw,
    Copy,
    List,
    Code,
    Check,
    Pencil
  } from '@lucide/svelte'
  import GuideLink from '$lib/ui/GuideLink.svelte'
  import HelpDot from '$lib/ui/HelpDot.svelte'
  import { sortable } from '$lib/ui/sortable.svelte'
  import { moveItem } from '$lib/core/move'

  let { inspectorTitle = $bindable('') }: { inspectorTitle?: string } = $props()

  const project = $derived(projectState.project!)
  const lang = $derived(
    projectState.currentLanguage ??
      project.languages.find((l) => l.id === project.settings.defaultLanguageId) ??
      project.languages[0] ??
      null
  )

  type Tab = 'phonemes' | 'classes' | 'orthography' | 'syllable' | 'phonotactics'
  const TABS: Tab[] = ['phonemes', 'classes', 'orthography', 'syllable', 'phonotactics']
  /** 回到这一页时接着用上次的子页、选中项和各处的测试输入；换了语言就不恢复选中与滚动 */
  const memo = ui.memo<{
    lang: Id | null
    tab: Tab
    selectedPhoneme: Id | null
    selectedOrtho: Id | null
    orthoDir: 'toIpa' | 'fromIpa'
    orthoView: 'list' | 'source'
    orthoTest: string
    syllTest: string
    syllInput: 'spelling' | 'ipa'
    queryDim: string
    queryVal: string
    genCount: number
    genMin: number
    genMax: number
    genLearn: boolean
    legacyOrthoId: Id | null
    legacyTest: string
  }>('phonology')
  const sameLang = memo.lang === projectState.currentLanguageId
  let tab = $state<Tab>(memo.tab ?? 'phonemes')
  // 「返回」用：报上当前位置，返回时原样恢复
  $effect(() =>
    ui.reportView('phonology', () => ({
      kind: 'phonology',
      lang: projectState.currentLanguageId,
      tab,
      phoneme: selectedPhoneme,
      ortho: selectedOrtho
    }))
  )
  $effect(() => {
    const r = ui.takeRestore('phonology')
    if (!r) return
    const v: PageView = r.view ?? {}
    if (v.tab) tab = v.tab as Tab
    selectedPhoneme = v.phoneme ?? null
    selectedOrtho = v.ortho ?? null
    ui.restoreScroll('phonology', r.scroll)
  })
  let selectedPhoneme = $state<Id | null>(sameLang ? (memo.selectedPhoneme ?? null) : null)
  let selectedOrtho = $state<Id | null>(sameLang ? (memo.selectedOrtho ?? null) : null)
  $effect(() => {
    const phonemeId = ui.takePending('phoneme')
    if (phonemeId) {
      tab = 'phonemes'
      selectedPhoneme = phonemeId
      ui.search = ''
    }
    const orthoId = ui.takePending('orthography')
    if (orthoId) {
      tab = 'orthography'
      selectedOrtho = orthoId
      ui.search = ''
    }
  })
  let manualSymbol = $state('')
  let newDimension = $state('')

  const phoneme = $derived(lang?.phonemes.find((p) => p.id === selectedPhoneme) ?? null)
  const ortho = $derived(
    lang?.orthographies.find((o) => o.id === selectedOrtho) ??
      lang?.orthographies.find((o) => o.isPrimary) ??
      lang?.orthographies[0] ??
      null
  )
  const inventory = $derived(new Set(lang?.phonemes.map((p) => canonicalG(p.symbol)) ?? []))
  /** 顶栏搜索：音位按符号 / 名称 / 特征 / 备注，音类按名称与成员 */
  const pq = $derived(parseQuery(ui.search, SEARCH_FIELDS.phonology))
  const phonemeHit = (p: (typeof lang.phonemes)[number]): boolean =>
    matchQuery(pq, (f) => {
      const feats = Object.entries(p.features).flatMap(([key, value]) => [
        key,
        value,
        dimensionLabel(key),
        featureLabel(key, value)
      ])
      if (f === 'symbol') return [p.symbol]
      const automatic = phonemeLabels(p.symbol)
      const names = [p.customName, automatic?.label, automatic?.english].filter(
        (x): x is string => !!x
      )
      if (f === 'name') return names
      if (f === 'feature') return feats
      if (f === 'note') return [p.notes]
      if (f === 'class') return []
      return [p.symbol, p.notes, ...feats, ...names]
    })
  const classHit = (c: { name: string; members: string[] }): boolean =>
    matchQuery(pq, (f) =>
      f === 'symbol' ? c.members : f === 'class' || f === null ? [c.name, ...c.members] : []
    )
  const dimensions = $derived([
    ...new Set(lang?.phonemes.flatMap((p) => Object.keys(p.features)) ?? [])
  ])
  // 拖放只认在本语言音位表中发起的操作。外部文本和其它窗口的拖动不会改动音位。
  const phonemeMime = 'application/x-qonlang-phoneme'
  let movingPhoneme = $state.raw<{ owner: Language; source: Phoneme } | null>(null)
  let hoveringGroup = $state<InventoryGroup | null>(null)
  let hoveringPhoneme = $state<Id | null>(null)
  function clearPhonemeDrag(): void {
    movingPhoneme = null
    hoveringGroup = null
    hoveringPhoneme = null
  }
  $effect(() => {
    if (
      movingPhoneme &&
      (projectState.readOnly || tab !== 'phonemes' || movingPhoneme.owner !== lang)
    )
      clearPhonemeDrag()
  })
  function movePhoneme(p: Phoneme, g: InventoryGroup, onto?: string): void {
    if (projectState.readOnly || !lang || !lang.phonemes.includes(p)) return
    const owner = lang
    projectState.transaction(() => {
      if (moveInventoryPhoneme(owner, p.id, g, onto)) {
        selectedPhoneme = p.id
        touch()
      }
    })
  }
  function startPhonemeDrag(e: DragEvent, p: Phoneme): void {
    if (!lang || projectState.readOnly || !e.dataTransfer) {
      e.preventDefault()
      return
    }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(phonemeMime, p.id)
    movingPhoneme = { owner: lang, source: p }
  }
  function overPhonemeGroup(e: DragEvent, g: InventoryGroup): void {
    const drag = movingPhoneme
    if (
      !drag ||
      drag.owner !== lang ||
      projectState.readOnly ||
      !e.dataTransfer?.types.includes(phonemeMime)
    )
      return
    const id =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>('[data-inventory-id]')?.dataset.inventoryId
        : undefined
    if (groupOf(drag.source) === g && (!id || id === drag.source.id)) {
      hoveringGroup = null
      hoveringPhoneme = null
      return
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    hoveringGroup = g
    hoveringPhoneme = id ?? null
  }
  function dropPhoneme(e: DragEvent, g: InventoryGroup): void {
    const drag = movingPhoneme
    clearPhonemeDrag()
    if (
      !drag ||
      drag.owner !== lang ||
      projectState.readOnly ||
      e.dataTransfer?.getData(phonemeMime) !== drag.source.id
    )
      return
    e.preventDefault()
    const id =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>('[data-inventory-id]')?.dataset.inventoryId
        : undefined
    movePhoneme(drag.source, g, id)
  }
  // 造词的音节范围默认取自语言设置
  $effect(() => {
    if (lang) {
      genMin = generationLists(lang).minSyllables || 1
      genMax = generationLists(lang).maxSyllables || 3
    }
  })

  $effect(() => {
    inspectorTitle =
      tab === 'phonemes' && phoneme
        ? phoneme.symbol
        : tab === 'orthography' && ortho
          ? ortho.name
          : t('nav.phonology')
  })

  function touch(): void {
    projectState.touch()
  }

  // ───── 音位 ─────
  const consonantSlotIndex = $derived.by(() => {
    const result = new Map<string, Phoneme>()
    for (const p of lang?.phonemes ?? []) {
      const f = phonemeFeatures(p)
      if (f.type === 'consonant' && f.manner && f.place && f.voice) {
        const key = `${f.manner}:${f.place}:${f.voice}`
        if (!result.has(key)) result.set(key, p)
      }
    }
    return result
  })
  function addPhoneme(symbol: string, features?: Record<string, string>): Phoneme | null {
    if (!lang || projectState.readOnly || !symbol.trim()) return null
    const s = symbol.trim()
    if (inventory.has(canonicalG(s)))
      return (
        lang.phonemes.find((p) => p.symbol === s) ??
        lang.phonemes.find((p) => gEquivalent(p.symbol, s)) ??
        null
      )
    const p: Phoneme = {
      id: newId(),
      symbol: s,
      features: features ?? inferFeatures(s),
      graphemes: {},
      notes: ''
    }
    lang.phonemes.push(p)
    touch()
    return p
  }
  function togglePhoneme(symbol: string): void {
    if (!lang) return
    const existing =
      lang.phonemes.find((p) => p.symbol === symbol) ??
      lang.phonemes.find((p) => gEquivalent(p.symbol, symbol))
    if (existing) removePhoneme(existing)
    else selectedPhoneme = addPhoneme(symbol)?.id ?? null
  }
  async function addEmptyConsonant(manner: number, place: number, voiced: boolean): Promise<void> {
    if (!lang || projectState.readOnly || !consonantCellPossible(manner, place, voiced)) return
    const owner = lang,
      source = project
    let symbol = emptyConsonantSymbol(manner, place, voiced)
    if (!symbol) symbol = (await ui.prompt(t('ipaSlots.enter'), ''))?.trim() ?? ''
    if (!symbol || lang !== owner || projectState.project !== source || projectState.readOnly)
      return
    const phoneme = addPhoneme(symbol, {
      ...inferFeatures(symbol),
      type: 'consonant',
      voice: voiced ? 'voiced' : 'voiceless',
      place: PLACES[place].en,
      manner: MANNERS[manner].en,
      syllabic: 'no',
      ...(MANNERS[manner].en.includes('lateral') ? { lateral: 'yes' } : {})
    })
    selectedPhoneme = phoneme?.id ?? null
  }
  function removePhoneme(p: Phoneme): void {
    if (!lang) return
    const target = lang
    const targetProject = projectState.project
    const idx = target.phonemes.indexOf(p)
    if (idx < 0) return
    const snap = $state.snapshot(p) as Phoneme
    const ruleSnapshots = target.orthographies.map((o) => ({
      id: o.id,
      rules: o.phonemeRules ? $state.snapshot(o.phonemeRules) : null
    }))
    target.phonemes.splice(idx, 1)
    for (const o of target.orthographies) syncPhonemeRules(target, o)
    if (selectedPhoneme === p.id) selectedPhoneme = null
    touch()
    ui.toast(t('phonology.removedPhoneme', { s: snap.symbol }), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (projectState.project !== targetProject) return
          target.phonemes.splice(Math.min(idx, target.phonemes.length), 0, snap)
          for (const o of target.orthographies) {
            const saved = ruleSnapshots.find((x) => x.id === o.id)?.rules
            if (!saved || !o.phonemeRules) continue
            for (const dir of ['toIpa', 'fromIpa'] as const) {
              const restored = [
                ...phonemeRules(o, dir),
                ...saved[dir].filter((row) => row.phonemeId === snap.id)
              ]
              const order = new Map(target.phonemes.map((ph, i) => [ph.id, i]))
              o.phonemeRules[dir] = restored.sort(
                (a, b) =>
                  (order.get(a.phonemeId) ?? 0) - (order.get(b.phonemeId) ?? 0) ||
                  a.variant - b.variant
              )
            }
          }
          touch()
        }
      }
    })
  }
  function addManual(): void {
    if (projectState.readOnly) return
    const p = addPhoneme(manualSymbol)
    if (p) selectedPhoneme = p.id
    manualSymbol = ''
  }
  function addDimension(): void {
    if (projectState.readOnly || !phoneme || !newDimension.trim()) return
    const key = dimensionKey(newDimension.trim())
    if (key in phoneme.features) return
    phoneme.features[key] = ''
    newDimension = ''
    touch()
  }
  const valuesFor = (dim: string): string[] => [
    ...new Set(lang?.phonemes.map((p) => p.features[dim]).filter(Boolean) ?? [])
  ]
  function setPhonemeSymbol(p: Phoneme, value: string): void {
    if (!lang || projectState.readOnly) return
    p.symbol = value
    for (const o of lang.orthographies) syncPhonemeRules(lang, o)
    touch()
  }
  function setGrapheme(p: Phoneme, ortho: Orthography, value: string): void {
    if (!lang || projectState.readOnly) return
    p.graphemes[ortho.id] = value
    syncPhonemeRules(lang, ortho, { initialize: true, activatePhonemeId: p.id })
    touch()
  }

  // ───── 音类 ─────
  let queryDim = $state(memo.queryDim ?? '')
  let queryVal = $state(memo.queryVal ?? '')
  /** 表单只改副本；完成后才写入工程，取消和切换语言均不留下半成品。 */
  let classEditor = $state<{
    value: PhonemeClass
    members: string
    isNew: boolean
    language: Id
  } | null>(null)
  let classEditorProject: typeof projectState.project = null
  let definitionButton = $state<HTMLButtonElement>()
  let definitionChoice = $state(false)
  let featureEditor = $state<{
    value: SoundFeature
    members: string
    isNew: boolean
    language: Id
  } | null>(null)
  let featureEditorProject: typeof projectState.project = null
  const definitionEditing = $derived(!!classEditor || !!featureEditor || definitionChoice)
  $effect(() => {
    if (
      featureEditor &&
      (projectState.project !== featureEditorProject ||
        lang?.id !== featureEditor.language ||
        projectState.readOnly ||
        tab !== 'classes')
    )
      featureEditor = null
    if (tab !== 'classes' || projectState.readOnly) definitionChoice = false
  })
  $effect(() => {
    if (
      classEditor &&
      (projectState.project !== classEditorProject ||
        lang?.id !== classEditor.language ||
        projectState.readOnly ||
        tab !== 'classes')
    )
      classEditor = null
  })
  function classMembersText(c: PhonemeClass): string {
    return c.members.some((m) => Array.from(m).length > 1)
      ? c.members.join(' ')
      : c.members.join('')
  }
  function classEditorFocus(node: HTMLFormElement): { destroy(): void } {
    const keydown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      classEditor = null
    }
    node.addEventListener('keydown', keydown)
    queueMicrotask(() => {
      node.querySelector<HTMLInputElement>('[data-class-name]')?.focus({ preventScroll: true })
      node.scrollIntoView({ block: 'nearest' })
    })
    return { destroy: () => node.removeEventListener('keydown', keydown) }
  }
  function setClassMembers(text: string): void {
    if (!classEditor) return
    const v = text.trim()
    classEditor.members = text
    classEditor.value.members = /[\s,]/.test(v) ? v.split(/[\s,]+/).filter(Boolean) : Array.from(v)
    classEditor.value.featureQuery = null
  }
  function membersFromQuery(q: Record<string, string>): string[] {
    return (lang?.phonemes ?? [])
      .filter((p) => Object.entries(q).every(([k, v]) => p.features[k] === v))
      .map((p) => p.symbol)
  }
  function addClass(
    name = '',
    members: string[] = [],
    featureQuery: Record<string, string> | null = null
  ): void {
    if (!lang || projectState.readOnly) return
    lang.classes.push({ id: newId(), name, members, featureQuery })
    touch()
  }
  function editClass(c?: PhonemeClass): void {
    if (!lang || projectState.readOnly || classEditor || featureEditor) return
    definitionChoice = false
    const value: PhonemeClass = c
      ? $state.snapshot(c)
      : { id: newId(), name: '', members: [], featureQuery: null }
    classEditorProject = projectState.project
    classEditor = { value, members: classMembersText(value), isNew: !c, language: lang.id }
  }
  function saveClass(): void {
    const editor = classEditor
    if (
      !editor ||
      !lang ||
      projectState.readOnly ||
      classEditorProject !== projectState.project ||
      editor.language !== lang.id ||
      !editor.value.name.trim()
    )
      return
    const value = $state.snapshot(editor.value)
    value.name = value.name.trim()
    if (editor.isNew) lang.classes.push(value)
    else {
      const index = lang.classes.findIndex((c) => c.id === value.id)
      if (index < 0) {
        classEditor = null
        return
      }
      lang.classes[index] = value
    }
    classEditor = null
    touch()
  }
  function removeClass(c: PhonemeClass): void {
    if (!lang || projectState.readOnly) return
    const target = lang,
      targetProject = projectState.project,
      index = target.classes.findIndex((item) => item.id === c.id)
    if (index < 0) return
    const saved = $state.snapshot(c)
    target.classes.splice(index, 1)
    classEditor = null
    touch()
    ui.toast(t('phonology.removedClass', { name: saved.name || '∅' }), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (
            projectState.project !== targetProject ||
            projectState.readOnly ||
            !targetProject?.languages.includes(target) ||
            target.classes.some((item) => item.id === saved.id)
          )
            return
          target.classes.splice(Math.min(index, target.classes.length), 0, saved)
          touch()
        }
      }
    })
  }
  function addQueryToClass(c: PhonemeClass): void {
    if (!queryDim || !queryVal) return
    c.featureQuery = { ...(c.featureQuery ?? {}), [queryDim]: queryVal }
    c.members = membersFromQuery(c.featureQuery)
    if (classEditor) classEditor.members = classMembersText(c)
  }
  function refreshClass(c: PhonemeClass): void {
    if (!c.featureQuery) return
    c.members = membersFromQuery(c.featureQuery)
    if (classEditor) classEditor.members = classMembersText(c)
  }
  function quickClasses(): void {
    if (!lang || projectState.readOnly || definitionEditing) return
    if (!lang.classes.some((c) => c.name === 'C'))
      addClass('C', membersFromQuery({ type: 'consonant' }), { type: 'consonant' })
    if (!lang.classes.some((c) => c.name === 'V'))
      addClass('V', membersFromQuery({ type: 'vowel' }), { type: 'vowel' })
  }
  function editFeature(feature?: SoundFeature): void {
    if (!lang || projectState.readOnly || classEditor || featureEditor) return
    definitionChoice = false
    featureEditorProject = projectState.project
    const value: SoundFeature = feature
      ? $state.snapshot(feature)
      : { id: newId(), name: '', sign: '+', members: [] }
    featureEditor = { value, members: value.members.join(' '), isNew: !feature, language: lang.id }
  }
  const duplicateFeature = $derived(
    !!featureEditor &&
      !!lang?.features?.some(
        (feature) =>
          feature.id !== featureEditor?.value.id &&
          feature.name === featureEditor?.value.name.trim() &&
          feature.sign === featureEditor?.value.sign
      )
  )
  function saveFeature(): void {
    const editor = featureEditor
    if (
      !editor ||
      !lang ||
      projectState.readOnly ||
      projectState.project !== featureEditorProject ||
      editor.language !== lang.id ||
      !validSoundFeatureName(editor.value.name.trim()) ||
      duplicateFeature
    )
      return
    const value = {
      ...$state.snapshot(editor.value),
      name: editor.value.name.trim(),
      members: soundFeatureMembers(editor.members)
    }
    if (editor.isNew) {
      if (!lang.features) lang.features = []
      // 缺数组的旧工程必须从响应式语言对象读回后再改，不能改 ??= 返回的原始数组。
      lang.features.push(value)
    } else {
      const index = lang.features?.findIndex((feature) => feature.id === value.id) ?? -1
      if (index < 0) return
      lang.features![index] = value
    }
    featureEditor = null
    touch()
  }
  function removeFeature(feature: SoundFeature): void {
    if (!lang || projectState.readOnly) return
    const target = lang,
      owner = projectState.project,
      index = target.features?.findIndex((item) => item.id === feature.id) ?? -1
    if (index < 0) return
    const saved = $state.snapshot(feature)
    target.features!.splice(index, 1)
    featureEditor = null
    touch()
    ui.toast(t('soundDefinitionScope.removedFeature', { name: `[${saved.sign}${saved.name}]` }), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (
            projectState.project !== owner ||
            projectState.readOnly ||
            !owner?.languages.includes(target) ||
            target.features?.some(
              (item) =>
                item.id === saved.id || (item.name === saved.name && item.sign === saved.sign)
            )
          )
            return
          if (!target.features) target.features = []
          target.features.splice(Math.min(index, target.features.length), 0, saved)
          touch()
        }
      }
    })
  }
  function featureEditorFocus(node: HTMLFormElement): { destroy(): void } {
    const keydown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      featureEditor = null
    }
    node.addEventListener('keydown', keydown)
    void tick().then(() =>
      node.querySelector<HTMLInputElement>('[data-feature-name]')?.focus({ preventScroll: true })
    )
    return { destroy: () => node.removeEventListener('keydown', keydown) }
  }

  // ───── 正字法 ─────
  let orthoDir = $state<OrthographyDirection>('toIpa')
  let orthographySelectedLine = $state<number | null>(null)
  let orthoView = $state<'list' | 'source'>(memo.orthoView ?? 'list')
  let orthoTest = $state(memo.orthoTest ?? '')
  let orthoProgram = $state<RuleProgram | null>(null)
  const spellingRows = $derived(lang && ortho ? suggestedPhonemeRules(lang, ortho, orthoDir) : [])
  const spellingManaged = $derived(ortho ? hasPhonemeRules(ortho, orthoDir) : false)
  const spellingDuplicates = $derived(
    ortho ? duplicatePhonemeRules(ortho, orthoDir) : new Set<string>()
  )
  function orthographyRuleText(): string {
    return mappingRuleSource(
      (orthoDir === 'toIpa' ? ortho?.rulesToIpa : ortho?.rulesFromIpa) ?? '',
      '@phonemes'
    )
  }
  function setOrthographyRuleText(text: string): void {
    if (!ortho) return
    if (orthoDir === 'toIpa') ortho.rulesToIpa = text
    else ortho.rulesFromIpa = text
  }
  const orthographySampleSource = $derived.by(() => {
    if (!ortho) return undefined
    const id = ortho.id,
      direction = orthoDir
    const mapping = orthoProgram?.steps.find((step) => step.kind === 'mapping')
    const afterMapping =
      !mapping || (orthographySelectedLine !== null && mapping.line < orthographySelectedLine)
    const convert = afterMapping
      ? preparePhonemeMapping(ortho, direction)
      : (text: string): string => text
    return (entry: Lexeme): string => {
      const raw =
        direction === 'toIpa'
          ? orthographyInput(ortho!, entry.lemma)
          : (entry.pronunciations?.[id]?.ipa ?? '')
      return mapRuleWords(raw, (word) => convert(word))
    }
  })
  const orthographySampleKey = $derived(
    ortho
      ? `${ortho.id}:${orthoDir}:${ortho.caseInsensitive}:${JSON.stringify(ortho.phonemeRules?.[orthoDir] ?? null)}`
      : ''
  )
  const orthographySampleOptions = $derived(
    orthoDir === 'toIpa' && lang && ortho
      ? { keepUnits: ipaUnits(lang), caseInsensitive: orthographyIgnoresCase(ortho) }
      : {}
  )
  function generateSpellingRules(): void {
    if (!lang || !ortho || projectState.readOnly) return
    if (syncPhonemeRules(lang, ortho, { initialize: true, activateAll: true })) touch()
  }
  function updateSpellingRule(
    o: Orthography,
    direction: OrthographyDirection,
    id: string,
    patch: Partial<Pick<OrthographyPhonemeRule, 'from' | 'to' | 'enabled'>>
  ): void {
    if (!lang || projectState.readOnly) return
    const fresh = !hasPhonemeRules(o, direction)
    editPhonemeRule(lang, o, direction, id, {
      ...patch,
      ...(fresh && patch.enabled === undefined ? { enabled: true } : {})
    })
    touch()
  }
  function resetSpellingRule(id: string): void {
    if (!lang || !ortho || projectState.readOnly) return
    resetPhonemeRule(lang, ortho, orthoDir, id)
    touch()
  }
  $effect(() => {
    if (!lang || !ortho) {
      orthoProgram = null
      return
    }
    const text =
      orthoView === 'list'
        ? orthographyRuleText()
        : orthoDir === 'toIpa'
          ? ortho.rulesToIpa
          : ortho.rulesFromIpa
    const opts = {
      ...languageParseOptions(lang, project),
      mappingBlock: phonemeMappingBlock(ortho, orthoDir),
      caseInsensitive: orthoDir === 'toIpa' && orthographyIgnoresCase(ortho)
    }
    if (tab === 'orthography' && orthoView === 'list') {
      orthoProgram = parseRuleText(text, opts)
      return
    }
    const id = setTimeout(() => {
      orthoProgram = parseRuleText(text, opts)
    }, 120)
    return () => clearTimeout(id)
  })
  const orthoResults = $derived.by(() => {
    if (!orthoProgram) return []
    const run = orthographyRunner(lang!, ortho!, orthoDir, {}, orthoProgram)
    return orthoTest
      .split(/[\s,，、]+/)
      .filter(Boolean)
      .map((w) => {
        // 转成音标时 θ 这类内部符号本来就是音标，不换回写法
        const r = run(w)
        return { w, out: r.output, stages: r.stages }
      })
  })
  function addOrtho(): void {
    if (!lang) return
    const o = createOrthography(t('phonology.newOrthography'), lang.orthographies.length === 0)
    lang.orthographies.push(o)
    selectedOrtho = o.id
    touch()
  }
  function removeOrtho(o: Orthography): void {
    if (!lang || lang.orthographies.length <= 1) return
    const index = lang.orthographies.indexOf(o)
    if (index < 0) return
    lang.orthographies.splice(index, 1)
    if (o.isPrimary && lang.orthographies[0]) lang.orthographies[0].isPrimary = true
    selectedOrtho = lang.orthographies[0]?.id ?? null
    touch()
  }
  function setPrimary(o: Orthography): void {
    if (!lang) return
    for (const x of lang.orthographies) x.isPrimary = x === o
    touch()
  }
  function rederive(): void {
    if (!lang) return
    const n = deriveAll(project, lang)
    touch()
    ui.toast(t('phonology.rederived', { n }))
  }

  // ───── 音节与韵律 ─────
  let syllTest = $state(memo.syllTest ?? '')
  /** 测试输入按拼写（先按基准正字法转成音标）还是直接按 IPA */
  let syllInput = $state<'spelling' | 'ipa'>(memo.syllInput ?? 'spelling')
  const primaryOrtho = $derived(lang?.orthographies.find((o) => o.isPrimary) ?? null)
  /** 划音节、标重音：选了自定义重音的先按重音规则标上（音标里已经带 ˈ 的不动） */
  const analyze = (ipa: string, word?: WordStress): string =>
    lang ? analyzeWord(lang, stressWord(lang, ipa, word, project), project).text : ipa
  const classTemplate = $derived(lang ? classSyllableTemplate(lang) : undefined)
  const syllResults = $derived.by(() => {
    if (!lang) return []
    return syllTest
      .split(/[\s,，、]+/)
      .filter(Boolean)
      .map((w) => {
        const ipa = syllInput === 'spelling' ? spellToIpa(lang!, primaryOrtho, w) : w
        const result = analyzeWord(lang!, stressWord(lang!, ipa, undefined, project), project)
        return { w, ipa, out: result.text, templateMatched: result.templateMatched }
      })
  })
  const sampleAnalyses = $derived.by(() => {
    if (!lang) return []
    return project.lexemes
      .filter((l) => l.languageId === lang!.id)
      .slice(0, 12)
      .map((l) => {
        const ipa = ipaOf(l, primaryOrtho ?? undefined)
        return { id: l.id, lemma: l.lemma, ipa, out: analyze(ipa, lexemeStress(project, l)) }
      })
  })
  const stressDiagnostics = $derived(
    lang ? (customStressProgram(lang, project)?.diagnostics ?? []) : []
  )
  const STRESS: StressPosition[] = [
    'initial',
    'second',
    'final',
    'penult',
    'antepenult',
    'weight',
    'manual',
    'custom'
  ]

  // ───── 配列与造词 ─────
  const genNotation = $derived(lang ? generationNotation(lang) : 'ipa')
  const pt = $derived(lang ? generationLists(lang) : null)
  function switchGenerationMode(mode: GenerationNotation): void {
    if (!lang || projectState.readOnly) return
    setGenerationNotation(lang, mode)
    generated = []
    violations = null
    touch()
  }
  const listText = (a: string[]): string => a.join(' ')
  const setList = (key: 'onsets' | 'nuclei' | 'codas' | 'illegal', text: string): void => {
    if (!lang) return
    generationLists(lang)[key] = text.split(/[\s,，、]+/).filter(Boolean)
    touch()
  }
  const weightsText = $derived(
    lang
      ? Object.entries(generationLists(lang).weights)
          .map(([k, v]) => `${k}=${v}`)
          .join(' ')
      : ''
  )
  function setWeights(text: string): void {
    if (!lang) return
    const w: Record<string, number> = {}
    for (const part of text.split(/\s+/).filter(Boolean)) {
      const [k, v] = part.split('=')
      if (k && v && !isNaN(Number(v))) w[k] = Number(v)
    }
    generationLists(lang).weights = w
    touch()
  }
  /** 按音位表填起首、音节核、尾音：空着的直接填，已经有内容的问过再重填，结果用提示条说清楚 */
  async function fillFromInventory(): Promise<void> {
    if (!lang) return
    const target = lang
    const next = generationInventory(target)
    const pt = generationLists(target)
    const keys = (['onsets', 'nuclei', 'codas'] as const).filter((k) => next[k].length)
    if (!keys.length) {
      ui.toast(t('phonology.fillNone'))
      return
    }
    const sameSet = (a: string[], b: string[]): boolean =>
      a.length === b.length && new Set([...a, ...b]).size === a.length
    const changed = keys.filter((k) => !sameSet(pt[k], next[k]))
    const names = (ks: readonly string[]): string =>
      ks.map((k) => t(`phonology.${k}`)).join(t('phonology.listSep'))
    const unknownNote = next.unknown.length
      ? t('phonology.fillUnknown', { list: next.unknown.join(' ') })
      : ''
    if (!changed.length) {
      ui.toast(t('phonology.fillSame') + unknownNote)
      return
    }
    const overwrite = changed.filter((k) => pt[k].length)
    if (
      overwrite.length &&
      !(await ui.confirm(
        t('phonology.refillTitle', { lists: names(overwrite) }),
        t(overwrite.length < changed.length ? 'phonology.refillBodyEmpty' : 'phonology.refillBody'),
        t('phonology.refillOk')
      ))
    )
      return
    for (const k of changed) pt[k] = [...next[k]]
    touch()
    const counts = changed
      .map((k) => t('phonology.fillCount', { list: t(`phonology.${k}`), n: next[k].length }))
      .join(t('phonology.listSep'))
    ui.toast(t('phonology.filled', { lists: counts }) + unknownNote, {
      timeout: next.unknown.length ? 8000 : 4000
    })
  }
  /**
   * 词条的读音：手标为不规则的照用；其余按主正字法现转一遍（存着的推导读音可能是改规则前的），
   * 没有转音标规则时用存着的，再不行按各音位的写法换，最后用词头。
   */
  function ipaOf(l: Lexeme, primary: Orthography | undefined): string {
    if (!lang) return l.lemma
    const stored = primary ? l.pronunciations[primary.id] : undefined
    if (stored?.irregular && stored.ipa) return stored.ipa
    return (
      (primary ? transcribe(lang, primary, l.lemma, lexemeStress(project, l)) : null) ||
      stored?.ipa ||
      (primary ? spellToIpa(lang, primary, l.lemma) : l.lemma)
    )
  }
  let violations = $state<{ lemma: string; ipa: string; v: Violation[] }[] | null>(null)
  function runCheck(): void {
    if (!lang) return
    const primary = lang.orthographies.find((o) => o.isPrimary)
    const out: { lemma: string; ipa: string; v: Violation[] }[] = []
    const prepared = prepareGenerationAnalysis(lang)
    for (const l of project.lexemes) {
      if (l.languageId !== lang.id) continue
      const ipa =
        genNotation === 'spelling'
          ? primary
            ? orthographyInput(primary, l.lemma)
            : l.lemma
          : ipaOf(l, primary)
      const a = prepared.analyze(ipa)
      const v = checkWord(a.segments, a.syllables, prepared.phonotactics, prepared.limits)
      if (v.length) out.push({ lemma: l.lemma, ipa: prepared.display(ipa), v })
    }
    violations = out
  }
  let genCount = $state(memo.genCount ?? 20)
  let genMin = $state(memo.genMin ?? 1)
  let genMax = $state(memo.genMax ?? 3)
  /** 造词时照着这门语言词库里已有的词学（词不够时不起作用） */
  let genLearn = $state(memo.genLearn ?? true)
  $effect(() => {
    Object.assign(memo, {
      lang: projectState.currentLanguageId,
      tab,
      selectedPhoneme,
      selectedOrtho,
      orthoDir,
      orthoView,
      orthoTest,
      syllTest,
      syllInput,
      queryDim,
      queryVal,
      genCount,
      genMin,
      genMax,
      genLearn,
      legacyOrthoId,
      legacyTest
    })
  })
  if (sameLang && !ui.restoring('phonology'))
    ui.restoreScroll('phonology', ui.lastScroll('phonology'))
  let generated = $state<{ ipa: string; spelt: string | null; like: string[] }[]>([])
  /** 这门语言词库里有词头的词条数：少于 MIN_LEXICON 个时不照着学 */
  const lexCount = $derived(
    lang ? project.lexemes.filter((l) => l.languageId === lang!.id && l.lemma.trim()).length : 0
  )
  interface GenerationOwner {
    project: Project
    language: Language
    revision: number
    count: number
    min: number
    max: number
    learn: boolean
  }
  let generationOwner = $state.raw<GenerationOwner | null>(null)
  let generating = $state(false)
  let generationNotice = $state<'cancelled' | 'changed' | 'failed' | null>(null)
  let generationTask: GenerationTask | null = null
  const currentGeneration = (owner: GenerationOwner): boolean =>
    owner.project === projectState.project &&
    owner.language === lang &&
    owner.revision === projectState.revision &&
    owner.count === genCount &&
    owner.min === genMin &&
    owner.max === genMax &&
    owner.learn === genLearn
  function cancelGeneration(notice: 'cancelled' | 'changed' | null = null): void {
    generationTask?.cancel()
    generationTask = null
    generating = false
    generationOwner = null
    generated = []
    generationNotice = notice
  }
  $effect(() => {
    if (generationOwner && !currentGeneration(generationOwner)) cancelGeneration('changed')
  })
  onDestroy(() => cancelGeneration())
  async function generate(): Promise<void> {
    if (!lang) return
    cancelGeneration()
    const owner: GenerationOwner = {
      project,
      language: lang,
      revision: projectState.revision,
      count: genCount,
      min: genMin,
      max: genMax,
      learn: genLearn
    }
    generationOwner = owner
    generating = true
    await tick()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    if (generationOwner !== owner || !currentGeneration(owner)) return
    try {
      const json = JSON.stringify(
        generationInput(owner.project, owner.language, {
          count: owner.count,
          minSyllables: owner.min,
          maxSyllables: owner.max,
          learn: owner.learn,
          seed: Date.now()
        })
      )
      const task = generateInBackground(json)
      generationTask = task
      const reply = await task.result
      if (
        !reply ||
        generationTask !== task ||
        generationOwner !== owner ||
        !currentGeneration(owner)
      )
        return
      generated = reply.candidates
      generating = false
      generationTask = null
    } catch {
      if (generationOwner === owner && currentGeneration(owner)) {
        generationTask = null
        generating = false
        generationOwner = null
        generationNotice = 'failed'
      }
    }
  }
  async function addGenerated(g: GeneratedCandidate): Promise<void> {
    if (!lang || projectState.readOnly) return
    const owner = generationOwner
    if (!owner || !currentGeneration(owner) || !generated.includes(g)) return
    const target = lang,
      session = project
    const lemma =
      g.spelt ?? (await ui.prompt(t('phonology.generatedLemmaPrompt', { ipa: g.ipa }), ''))?.trim()
    if (
      !lemma ||
      projectState.project !== session ||
      lang !== target ||
      projectState.readOnly ||
      generationOwner !== owner ||
      !currentGeneration(owner)
    )
      return
    if (project.lexemes.some((l) => l.languageId === target.id && gEquivalent(l.lemma, lemma))) {
      ui.toast(t('phonology.generatedDuplicate'))
      return
    }
    const l = createLexeme(target.id, lemma)
    const primary = target.orthographies.find((o) => o.isPrimary)
    if (primary) {
      const normal = transcribe(target, primary, lemma)
      l.pronunciations[primary.id] = { ipa: g.ipa, irregular: normal !== g.ipa }
    }
    project.lexemes.push(l)
    generated = generated.filter((x) => x !== g)
    touch()
    // 本批候选的手动加入只消耗这一项；其它编辑仍立即使整批结果失效。
    generationOwner = { ...owner, revision: projectState.revision }
    ui.toast(t('phonology.addedWord', { w: lemma }))
  }
  let legacyOrthoId = $state<Id | null>(memo.legacyOrthoId ?? null)
  let legacyTest = $state(memo.legacyTest ?? '')
  const legacyOrthos = $derived(lang?.orthographies.filter(hasLegacyReverse) ?? [])
  const legacyOrtho = $derived(
    legacyOrthos.find((o) => o.id === legacyOrthoId) ??
      legacyOrthos.find((o) => o.isPrimary) ??
      legacyOrthos[0] ??
      null
  )
  const legacyProgram = $derived(
    legacyOrtho && lang
      ? parseRuleText(legacyOrtho.rulesFromIpa, languageParseOptions(lang, project))
      : null
  )
  const legacyResults = $derived.by(() => {
    if (!lang || !legacyOrtho) return []
    const run = orthographyRunner(lang, legacyOrtho, 'fromIpa', {}, legacyProgram)
    return legacyTest
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => ({ word, out: run(word).output }))
  })
  async function copyGenerated(): Promise<void> {
    await navigator.clipboard.writeText(
      generated.map((g) => (g.spelt ? `${g.spelt}\t${g.ipa}` : g.ipa)).join('\n')
    )
    ui.toast(t('soundChanges.copied'))
  }

  const zh = $derived(i18n.locale.startsWith('zh'))
</script>

{#snippet chartCell(sym: string | null)}
  {#if sym}
    <button
      class="sym"
      class:in={inventory.has(canonicalG(sym))}
      title={symbolInfo(sym) ? (zh ? symbolInfo(sym)!.zh : symbolInfo(sym)!.en) : sym}
      onclick={() => togglePhoneme(sym)}>{sym}</button
    >
  {:else}
    <span class="ph"></span>
  {/if}
{/snippet}

{#snippet consonantSlot(sym: string | null, manner: number, place: number, voiced: boolean)}
  {@const custom = !sym
    ? consonantSlotIndex.get(
        `${MANNERS[manner].en}:${PLACES[place].en}:${voiced ? 'voiced' : 'voiceless'}`
      )
    : undefined}
  {#if sym}{@render chartCell(sym)}{:else if custom}<button
      class="sym in"
      data-consonant-added={`${manner}:${place}:${voiced ? 1 : 0}`}
      disabled={projectState.readOnly}
      title={custom.symbol}
      onclick={() => togglePhoneme(custom.symbol)}>{custom.symbol}</button
    >{:else if consonantCellPossible(manner, place, voiced)}{@const name = consonantName(
      manner,
      place,
      voiced
    )}<button
      class="sym empty-sym"
      data-consonant-empty={`${manner}:${place}:${voiced ? 1 : 0}`}
      disabled={projectState.readOnly}
      title={t('ipaSlots.add', { name: zh ? name.zh : name.en })}
      aria-label={t('ipaSlots.add', { name: zh ? name.zh : name.en })}
      onclick={() => addEmptyConsonant(manner, place, voiced)}
      ><span aria-hidden="true">+</span></button
    >{:else}<span class="ph impossible" title={t('ipaSlots.impossible')} aria-hidden="true"
    ></span>{/if}
{/snippet}

{#snippet globalFeatureForm()}
  {#if featureEditor}
    <form
      class="card cls class-editor"
      data-global-feature-editor={featureEditor.value.id}
      use:featureEditorFocus
      onsubmit={(event) => {
        event.preventDefault()
        saveFeature()
      }}
    >
      <SoundFeatureFields
        bind:sign={featureEditor.value.sign}
        bind:name={featureEditor.value.name}
        bind:members={featureEditor.members}
        disabled={projectState.readOnly}
      />
      {#if duplicateFeature}<span class="small error" role="alert"
          >{t('soundDefinitionScope.duplicateFeature')}</span
        >{/if}
      <div class="class-actions">
        <button
          class="btn primary sm"
          data-global-feature-done
          disabled={projectState.readOnly ||
            !validSoundFeatureName(featureEditor.value.name.trim()) ||
            duplicateFeature}
        >
          <Check size={14} />{t('soundChanges.done')}</button
        >
        <button
          type="button"
          class="btn sm"
          data-global-feature-cancel
          onclick={() => (featureEditor = null)}>{t('common.cancel')}</button
        >
        {#if !featureEditor.isNew}<button
            type="button"
            class="btn ghost sm danger"
            data-global-feature-delete
            onclick={() => {
              const current = lang?.features?.find((item) => item.id === featureEditor?.value.id)
              if (current) removeFeature(current)
            }}
          >
            <Trash2 size={14} />{t('common.delete')}</button
          >{/if}
      </div>
    </form>
  {/if}
{/snippet}

{#snippet classForm()}
  {#if classEditor}
    {@const c = classEditor.value}
    <form
      class="card cls class-editor"
      data-phonology-class-editor={c.id}
      use:classEditorFocus
      onsubmit={(event) => {
        event.preventDefault()
        saveClass()
      }}
    >
      <div class="class-fields">
        <label
          ><span>{t('soundChanges.className')}</span><input
            class="input cname mono"
            data-class-name
            required
            bind:value={c.name}
          /></label
        >
        <label class="grow"
          ><span>{t('soundChanges.classMembers')}</span><input
            class="input data"
            data-class-members
            value={classEditor.members}
            oninput={(event) => setClassMembers(event.currentTarget.value)}
          /><span class="hint">{t('soundChanges.membersHint')}</span></label
        >
      </div>
      <div class="row small query">
        <span class="muted">{t('phonology.byFeature')}</span>
        {#if c.featureQuery}
          {#each Object.entries(c.featureQuery) as [k, v] (k)}
            <span class="chip" title={k + '=' + v}
              >{dimensionLabel(k)}={featureLabel(k, v)}<button
                type="button"
                class="x"
                aria-label={`${t('common.delete')} ${dimensionLabel(k)}=${featureLabel(k, v)}`}
                onclick={() => {
                  delete c.featureQuery![k]
                  if (!Object.keys(c.featureQuery!).length) c.featureQuery = null
                  else refreshClass(c)
                }}><X size={10} /></button
              ></span
            >
          {/each}
          <button type="button" class="btn ghost sm" onclick={() => refreshClass(c)}
            ><RefreshCw size={13} />{t('phonology.refresh')}</button
          >
        {/if}
        <select
          class="select tiny"
          aria-label={t('phonology.dimension')}
          title={queryDim}
          bind:value={queryDim}
          onchange={() => (queryVal = '')}
          ><option value="">{t('phonology.dimension')}</option>{#each dimensions as d (d)}<option
              value={d}
              title={d}>{dimensionLabel(d)}</option
            >{/each}</select
        >
        <select
          class="select tiny"
          aria-label={t('phonology.value')}
          title={queryVal}
          bind:value={queryVal}
          ><option value="">{t('phonology.value')}</option
          >{#each valuesFor(queryDim) as v (v)}<option value={v} title={v}
              >{featureLabel(queryDim, v)}</option
            >{/each}</select
        >
        <button
          type="button"
          class="btn ghost sm"
          disabled={!queryDim || !queryVal}
          onclick={() => addQueryToClass(c)}><Plus size={13} />{t('phonology.addCondition')}</button
        >
      </div>
      <div class="class-actions">
        <button class="btn primary sm" data-class-done disabled={!c.name.trim()}
          ><Check size={14} />{t('soundChanges.done')}</button
        >
        <button type="button" class="btn sm" data-class-cancel onclick={() => (classEditor = null)}
          >{t('common.cancel')}</button
        >
        {#if !classEditor.isNew}<button
            type="button"
            class="btn ghost sm danger"
            data-class-delete
            onclick={() => {
              const current = lang?.classes.find((item) => item.id === c.id)
              if (current) removeClass(current)
            }}><Trash2 size={14} />{t('common.delete')}</button
          >{/if}
      </div>
    </form>
  {/if}
{/snippet}

<div class="page">
  <div class="page-head row">
    <h1>{t('nav.phonology')}</h1>
    <GuideLink section="phonology" />
    {#if lang}<span class="badge lang-badge" style:background-color={lang.color} style:color="#fff"
        >{lang.name}</span
      >{/if}
    <div class="seg" data-tour="phonology-tabs">
      {#each TABS as tb (tb)}
        <button class:active={tab === tb} onclick={() => (tab = tb)}
          >{t(`phonology.tabs.${tb}`)}</button
        >
      {/each}
    </div>
  </div>

  <Hint id="phonology" text={t('phonology.hint')} />
  {#if !lang}
    <p class="muted">{t('lexicon.noLanguage')}</p>
  {:else if tab === 'phonemes'}
    <div class="scroll" use:navScroll={'phonology'}>
      <section class="block">
        <div class="row inventory-heading">
          <h3 class="grow">
            {t('phonology.inventory')} <span class="badge">{lang.phonemes.length}</span>
          </h3>
          <div class="manual-add">
            <input
              class="input data manual"
              data-phoneme-manual
              aria-label={t('phonology.manualAdd')}
              disabled={projectState.readOnly}
              placeholder={t('phonology.manualAdd')}
              bind:value={manualSymbol}
              onkeydown={(e) => !e.isComposing && e.key === 'Enter' && addManual()}
            />
            <button
              class="btn sm"
              data-add-phoneme
              disabled={projectState.readOnly}
              onclick={addManual}><Plus size={14} />{t('common.add')}</button
            >
          </div>
        </div>
        {#if lang.phonemes.length === 0}
          <p class="small muted">{t('phonology.inventoryEmpty')}</p>
        {:else}
          {#each inventoryGroups as g (g)}
            {@const ps = lang.phonemes.filter((p) => groupOf(p) === g && phonemeHit(p))}
            {#if ps.length || (!projectState.readOnly && (movingPhoneme || (!ui.search && g !== 'other' && lang.phonemes.some((p) => groupOf(p) === 'other'))))}
              <div
                class="inv-row"
                class:accepting={movingPhoneme && groupOf(movingPhoneme.source) !== g}
                class:landing={hoveringGroup === g}
                data-phoneme-group={g}
                role="group"
                aria-label={t(`phonology.group.${g}`)}
                ondragover={(e) => overPhonemeGroup(e, g)}
                ondragleave={(e) => {
                  if (
                    hoveringGroup === g &&
                    (!(e.relatedTarget instanceof Node) ||
                      !e.currentTarget.contains(e.relatedTarget))
                  ) {
                    hoveringGroup = null
                    hoveringPhoneme = null
                  }
                }}
                ondrop={(e) => dropPhoneme(e, g)}
              >
                <span class="small muted lbl">{t(`phonology.group.${g}`)}</span>
                <div class="chips">
                  {#each ps as p (p.id)}
                    <button
                      class="chip data"
                      class:active={selectedPhoneme === p.id}
                      data-inventory-id={p.id}
                      title={p.customName || phonemeLabels(p.symbol)?.label}
                      data-sort-over={hoveringPhoneme === p.id ? 'true' : undefined}
                      data-sort-dragging={movingPhoneme?.source.id === p.id ? 'true' : undefined}
                      draggable={!projectState.readOnly}
                      ondragstart={(e) => startPhonemeDrag(e, p)}
                      ondragend={clearPhonemeDrag}
                      use:deletable={{
                        selected: selectedPhoneme === p.id,
                        select: () => {
                          selectedPhoneme = p.id
                        },
                        actions: inventoryGroups
                          .filter((other) => other !== g)
                          .map((other) => ({
                            label: t('phonology.movePhoneme', {
                              group: t(`phonology.group.${other}`)
                            }),
                            run: () => movePhoneme(p, other)
                          })),
                        remove: () => removePhoneme(p)
                      }}
                      onclick={() => (selectedPhoneme = p.id)}>{p.symbol}</button
                    >
                  {:else}
                    <span class="empty-target small muted">{t('phonology.dropPhoneme')}</span>
                  {/each}
                </div>
              </div>
            {/if}
          {/each}
        {/if}
      </section>

      <section class="block" data-tour="phonology-chart">
        <SectionHead
          id="phonology.chartPulmonic"
          title={t('phonology.chartPulmonic')}
          tip={t('phonology.chartHint')}
        />
        {#if !sectionCollapsed('phonology.chartPulmonic')}
          <div class="table-wrap">
            <table class="chart">
              <thead
                ><tr
                  ><th></th>{#each PLACES as p (p.en)}<th scope="col" title={p.en}
                      >{featureLabel('place', p.en)}</th
                    >{/each}</tr
                ></thead
              >
              <tbody>
                {#each PULMONIC as row, mi (mi)}
                  <tr>
                    <th scope="row" title={MANNERS[mi].en}
                      >{featureLabel('manner', MANNERS[mi].en)}</th
                    >
                    {#each row as cell, pi (pi)}<td
                        >{@render consonantSlot(cell[0], mi, pi, false)}{@render consonantSlot(
                          cell[1],
                          mi,
                          pi,
                          true
                        )}</td
                      >{/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          <div class="chips">
            {#each OTHER_PULMONIC as s (s.s)}{@render chartCell(s.s)}{/each}
          </div>
          {#each NON_PULMONIC as g (g.en)}
            <div class="row wrap">
              <span class="small muted lbl nonpulmonic-group" title={g.en}
                >{featureLabel('manner', g.en.toLowerCase())}</span
              >{#each g.items.filter((x) => x.s.length === 1) as s (s.s)}{@render chartCell(
                  s.s
                )}{/each}
            </div>
          {/each}
        {/if}
      </section>

      <section class="block">
        <SectionHead id="phonology.chartVowels" title={t('phonology.chartVowels')} />
        {#if !sectionCollapsed('phonology.chartVowels')}
          <div class="table-wrap">
            <table class="chart">
              <thead
                ><tr
                  ><th></th>{#each BACKNESS as b (b.en)}<th scope="col" title={b.en}
                      >{featureLabel('backness', b.en)}</th
                    >{/each}</tr
                ></thead
              >
              <tbody>
                {#each VOWELS as row, hi (hi)}
                  <tr>
                    <th scope="row" title={HEIGHTS[hi].en}
                      >{featureLabel('height', HEIGHTS[hi].en)}</th
                    >
                    {#each row as cell, bi (bi)}<td
                        >{@render chartCell(cell[0])}{@render chartCell(cell[1])}</td
                      >{/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          <div class="chips">
            {#each OTHER_VOWELS as s (s.s)}{@render chartCell(s.s)}{/each}
          </div>
        {/if}
      </section>
    </div>
  {:else if tab === 'classes'}
    <div class="scroll" data-tour="phonology-classes">
      <div class="row definition-heading">
        <strong>{t('soundDefinitionScope.globalHeading')}</strong><HelpDot
          tip={t('soundDefinitionScope.globalHint')}
        /><span class="grow"></span>
        <button
          class="btn sm"
          disabled={projectState.readOnly || definitionEditing}
          onclick={quickClasses}><Wand2 size={14} />{t('phonology.quickClasses')}</button
        >
        <button
          class="btn primary sm"
          bind:this={definitionButton}
          data-add-phonology-class
          aria-haspopup="dialog"
          aria-expanded={definitionChoice}
          disabled={projectState.readOnly || !!classEditor || !!featureEditor}
          onclick={() => (definitionChoice = !definitionChoice)}
          ><Plus size={14} />{t('soundDefinitionScope.addDefinition')}</button
        >
      </div>
      {#if definitionChoice && definitionButton}
        <DefinitionKindPicker
          anchor={definitionButton}
          onclass={() => editClass()}
          onfeature={() => editFeature()}
          onclose={() => (definitionChoice = false)}
        />
      {/if}
      {#if classEditor?.isNew}{@render classForm()}{/if}
      {#if featureEditor?.isNew}{@render globalFeatureForm()}{/if}
      {#each lang.classes.filter((c) => classHit(c) || classEditor?.value.id === c.id) as c (c.id)}
        {#if classEditor?.value.id === c.id}
          {@render classForm()}
        {:else}
          <div
            class="card cls class-summary"
            data-phonology-class={c.id}
            use:deletable={{ remove: () => removeClass(c), enabled: !definitionEditing }}
            role="button"
            tabindex={projectState.readOnly || definitionEditing ? -1 : 0}
            aria-disabled={projectState.readOnly || definitionEditing}
            onclick={() => editClass(c)}
            onkeydown={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                editClass(c)
              }
            }}
          >
            <div class="row class-summary-main">
              <strong class="mono">{c.name || '∅'}</strong><span class="muted">=</span><span
                class="data grow">{classMembersText(c) || '∅'}</span
              >
              <span class="class-actions">
                <button
                  class="btn sm"
                  data-class-edit
                  disabled={projectState.readOnly || definitionEditing}
                  onclick={(event) => {
                    event.stopPropagation()
                    editClass(c)
                  }}><Pencil size={13} />{t('common.edit')}</button
                >
                <button
                  class="btn ghost sm danger"
                  data-class-delete
                  disabled={projectState.readOnly || definitionEditing}
                  onclick={(event) => {
                    event.stopPropagation()
                    removeClass(c)
                  }}><Trash2 size={13} />{t('common.delete')}</button
                >
              </span>
            </div>
            {#if c.featureQuery}<div class="row small query">
                <span class="muted">{t('phonology.byFeature')}</span
                >{#each Object.entries(c.featureQuery) as [k, v] (k)}<span
                    class="chip"
                    title={k + '=' + v}>{dimensionLabel(k)}={featureLabel(k, v)}</span
                  >{/each}
              </div>{/if}
          </div>
        {/if}
      {/each}
      {#each (lang.features ?? []).filter((feature) => classHit(feature) || featureEditor?.value.id === feature.id) as feature (feature.id)}
        {#if featureEditor?.value.id === feature.id}{@render globalFeatureForm()}{:else}
          <div
            class="card cls class-summary"
            data-global-feature={feature.id}
            role="button"
            tabindex={projectState.readOnly || definitionEditing ? -1 : 0}
            aria-disabled={projectState.readOnly || definitionEditing}
            use:deletable={{ remove: () => removeFeature(feature), enabled: !definitionEditing }}
            onclick={() => editFeature(feature)}
            onkeydown={(event) => {
              if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
                event.preventDefault()
                editFeature(feature)
              }
            }}
          >
            <div class="row class-summary-main">
              <span class="badge">{t('soundDefinitionScope.featureKind')}</span><strong class="mono"
                >[{feature.sign}{feature.name}]</strong
              >
              <span class="muted">=</span><span class="data grow"
                >{feature.members.join(' ') || '∅'}</span
              >
              <button
                class="btn sm"
                data-global-feature-edit
                disabled={projectState.readOnly || definitionEditing}
                onclick={(event) => {
                  event.stopPropagation()
                  editFeature(feature)
                }}
              >
                <Pencil size={13} />{t('common.edit')}</button
              >
              <button
                class="btn ghost sm danger"
                data-global-feature-delete
                disabled={projectState.readOnly || definitionEditing}
                onclick={(event) => {
                  event.stopPropagation()
                  removeFeature(feature)
                }}
              >
                <Trash2 size={14} />{t('common.delete')}</button
              >
            </div>
          </div>
        {/if}
      {/each}
      {#if lang.classes.length === 0 && !lang.features?.length && !definitionEditing}<p
          class="muted"
        >
          {t('phonology.noClasses')}
        </p>{/if}
    </div>
  {:else if tab === 'orthography'}
    <div class="scroll ortho" data-tour="phonology-ortho">
      <div class="row wrap">
        {#each lang.orthographies as o, oi (o.id)}
          <button
            class="chip big"
            class:active={ortho?.id === o.id}
            use:deletable={{
              selected: ortho?.id === o.id,
              select: () => {
                selectedOrtho = o.id
              },
              enabled: lang.orthographies.length > 1,
              remove: () => removeOrtho(o)
            }}
            {...sortable(`orthos-${lang.id}`, oi, (from, to) => {
              if (lang && moveItem(lang.orthographies, from, to)) touch()
            })}
            onclick={() => (selectedOrtho = o.id)}
            >{o.name}{#if o.isPrimary}<span class="badge accent">{t('phonology.primary')}</span
              >{/if}</button
          >
        {/each}
        <button class="btn ghost sm" onclick={addOrtho}
          ><Plus size={14} />{t('phonology.addOrthography')}</button
        >
        <span class="grow"></span>
        <button class="btn sm" onclick={rederive}
          ><RefreshCw size={14} />{t('phonology.rederive')}</button
        >
      </div>
      {#if ortho}
        <div class="row">
          <strong>{t('phonology.toIpa')}</strong>
          <label class="row small" data-orthography-case
            ><input
              type="checkbox"
              checked={ortho.caseInsensitive !== false}
              disabled={projectState.readOnly}
              onchange={(e) => {
                ortho.caseInsensitive = e.currentTarget.checked
                touch()
              }}
            />{t('phonology.caseInsensitive')}<HelpDot
              tip={t('phonology.caseInsensitiveHint')}
            /></label
          >
          <span class="grow"></span>
          <div class="seg">
            <button class:active={orthoView === 'list'} onclick={() => (orthoView = 'list')}
              ><List size={14} />{t('soundChanges.viewList')}</button
            >
            <button class:active={orthoView === 'source'} onclick={() => (orthoView = 'source')}
              ><Code size={14} />{t('soundChanges.viewSource')}</button
            >
          </div>
          <HelpDot tip={t('phonology.orthoRulesHint')} />
        </div>
        {#snippet spellingActions()}
          <button
            class="btn sm"
            data-generate-spelling-rules
            disabled={projectState.readOnly || !spellingRows.length}
            onclick={generateSpellingRules}>{t('phonology.generateSpellingRules')}</button
          >
        {/snippet}
        {#snippet spellingMappings()}
          <section
            class="spelling-rules"
            class:card={orthoView === 'source'}
            data-phoneme-spelling-rules
            data-direction={orthoDir}
          >
            {#if orthoView === 'source'}
              <div class="row wrap">
                <h3 class="grow">
                  {t('phonology.spellingRules')}<HelpDot tip={t('phonology.spellingRulesHint')} />
                </h3>
                {@render spellingActions()}
              </div>
            {/if}
            {#if !spellingManaged && spellingRows.length}<p class="small muted">
                {t('phonology.spellingPreview')}
              </p>{/if}
            {#if spellingRows.length}
              <div class="spelling-table-wrap">
                <table class="tbl spelling-table">
                  <thead
                    ><tr
                      ><th>{t('phonology.spellingEnabled')}</th><th
                        >{orthoDir === 'toIpa'
                          ? t('phonology.spellingWritten')
                          : t('phonology.symbol')}</th
                      ><th></th><th
                        >{orthoDir === 'toIpa'
                          ? t('phonology.symbol')
                          : t('phonology.spellingWritten')}</th
                      ><th></th></tr
                    ></thead
                  >
                  <tbody
                    >{#each spellingRows as row (row.id)}<tr
                        data-phoneme-spelling-rule={row.id}
                        class:duplicate={spellingDuplicates.has(row.id)}
                      >
                        <td
                          ><input
                            type="checkbox"
                            checked={row.enabled}
                            disabled={projectState.readOnly}
                            aria-label={`${t('phonology.spellingEnabled')} ${row.from} → ${row.to}`}
                            onchange={(e) =>
                              updateSpellingRule(ortho!, orthoDir, row.id, {
                                enabled: e.currentTarget.checked
                              })}
                          /></td
                        >
                        <td
                          ><input
                            class="input data"
                            data-spelling-from
                            value={row.from}
                            disabled={projectState.readOnly}
                            aria-label={orthoDir === 'toIpa'
                              ? t('phonology.spellingWritten')
                              : t('phonology.symbol')}
                            oninput={(e) =>
                              updateSpellingRule(ortho!, orthoDir, row.id, {
                                from: e.currentTarget.value
                              })}
                          /></td
                        >
                        <td class="arrow">→</td>
                        <td
                          ><input
                            class="input data"
                            data-spelling-to
                            value={row.to}
                            disabled={projectState.readOnly}
                            aria-label={orthoDir === 'toIpa'
                              ? t('phonology.symbol')
                              : t('phonology.spellingWritten')}
                            oninput={(e) =>
                              updateSpellingRule(ortho!, orthoDir, row.id, {
                                to: e.currentTarget.value
                              })}
                          /></td
                        >
                        <td class="row-state"
                          ><span class="tiny muted"
                            >{t(
                              !spellingManaged
                                ? 'phonology.spellingSuggested'
                                : row.edited
                                  ? 'phonology.spellingEdited'
                                  : 'phonology.spellingAutomatic'
                            )}</span
                          >{#if row.edited}<button
                              class="btn ghost icon sm"
                              title={t('phonology.spellingReset')}
                              disabled={projectState.readOnly}
                              onclick={() => resetSpellingRule(row.id)}
                              ><RefreshCw size={13} /></button
                            >{/if}</td
                        >
                      </tr>{/each}</tbody
                  >
                </table>
              </div>
              {#if spellingDuplicates.size}<p class="small muted">
                  {t('phonology.spellingDuplicate')}
                </p>{/if}
            {:else}<p class="small muted">{t('phonology.spellingRulesEmpty')}</p>{/if}
          </section>
        {/snippet}
        {#if orthoView === 'source'}{@render spellingMappings()}{/if}
        <div class="editor-area">
          {#if orthoDir === 'toIpa'}
            {#if orthoView === 'list'}
              {#key ortho}
                <RuleList
                  bind:text={orthographyRuleText, setOrthographyRuleText}
                  bind:selectedLine={orthographySelectedLine}
                  mappingTitle={t('phonology.spellingRules')}
                  mappingHint={t('phonology.spellingRulesHint')}
                  mappingActions={spellingActions}
                  mappingContent={spellingMappings}
                  program={orthoProgram}
                  onchange={touch}
                  foldKey={`ortho:${ortho.id}:toIpa`}
                  sampleLanguageId={lang?.id}
                  sampleInput="spelling"
                  sampleSource={orthographySampleSource}
                  sampleSourceKey={orthographySampleKey}
                  sampleRunOptions={orthographySampleOptions}
                />
              {/key}
            {:else}
              <div class="src">
                <RuleEditor
                  bind:value={ortho.rulesToIpa}
                  diagnostics={orthoProgram?.diagnostics ?? []}
                  oninput={touch}
                />
              </div>
            {/if}
          {:else if orthoView === 'list'}
            {#key ortho}
              <RuleList
                bind:text={orthographyRuleText, setOrthographyRuleText}
                bind:selectedLine={orthographySelectedLine}
                mappingTitle={t('phonology.spellingRules')}
                mappingHint={t('phonology.spellingRulesHint')}
                mappingActions={spellingActions}
                mappingContent={spellingMappings}
                program={orthoProgram}
                onchange={touch}
                foldKey={`ortho:${ortho.id}:fromIpa`}
                sampleLanguageId={lang?.id}
                sampleInput="ipa"
                sampleOrthoId={ortho.id}
                sampleSource={orthographySampleSource}
                sampleSourceKey={orthographySampleKey}
                sampleRunOptions={orthographySampleOptions}
              />
            {/key}
          {:else}
            <div class="src">
              <RuleEditor
                bind:value={ortho.rulesFromIpa}
                diagnostics={orthoProgram?.diagnostics ?? []}
                oninput={touch}
              />
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {:else if tab === 'syllable'}
    <div class="scroll form" data-tour="phonology-syllable">
      <section class="block">
        <h3>
          {t('phonology.syllable')}
          <HelpDot tip={t('phonology.syllableHint') + ' ' + t('phonology.hiatusHint')} />
        </h3>
        <label class="row check"
          ><input type="checkbox" bind:checked={lang.syllable.enabled} onchange={touch} />{t(
            'phonology.syllableEnabled'
          )}</label
        >
        <div class="grid2">
          <label class="field"
            ><span>{t('phonology.strategy')}</span>
            <select
              class="select"
              data-syllable-strategy
              bind:value={lang.syllable.strategy}
              onchange={touch}
            >
              <option value="maximal-onset">{t('phonology.strategyMax')}</option>
              <option value="template">{t('phonology.strategyTemplate')}</option>
            </select></label
          >
          <label class="field"
            ><span>{t('phonology.template')}<HelpDot tip={t('classSyllableTemplate.help')} /></span
            ><input
              class="input mono"
              placeholder="(C)(C)V(C)"
              data-syllable-template
              bind:value={lang.syllable.template}
              oninput={touch}
            /></label
          >
        </div>
        {#if lang.syllable.strategy === 'template'}
          {#if classTemplate}
            <div class="small" data-class-syllable-template>
              {#if classTemplate.issues.length}
                {#each classTemplate.issues as issue (issue.code + ':' + (issue.name ?? ''))}
                  <p class="warning" role="status">
                    {t(`classSyllableTemplate.${issue.code}`, { name: issue.name ?? '' })}
                  </p>
                {/each}
              {:else}
                <p class="muted">
                  {t('classSyllableTemplate.members')}: {classTemplate.slots
                    .map(
                      (slot) =>
                        `${slot.name} × ${slot.members.length}${slot.required ? '' : ` (${t('classSyllableTemplate.optional')})`}`
                    )
                    .join(' · ')}
                </p>
              {/if}
            </div>
          {/if}
          {#if !classTemplate}
            <label class="row check small" data-syllable-onset-whitelist>
              <input
                type="checkbox"
                checked={lang.syllable.useOnsetWhitelist === true}
                disabled={projectState.readOnly}
                onchange={(e) => {
                  lang.syllable.useOnsetWhitelist = e.currentTarget.checked
                  touch()
                }}
              />
              {t('phonology.templateOnsets')}<HelpDot tip={t('phonology.templateOnsetsHint')} />
            </label>
            <label class="row check small"
              ><input
                type="checkbox"
                data-syllable-coda-whitelist
                checked={lang.syllable.useCodaWhitelist === true}
                disabled={projectState.readOnly}
                onchange={(event) => {
                  lang!.syllable.useCodaWhitelist = event.currentTarget.checked
                  touch()
                }}
              />{t('syllableClusters.codas')}</label
            >
            <SyllableClustersEditor
              language={lang}
              samples={syllResults.map((row) => row.ipa)}
              disabled={projectState.readOnly}
              onchange={touch}
            />
          {/if}
        {/if}
      </section>
      <section class="block">
        <h3>{t('phonology.prosody')}</h3>
        <label class="row check small"
          ><input
            type="checkbox"
            data-language-stress-override
            checked={!!lang.prosody.stressSymbols}
            disabled={projectState.readOnly}
            onchange={(e) => {
              const effective = stressSymbols(lang, project)
              lang!.prosody.stressSymbols = e.currentTarget.checked
                ? { ...effective, additional: effective.additional?.map((r) => ({ ...r })) }
                : undefined
              touch()
            }}
          />{t('prosodyNotation.overrideLanguage')}</label
        >
        {#if lang.prosody.stressSymbols}<StressSymbolsEditor
            value={lang.prosody.stressSymbols}
            disabled={projectState.readOnly}
            onchange={(v) => {
              lang!.prosody.stressSymbols = v
              touch()
            }}
          />{/if}
        <div class="grid2">
          <label class="field"
            ><span>{t('phonology.prosodyType')}</span>
            <select class="select" bind:value={lang.prosody.type} onchange={touch}>
              {#each ['none', 'stress', 'pitch', 'tone'] as p (p)}<option value={p}
                  >{t(`phonology.prosodyTypes.${p}`)}</option
                >{/each}
            </select></label
          >
          {#if lang.prosody.type === 'stress' || lang.prosody.type === 'pitch'}
            <label class="field"
              ><span>{t('phonology.stressPosition')}</span>
              <select class="select" bind:value={lang.prosody.stressPosition} onchange={touch}>
                {#each STRESS as s (s)}<option value={s}>{t(`phonology.stress.${s}`)}</option
                  >{/each}
              </select></label
            >
          {/if}
        </div>
        {#if lang.prosody.type === 'pitch' || lang.prosody.type === 'tone'}
          <label class="field"
            ><span>{t('toneFlow.display')}</span><select
              class="select"
              data-prosody-display
              value={lang.prosody.pitchDisplay ?? 'marks'}
              disabled={projectState.readOnly}
              onchange={(e) => {
                lang!.prosody.pitchDisplay = e.currentTarget.value as 'line' | 'marks' | 'bars'
                touch()
              }}
              ><option value="line">{t('toneFlow.displayModes.line')}</option><option value="marks"
                >{t('toneFlow.displayModes.marks')}</option
              ><option value="bars">{t('toneFlow.displayModes.bars')}</option></select
            ></label
          >
          <ToneFlowEditor
            language={lang}
            {project}
            onchange={touch}
            disabled={projectState.readOnly}
          />
        {/if}
        {#if lang.prosody.type === 'pitch' && !lang.prosody.toneSystem?.enabled}<PitchPatternsEditor
            language={lang}
            onchange={touch}
            disabled={projectState.readOnly}
          />{/if}
        {#if (lang.prosody.type === 'stress' || lang.prosody.type === 'pitch') && lang.prosody.stressPosition === 'custom'}
          <div class="field custom-stress">
            <span class="row"
              >{t('phonology.customStress')}<HelpDot tip={t('phonology.customStressHint')} /></span
            >
            <StressRuleEditor
              value={lang.prosody.stressRule ?? ''}
              onchange={(text) => {
                lang!.prosody.stressRule = text
                touch()
              }}
            />
            {#each stressDiagnostics as d, di (di)}<p
                class="small"
                class:err={d.severity === 'error'}
                class:warn-text={d.severity === 'warning'}
              >
                {ruleMsg(d.message)}
              </p>{/each}
          </div>
        {/if}
        {#if lang.prosody.type === 'tone' && !lang.prosody.toneSystem?.enabled}
          <div class="tones">
            <div class="row">
              <span class="small muted">{t('phonology.tones')}</span><HelpDot key="tones" /><span
                class="grow"
              ></span><button
                class="btn ghost sm"
                onclick={() => {
                  lang!.prosody.tones.push({ id: newId(), name: '', letter: '', digits: '' })
                  touch()
                }}><Plus size={14} />{t('phonology.addTone')}</button
              >
            </div>
            {#each lang.prosody.tones as tone, i (tone.id)}
              <div class="row kv">
                <input
                  class="input"
                  placeholder={t('common.name')}
                  bind:value={tone.name}
                  oninput={touch}
                />
                <input
                  class="input data"
                  placeholder="˧˥"
                  bind:value={tone.letter}
                  oninput={touch}
                />
                <input
                  class="input mono"
                  placeholder="35"
                  bind:value={tone.digits}
                  oninput={touch}
                />
                <button
                  class="btn ghost icon sm"
                  onclick={() => {
                    lang!.prosody.tones.splice(i, 1)
                    touch()
                  }}><X size={14} /></button
                >
              </div>
            {/each}
          </div>
        {/if}
        <label class="field"
          ><span>{t('phonology.prosodyNotes')}</span><textarea
            class="textarea"
            bind:value={lang.prosody.rules}
            oninput={touch}
          ></textarea></label
        >
      </section>
      <section class="block">
        <div class="row">
          <h3 class="grow">{t('phonology.test')}</h3>
          <span class="small muted">{t('phonology.testAs')}</span>
          <div class="seg">
            <button class:active={syllInput === 'spelling'} onclick={() => (syllInput = 'spelling')}
              >{t('phonology.testSpelling')}</button
            >
            <button class:active={syllInput === 'ipa'} onclick={() => (syllInput = 'ipa')}
              >IPA</button
            >
          </div>
          <HelpDot tip={t('phonology.testAsHint')} />
        </div>
        <input
          class="input data"
          placeholder={t('phonology.testPlaceholder')}
          bind:value={syllTest}
          data-syllable-test
        />
        {#if syllResults.length}
          <table class="res">
            <tbody
              >{#each syllResults as r, ri (ri)}<tr
                  ><td class="data">{r.w}</td>{#if syllInput === 'spelling'}<td class="data muted"
                      >{#if r.ipa !== r.w}<StressText text={r.ipa} />{/if}</td
                    >{/if}<td class="data out" data-syllable-output
                    ><StressText
                      text={r.out}
                      language={lang}
                      {project}
                    />{#if r.templateMatched === false}<span
                        class="small warning"
                        data-class-template-unmatched>{t('classSyllableTemplate.unmatched')}</span
                      >{/if}{#if lang.prosody.type === 'pitch' || lang.prosody.type === 'tone'}<PitchContour
                        language={lang}
                        ipa={r.ipa}
                        {project}
                      />{/if}</td
                  ></tr
                >{/each}</tbody
            >
          </table>
        {/if}
        {#if sampleAnalyses.length}
          <p class="small muted">{t('phonology.sampleFromLexicon')}</p>
          <table class="res">
            <tbody
              >{#each sampleAnalyses as r, ri (ri)}<tr
                  ><td class="data">{r.lemma}</td><td class="data muted"
                    ><StressText text={r.ipa} /></td
                  ><td class="data out"
                    ><StressText
                      text={r.out}
                      language={lang}
                      {project}
                    />{#if lang.prosody.type === 'pitch' || lang.prosody.type === 'tone'}<PitchContour
                        language={lang}
                        ipa={r.ipa}
                        choice={project.lexemes.find((l) => l.id === r.id)?.pitchAccent}
                        {project}
                      />{/if}</td
                  ></tr
                >{/each}</tbody
            >
          </table>
        {/if}
      </section>
    </div>
  {:else if tab === 'phonotactics'}
    <div class="scroll form">
      <section class="block" data-tour="phonology-phonotactics">
        <div class="row">
          <h3 class="grow">
            {t('phonology.phonotactics')}
            <HelpDot
              tip={t('phonology.generationModeHint') +
                '\n' +
                t('generationFold.hint') +
                (classTemplate ? '\n' + t('classSyllableTemplate.generation') : '')}
            />
          </h3>
          <div class="seg" data-generation-mode>
            <button
              class:active={genNotation === 'spelling'}
              disabled={projectState.readOnly}
              onclick={() => switchGenerationMode('spelling')}>{t('phonology.testSpelling')}</button
            >
            <button
              class:active={genNotation === 'ipa'}
              disabled={projectState.readOnly}
              onclick={() => switchGenerationMode('ipa')}>IPA</button
            >
          </div>
          <button class="btn sm" onclick={fillFromInventory}
            ><Wand2 size={14} />{t('phonology.fillFromInventory')}</button
          >
        </div>
        <div class="grid2">
          <label class="field"
            ><span>{t('phonology.onsets')}</span><input
              class="input data"
              value={listText(pt!.onsets)}
              onchange={(e) => setList('onsets', (e.currentTarget as HTMLInputElement).value)}
            /></label
          >
          <label class="field"
            ><span>{t('phonology.nuclei')}</span><input
              class="input data"
              value={listText(pt!.nuclei)}
              onchange={(e) => setList('nuclei', (e.currentTarget as HTMLInputElement).value)}
            /></label
          >
          <label class="field"
            ><span>{t('phonology.codas')}</span><input
              class="input data"
              value={listText(pt!.codas)}
              onchange={(e) => setList('codas', (e.currentTarget as HTMLInputElement).value)}
            /></label
          >
          <label class="field"
            ><span>{t('phonology.illegal')}</span><input
              class="input data"
              value={listText(pt!.illegal)}
              onchange={(e) => setList('illegal', (e.currentTarget as HTMLInputElement).value)}
            /></label
          >
          <label class="field"
            ><span>{t('phonology.weights')}</span><input
              class="input mono"
              value={weightsText}
              placeholder="k=3 t=2 a=5"
              onchange={(e) => setWeights((e.currentTarget as HTMLInputElement).value)}
            /></label
          >
          <div class="row">
            <label class="field"
              ><span>{t('phonology.minSyl')}</span><input
                type="number"
                min="1"
                class="input num"
                bind:value={pt!.minSyllables}
                onchange={touch}
              /></label
            >
            <label class="field"
              ><span>{t('phonology.maxSyl')}</span><input
                type="number"
                min="1"
                class="input num"
                bind:value={pt!.maxSyllables}
                onchange={touch}
              /></label
            >
          </div>
        </div>
      </section>
      <section class="block">
        <div class="row">
          <h3 class="grow">{t('phonology.check')}</h3>
          <button class="btn sm" onclick={runCheck}
            ><Check size={14} />{t('phonology.runCheck')}</button
          >
        </div>
        {#if violations}
          {#if violations.length === 0}
            <p class="small muted">{t('phonology.noViolations')}</p>
          {:else}
            <p class="small muted">{t('phonology.violations', { n: violations.length })}</p>
            <table class="res">
              <tbody
                >{#each violations.slice(0, 200) as v, vi (vi)}<tr
                    ><td class="data">{v.lemma}</td><td class="data muted">{v.ipa}</td><td
                      >{#each v.v as x, i (i)}<span class="badge warn"
                          >{x.kind === 'template'
                            ? t('classSyllableTemplate.violation')
                            : t(`phonology.violation.${x.kind}`)}
                          {x.detail}</span
                        >{/each}</td
                    ></tr
                  >{/each}</tbody
              >
            </table>
          {/if}
        {/if}
      </section>
      <section class="block" data-tour="phonology-generator">
        <div class="row">
          <h3 class="grow">{t('phonology.generator')}</h3>
          <label class="row small"
            >{t('phonology.count')}<input
              type="number"
              min="1"
              max="500"
              class="input num"
              bind:value={genCount}
            /></label
          >
          <label class="row small"
            >{t('phonology.minSyl')}<input
              type="number"
              min="1"
              class="input num"
              bind:value={genMin}
            /></label
          >
          <label class="row small"
            >{t('phonology.maxSyl')}<input
              type="number"
              min="1"
              class="input num"
              bind:value={genMax}
            /></label
          >
          <label class="row small" class:muted={lexCount < MIN_LEXICON}
            ><input type="checkbox" bind:checked={genLearn} disabled={lexCount < MIN_LEXICON} />{t(
              'phonology.learnFromLexicon',
              { n: lexCount }
            )}<HelpDot tip={t('phonology.learnHint', { n: MIN_LEXICON })} /></label
          >
          <button
            class="btn primary sm"
            data-generation-start
            disabled={generating}
            onclick={generate}
            ><Wand2 size={14} />{generating
              ? t('generationBackground.busy')
              : t('phonology.generate')}</button
          >
          {#if generating}<button
              class="btn sm"
              data-generation-cancel
              onclick={() => cancelGeneration('cancelled')}>{t('common.cancel')}</button
            >{/if}
          {#if generated.length}<button class="btn ghost sm" onclick={copyGenerated}
              ><Copy size={14} />{t('soundChanges.copyResults')}</button
            >{/if}
        </div>
        {#if generating}<p class="small muted" role="status" data-generation-busy>
            {t('generationBackground.running', { n: genCount })}
          </p>
        {:else if generationNotice}<p
            class="small"
            role={generationNotice === 'failed' ? 'alert' : 'status'}
            data-generation-notice={generationNotice}
          >
            {t(`generationBackground.${generationNotice}`)}
          </p>{/if}
        <div class="chips">
          {#each generated as g, gi (gi)}
            <span
              class="chip gen data"
              title={g.like.length
                ? t('phonology.likeWords', { list: g.like.join(t('taxonomy.listSep')) })
                : undefined}
              >{#if g.spelt && g.spelt !== g.ipa}<b>{g.spelt}</b><span class="muted small"
                  >{g.ipa}</span
                >{:else}{g.ipa}{/if}<button
                class="x add"
                title={t('phonology.addToLexicon')}
                onclick={() => addGenerated(g)}><Plus size={11} /></button
              ></span
            >
          {/each}
        </div>
      </section>
      {#if legacyOrtho}
        <details class="block" data-legacy-reverse>
          <summary>{t('phonology.legacyReverse')}</summary>
          {#if legacyOrthos.length > 1}<select
              class="select"
              data-legacy-orthography
              aria-label={t('phonology.tabs.orthography')}
              bind:value={legacyOrthoId}
            >
              {#each legacyOrthos as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
            </select>{:else}<strong>{legacyOrtho.name}</strong>{/if}
          <p class="small muted">{t('phonology.legacyReverseHint')}</p>
          {#each phonemeRules(legacyOrtho, 'fromIpa') as row (row.id)}
            <div class="row">
              <input
                type="checkbox"
                checked={row.enabled}
                aria-label={t('phonology.spellingEnabled')}
                onchange={(e) =>
                  updateSpellingRule(legacyOrtho!, 'fromIpa', row.id, {
                    enabled: e.currentTarget.checked
                  })}
              />
              <input
                class="input data"
                value={row.from}
                aria-label="IPA"
                oninput={(e) =>
                  updateSpellingRule(legacyOrtho!, 'fromIpa', row.id, {
                    from: e.currentTarget.value
                  })}
              />
              <span>→</span><input
                class="input data"
                value={row.to}
                aria-label={t('phonology.spellingWritten')}
                oninput={(e) =>
                  updateSpellingRule(legacyOrtho!, 'fromIpa', row.id, {
                    to: e.currentTarget.value
                  })}
              />
            </div>
          {/each}
          {#key legacyOrtho}
            <RuleList
              bind:text={legacyOrtho.rulesFromIpa}
              program={legacyProgram}
              onchange={touch}
              foldKey={`legacy-ortho:${legacyOrtho.id}`}
              sampleLanguageId={lang.id}
              sampleInput="ipa"
              sampleOrthoId={legacyOrtho.id}
            />
          {/key}
          <label class="field"
            ><span>{t('phonology.test')}</span><textarea
              class="textarea data"
              data-legacy-test
              bind:value={legacyTest}
            ></textarea></label
          >
          <table class="res">
            <tbody
              >{#each legacyResults as row, i (i)}<tr
                  ><td class="data">{row.word}</td>
                  <td class="data out">{row.out}</td></tr
                >{/each}</tbody
            >
          </table>
        </details>
      {/if}
    </div>
  {/if}
</div>

{#if lang && tab === 'phonemes' && phoneme}
  {@const p = phoneme}
  <Portal>
    <div class="field">
      <label for="ph-sym">{t('phonology.symbol')}</label>
      <input
        id="ph-sym"
        class="input data big"
        value={p.symbol}
        oninput={(e) => setPhonemeSymbol(p, e.currentTarget.value)}
      />
    </div>
    {#key p.id}<PhonemeNameField phoneme={p} />{/key}
    <div class="field phoneme-field">
      <span class="small muted">{t('phonology.features')}</span>
      {#each Object.keys(p.features) as k (k)}
        <div class="row kv">
          <span class="dim small feature-dimension" data-phoneme-feature={k} title={k}
            >{dimensionLabel(k)}</span
          >
          <PhonemeFeatureValue
            dimension={k}
            value={p.features[k]}
            suggestions={valuesFor(k)}
            disabled={projectState.readOnly}
            onchange={(raw) => {
              p.features[k] = raw
              touch()
            }}
          />
          <button
            class="btn ghost icon sm"
            disabled={projectState.readOnly}
            aria-label={t('common.delete') + ' ' + dimensionLabel(k)}
            onclick={() => {
              delete p.features[k]
              touch()
            }}><X size={14} /></button
          >
        </div>
      {/each}
      <div class="row kv">
        <input
          class="input"
          placeholder={t('phonology.newDimension')}
          disabled={projectState.readOnly}
          title={dimensionKey(newDimension.trim())}
          bind:value={newDimension}
          list="dl-dims"
          onkeydown={(e) => !e.isComposing && e.key === 'Enter' && addDimension()}
        />
        <datalist id="dl-dims"
          >{#each dimensions.filter((d) => !(d in p.features)) as d (d)}<option
              value={dimensionLabel(d)}
              title={d}
            ></option>{/each}</datalist
        >
        <button
          class="btn ghost sm"
          aria-label={t('phonology.newDimension')}
          disabled={projectState.readOnly ||
            !newDimension.trim() ||
            dimensionKey(newDimension.trim()) in p.features}
          onclick={addDimension}><Plus size={14} /></button
        >
      </div>
      <button
        class="btn ghost sm self-start"
        data-infer-phoneme
        disabled={projectState.readOnly}
        onclick={() => {
          if (projectState.readOnly) return
          projectState.transaction(() => {
            p.features = reinferFeatures(p.symbol, p.features)
            touch()
          })
        }}><Wand2 size={14} />{t('phonology.inferFeatures')}</button
      >
    </div>
    <div class="field phoneme-field">
      <span class="small muted">{t('phonology.graphemes')}</span>
      {#each lang.orthographies as o (o.id)}
        <div class="row kv">
          <span class="dim small">{o.name}</span><input
            class="input data"
            data-phoneme-grapheme={o.id}
            value={p.graphemes[o.id] ?? ''}
            oninput={(e) => setGrapheme(p, o, e.currentTarget.value)}
          />
        </div>
      {/each}
    </div>
    <div class="field">
      <label for="ph-notes">{t('common.notes')}</label>
      <textarea id="ph-notes" class="textarea" bind:value={p.notes} oninput={touch}></textarea>
    </div>
    <button class="btn sm danger" onclick={() => removePhoneme(p)}
      ><Trash2 size={14} />{t('common.delete')}</button
    >
  </Portal>
{/if}

{#if lang && tab === 'orthography' && ortho}
  {@const o = ortho}
  <Portal>
    <div class="field">
      <label for="o-name">{t('common.name')}</label><input
        id="o-name"
        class="input"
        bind:value={o.name}
        oninput={touch}
      />
    </div>
    <div class="field">
      <label for="o-font">{t('phonology.font')}</label><input
        id="o-font"
        class="input"
        bind:value={o.font}
        oninput={touch}
        placeholder="Gentium Plus"
      />
    </div>
    <div class="field">
      <label for="o-dir">{t('phonology.direction')}</label>
      <select id="o-dir" class="select" bind:value={o.direction} onchange={touch}>
        <option value="ltr">{t('phonology.dir.ltr')}</option><option value="rtl"
          >{t('phonology.dir.rtl')}</option
        ><option value="ttb">{t('phonology.dir.ttb')}</option>
      </select>
    </div>
    <label class="row check"
      ><input type="radio" name="primary" checked={o.isPrimary} onchange={() => setPrimary(o)} />{t(
        'phonology.primaryHint'
      )}</label
    >
    <div class="field">
      <label for="o-test">{t('phonology.test')}</label>
      <textarea
        id="o-test"
        class="textarea data"
        rows="3"
        bind:value={orthoTest}
        placeholder={t('phonology.testPlaceholder')}
      ></textarea>
      {#if orthoResults.length}
        {@const stageNames = orthoProgram?.markers ?? []}
        <table class="res stages">
          {#if stageNames.length}
            <thead
              ><tr
                ><th></th>{#each stageNames as sn (sn)}<th class="small muted">{sn}</th>{/each}<th
                  class="small muted">{t('soundChanges.output')}</th
                ></tr
              ></thead
            >
          {/if}
          <tbody
            >{#each orthoResults as r, ri (ri)}<tr
                ><td class="data">{r.w}</td>{#each stageNames as sn (sn)}<td class="data muted"
                    ><StressText text={r.stages.find((x) => x.name === sn)?.form ?? ''} /></td
                  >{/each}<td class="data out"><StressText text={r.out} /></td></tr
              >{/each}</tbody
          >
        </table>
      {/if}
    </div>
    {#if lang.orthographies.length > 1}
      <button class="btn sm danger" onclick={() => removeOrtho(o)}
        ><Trash2 size={14} />{t('common.delete')}</button
      >
    {/if}
  </Portal>
{/if}

<style>
  .class-editor {
    border-color: var(--accent);
  }
  .class-fields {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 12px;
  }
  .class-fields label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 160px;
  }
  .class-fields label.grow {
    flex: 1 1 260px;
  }
  .class-fields label > span:first-child {
    color: var(--text-2);
    font-size: 12px;
  }
  .class-fields .input {
    width: 100%;
    min-width: 0;
  }
  .class-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .class-summary {
    cursor: pointer;
  }
  .class-summary[aria-disabled='true'] {
    cursor: default;
  }
  .class-summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .class-summary-main {
    flex-wrap: wrap;
  }
  .class-summary-main > .data {
    overflow-wrap: anywhere;
  }
  .spelling-rules.card {
    padding: 14px;
    flex: none;
  }
  .spelling-rules h3 {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0;
    font-size: 14px;
  }
  .spelling-rules p {
    margin: 10px 0 0;
  }
  .spelling-table-wrap {
    max-height: 300px;
    overflow: auto;
    margin-block-start: 10px;
  }
  .spelling-table {
    width: 100%;
    table-layout: fixed;
  }
  .spelling-table th:first-child,
  .spelling-table td:first-child {
    width: 58px;
    text-align: center;
  }
  .spelling-table th:nth-child(3),
  .spelling-table .arrow {
    width: 30px;
    text-align: center;
  }
  .spelling-table th:last-child,
  .spelling-table .row-state {
    width: 110px;
  }
  .spelling-table input:not([type='checkbox']) {
    width: 100%;
    min-width: 0;
  }
  .spelling-table .row-state {
    white-space: normal;
  }
  .spelling-table .duplicate {
    background: var(--accent-soft);
  }
  .page {
    padding: 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100%;
  }
  .page-head {
    gap: 10px;
    flex-wrap: wrap;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding-inline-end: 4px;
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .inventory-heading {
    flex-wrap: wrap;
  }
  .inventory-heading h3 {
    flex-basis: max-content;
  }
  .manual-add {
    display: flex;
    align-items: stretch;
    max-inline-size: 100%;
    gap: 6px;
    margin-inline-start: auto;
  }
  .manual-add > .btn,
  .manual {
    min-block-size: 28px;
  }
  .manual {
    inline-size: 160px;
    min-inline-size: 0;
    padding: 2px 8px;
    font-size: 15px;
    line-height: 1.35;
  }
  .manual::placeholder {
    font-family: var(--font-ui);
    font-size: 13px;
    color: var(--text-3);
  }

  .inv-row {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    border-radius: var(--radius-sm);
    padding: 4px 6px;
    margin-block: -3px;
    min-block-size: 36px;
    flex-wrap: nowrap;
  }
  .inv-row .chips {
    min-inline-size: 0;
    flex: 1;
    align-self: stretch;
  }
  .inv-row .chip[draggable='true'] {
    cursor: grab;
  }
  .inv-row.accepting,
  .inv-row:has(.empty-target) {
    outline: 1px dashed var(--border-strong);
    outline-offset: -1px;
  }
  .inv-row.landing {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
    background: var(--accent-soft);
  }
  .inv-row.landing .lbl,
  .inv-row.landing .empty-target {
    color: var(--accent-text);
  }
  .empty-target {
    padding-block: 4px;
  }
  .lbl {
    width: 60px;
    flex: none;
    padding-top: 6px;
  }
  .lbl.nonpulmonic-group {
    width: auto;
    min-inline-size: 60px;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    cursor: pointer;
    font-size: 15px;
  }
  .chip:hover,
  .chip.active {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .chip.big {
    font-size: 14px;
    padding: 4px 12px;
  }
  .chip .x {
    border: 0;
    background: none;
    padding: 0 0 0 2px;
    cursor: pointer;
    color: var(--text-3);
    display: grid;
    place-items: center;
  }
  .chip.gen {
    cursor: default;
  }
  .chip .x.add {
    color: var(--accent-text);
  }
  .sym {
    min-width: 30px;
    height: 28px;
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elev);
    font-family: var(--font-data);
    font-size: 16px;
    cursor: pointer;
    color: var(--text-3);
  }
  .sym:hover {
    border-color: var(--accent);
  }
  .sym.in {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
    font-weight: 600;
  }
  .ph {
    display: inline-block;
    width: 30px;
  }
  .empty-sym {
    border-color: transparent;
    background: transparent;
  }
  .empty-sym span {
    opacity: 0;
  }
  .empty-sym:hover,
  .empty-sym:focus-visible {
    border: 1px dashed var(--accent);
    background: var(--accent-soft);
    outline-offset: 2px;
  }
  .empty-sym:hover span,
  .empty-sym:focus-visible span {
    opacity: 1;
  }
  .impossible {
    height: 28px;
    vertical-align: middle;
    background: var(--bg-sunken);
  }
  .table-wrap {
    overflow-x: auto;
  }
  .chart {
    border-collapse: collapse;
    font-size: 11px;
  }
  .chart th {
    font-weight: 500;
    color: var(--text-2);
    padding: 2px 4px;
    text-align: start;
    white-space: nowrap;
  }
  .chart thead th {
    text-align: center;
    border-bottom: 1px solid var(--border);
  }
  .chart td {
    padding: 2px 3px;
    white-space: nowrap;
    border-bottom: 1px solid var(--border);
  }
  .wrap {
    flex-wrap: wrap;
    gap: 4px;
  }
  .definition-heading {
    flex-wrap: wrap;
    row-gap: 8px;
  }
  .definition-heading .btn {
    white-space: normal;
    text-align: start;
  }
  .cls {
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .cname {
    width: 110px;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .query {
    gap: 6px;
    flex-wrap: wrap;
  }
  .query .chip {
    font-size: 12px;
    padding: 1px 6px;
  }
  .select.tiny {
    width: 130px;
    padding-top: 2px;
    padding-bottom: 2px;
  }
  .ortho {
    gap: 10px;
  }
  .editor-area {
    flex: 1;
    min-height: 300px;
    display: flex;
    flex-direction: column;
  }
  .src {
    height: 420px;
    display: flex;
  }
  .form {
    max-width: 900px;
  }
  .grid2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 16px;
  }
  .field {
    margin: 0;
  }
  .field.phoneme-field {
    margin-block-end: 16px;
  }
  .field.phoneme-field > span {
    font-weight: 600;
    margin-block-end: 2px;
  }
  .field > span {
    font-size: 12px;
    color: var(--text-2);
  }
  .check {
    gap: 8px;
  }
  .kv {
    gap: 6px;
    margin-bottom: 4px;
  }
  .dim {
    inline-size: clamp(76px, 30%, 112px);
    flex: none;
    color: var(--text-2);
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
  }
  .feature-dimension {
    font-family: var(--font-ui);
    line-height: 1.35;
  }
  .kv :global(.input) {
    min-inline-size: 0;
  }
  .num {
    width: 80px;
  }
  .res {
    border-collapse: collapse;
    font-size: 13px;
  }
  .res td {
    padding: 2px 10px 2px 0;
  }
  .res .out {
    color: var(--accent-text);
  }
  /* 检视器里按阶段分列的测试表：表头和各格都居中 */
  .res.stages {
    width: 100%;
  }
  .res.stages th,
  .res.stages td {
    text-align: center;
    padding: 2px 6px;
  }
  .custom-stress {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .custom-stress .err {
    color: var(--danger);
    margin: 0;
  }
  .custom-stress .warn-text {
    color: var(--warn);
    margin: 0;
  }
  .badge.warn {
    background: var(--warn-soft);
    color: var(--warn);
    margin-inline-end: 4px;
  }
  .big {
    font-size: 22px;
  }
  .self-start {
    align-self: flex-start;
  }
  .tones {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
