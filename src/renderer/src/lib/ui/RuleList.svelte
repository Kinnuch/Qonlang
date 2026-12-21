<script lang="ts">
  import DefinitionKindPicker from './DefinitionKindPicker.svelte'
  import { ruleMsg } from '$lib/ui/engineText'
  import { onDestroy, tick, type Snippet } from 'svelte'
  import SoundFeatureFields from './SoundFeatureFields.svelte'
  import { soundFeatureMembers, validSoundFeatureName } from '$lib/core/soundFeatures'
  import { moveRuleBlock, ruleEdgeScroll } from '$lib/core/ruleMove'
  import { matchText, parseQuery } from '$lib/core/query'
  /**
   * 规则列表视图：把规则文本投影成可逐条编辑的卡片。
   * 文本仍是唯一真值；这里的每个改动都换算成对某一行的替换 / 插入 / 删除。
   * 单击选中（联动测试台预览），双击或铅笔进入编辑。
   */
  import { t } from '$lib/i18n/index.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { deletable } from '$lib/ui/deletable'
  import {
    ExampleWordIndex,
    type ExampleInput,
    type RuleExample,
    type ExampleWordSource
  } from '$lib/engine/sca/lexiconSample'
  import { findRuleExample } from './ruleExample.svelte'
  import HelpDot from './HelpDot.svelte'
  import StressRuleEditor from './StressRuleEditor.svelte'
  import { describeClause, describeSplit } from './stressSummary'
  import { sortable } from './sortable.svelte'
  import { fiveRows } from './fiveRows'
  import {
    formatRule,
    formatMarker,
    formatClassLine,
    formatClassMembers,
    formatReplacementLine,
    formatFeatureLine,
    formatStressLine,
    formatSimultaneousStart,
    parseClassLine,
    parseReplacementLine,
    parseStressText,
    ruleOrdinals,
    diffSpan,
    type FeatureLine,
    type ParsedLine,
    type ParsedRule,
    type RuleDraft,
    type RuleProgram,
    type RunOptions,
    type StressLine,
    type SimultaneousGroup
  } from '$lib/engine/sca'
  import {
    Plus,
    Trash2,
    ChevronUp,
    ChevronDown,
    Copy,
    Check,
    X,
    AlertTriangle,
    Pencil,
    RotateCcw,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    Link2,
    GripVertical
  } from '@lucide/svelte'
  import { sectionCollapsed, setSectionsCollapsed, toggleSection } from './section.svelte'

  let {
    text = $bindable(''),
    program,
    query = '',
    hits = new Map<number, number>(),
    selectedLine = $bindable<number | null>(null),
    onchange,
    foldKey = '',
    onopenref,
    sampleLanguageId = null,
    sampleInput = 'both',
    sampleOrthoId,
    sampleSource,
    sampleSourceKey = '',
    sampleRunOptions = {},
    mappingTitle = '',
    mappingHint = '',
    mappingActions,
    mappingContent
  }: {
    text?: string
    program: RuleProgram | null
    /** 顶栏搜索：只显示原文含它的行 */
    query?: string
    hits?: Map<number, number>
    selectedLine?: number | null
    onchange?: () => void
    /** 各阶段收起状态记在本机时用的名字（规则集 id 这类），不同的规则列表各记各的 */
    foldKey?: string
    /** 点「打开」跳到被引用的那套音变（`-@` 引用行上才有） */
    onopenref?: (name: string) => void
    sampleLanguageId?: string | null
    sampleInput?: ExampleInput
    sampleOrthoId?: string
    sampleSource?: ExampleWordSource
    sampleSourceKey?: string
    mappingTitle?: string
    mappingHint?: string
    mappingActions?: Snippet
    mappingContent?: Snippet
    sampleRunOptions?: RunOptions
  } = $props()

  const ordinals = $derived(program ? ruleOrdinals(program) : new Map<number, number>())

  /** 阶段收起记在本机：按这个列表的 foldKey 和阶段名记 */
  const stageFoldId = (name: string): string => `rules.stage:${foldKey}:${name}`

  // ───── 文本行操作 ─────
  function lines(): string[] {
    return text.split('\n')
  }
  function commit(ls: string[]): void {
    text = ls.join('\n')
    onchange?.()
  }
  function replaceLine(line: number, s: string): void {
    const ls = lines()
    ls[line - 1] = s
    commit(ls)
  }
  function insertAfter(line: number, s: string): number {
    const ls = lines()
    if (line <= 0 && ls.length === 1 && ls[0] === '') {
      ls[0] = s
      commit(ls)
      return 1
    }
    ls.splice(line, 0, s)
    remapOpenLines((n) => (n > line ? n + 1 : n))
    commit(ls)
    return line + 1
  }
  function deleteLine(line: number): void {
    const ls = lines()
    ls.splice(line - 1, 1)
    remapOpenLines((n) => (n === line ? null : n > line ? n - 1 : n))
    commit(ls.length ? ls : [''])
  }
  // ───── 拖动：同一段里换位置，也可以拖到别的阶段 ─────
  let dragLine = $state<number | null>(null)
  let dragEndLine = $state<number | null>(null)
  let listRoot = $state<HTMLElement | null>(null)
  let dragSnapshot: { text: string; owner: unknown; key: string } | null = null
  let dragPoint: { x: number; y: number } | null = null
  let scrollFrame = 0
  let dropStage = $state<number | null>(null)
  /** 松手会插到哪一行前面：拖动时那儿空出一行，用户一眼看得到落点 */
  let dropBefore = $state<number | null>(null)
  /** 把某一行挪到 before 那一行前面（before 比末行大就是放到最后） */
  function moveLineBefore(from: number, before: number): void {
    if (projectState.readOnly) return
    const moved = moveRuleBlock(text, from, from, before)
    if (!moved) return
    remapOpenLines((n) => moved.lineMap.get(n) ?? null)
    text = moved.text
    onchange?.()
  }
  function endDrag(): void {
    dragLine = null
    dragEndLine = null
    dropStage = null
    dropBefore = null
    dragSnapshot = null
    dragPoint = null
    cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
  }
  function beginDrag(event: DragEvent, line: number, end = line): void {
    if (
      projectState.readOnly ||
      (event.target as Element)?.closest('input,textarea,select,[contenteditable]')
    ) {
      event.preventDefault()
      return
    }
    dragLine = line
    dragEndLine = end
    dragSnapshot = { text, owner: projectState.project, key: foldKey }
    dragPoint = { x: event.clientX, y: event.clientY }
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', String(line))
    }
    scrollFrame = requestAnimationFrame(scrollDrag)
  }
  function updateDrop(host: HTMLElement, y: number): void {
    const index = Number(host.dataset.ruleSection)
    const section = sections[index]
    if (!section) return
    dropStage = index
    let before = dropTargetLine(host, y, section.endLine + 1)
    const kind = program?.lines.find((item) => item.line === dragLine)?.kind
    if (dragEndLine !== dragLine || (kind !== 'rule' && kind !== 'comment' && kind !== 'feature')) {
      // 同时组不能嵌套；整组落在另一组内时，选择更近的组外边界。
      for (const item of program?.lines ?? [])
        if (
          item.kind === 'simultaneous-start' &&
          before > item.line &&
          before <= item.group.endLine
        )
          before =
            before - item.line < item.group.endLine + 1 - before
              ? item.line
              : item.group.endLine + 1
    }
    dropBefore = before
  }
  function scrollDrag(): void {
    if (dragLine === null || !dragPoint || !listRoot) return
    for (let host: HTMLElement | null = listRoot; host; host = host.parentElement) {
      if (
        host.scrollHeight <= host.clientHeight ||
        !/(auto|scroll)/.test(getComputedStyle(host).overflowY)
      )
        continue
      const box = host.getBoundingClientRect()
      if (dragPoint.x < box.left || dragPoint.x > box.right) continue
      const amount = ruleEdgeScroll(
          dragPoint.y,
          Math.max(0, box.top),
          Math.min(innerHeight, box.bottom)
        ),
        old = host.scrollTop
      host.scrollTop += amount
      if (host.scrollTop !== old) break
    }
    const under = document
      .elementFromPoint(dragPoint.x, dragPoint.y)
      ?.closest<HTMLElement>('[data-rule-section]')
    if (under && listRoot.contains(under)) updateDrop(under, dragPoint.y)
    scrollFrame = requestAnimationFrame(scrollDrag)
  }
  onDestroy(endDrag)
  function dropOnLine(before: number): void {
    const from = dragLine,
      end = dragEndLine,
      snapshot = dragSnapshot
    endDrag()
    if (
      from === null ||
      end === null ||
      !snapshot ||
      projectState.readOnly ||
      snapshot.text !== text ||
      snapshot.owner !== projectState.project ||
      snapshot.key !== foldKey
    )
      return
    const moved = moveRuleBlock(text, from, end, before)
    if (!moved) return
    remapOpenLines((n) => moved.lineMap.get(n) ?? null)
    text = moved.text
    onchange?.()
  }
  /** 现在这个占位空白把它后面的内容推下去了多少（自身高度 + 上下外边距 + 栏间距） */
  function gapShift(host: HTMLElement): number {
    const el = host.querySelector<HTMLElement>('.drop-gap')
    if (!el) return 0
    const cs = getComputedStyle(el)
    const my = (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0)
    return el.getBoundingClientRect().height + my + (parseFloat(getComputedStyle(host).rowGap) || 0)
  }
  /**
   * 按指针的高度算落点，不看鼠标底下压着哪一行：占位空白一出现就把下面的行推开，
   * 再照「鼠标在哪一行上」判断的话，推开与没推开会互相触发，看着就是一直在抖。
   * 所以量位置时先把被推开的那段高度补回去，算出来的落点就跟占位在不在无关了。
   */
  function dropTargetLine(host: HTMLElement, y: number, end: number): number {
    const shift = gapShift(host)
    for (const el of host.querySelectorAll<HTMLElement>('[data-line]')) {
      const line = Number(el.dataset.line)
      if (!Number.isFinite(line)) continue
      const b = el.getBoundingClientRect()
      const top = dropBefore !== null && dropBefore <= line ? b.top - shift : b.top
      if (y < top + b.height / 2) return line
    }
    return end
  }
  /** 松手真能挪位置才空出一行：落回自己原来的地方等于没动，不必让人以为会变 */
  function gapAt(line: number): boolean {
    return (
      dragLine !== null &&
      dropBefore === line &&
      !(line >= dragLine && line <= (dragEndLine ?? dragLine) + 1)
    )
  }

  /** 圆框拖到另一个圆框上：这一行挪到那一行的位置（往后拖放在它后面，往前拖放在它前面） */
  function moveLineOnto(from: number, onto: number): void {
    if (from === onto) return
    moveLineBefore(from, from < onto ? onto + 1 : onto)
  }
  const chipGroup = `rulechips-${Math.random().toString(36).slice(2, 8)}`

  function swapLines(a: number, b: number): void {
    const ls = lines()
    if (a < 1 || b < 1 || a > ls.length || b > ls.length) return
    ;[ls[a - 1], ls[b - 1]] = [ls[b - 1], ls[a - 1]]
    remapOpenLines((n) => (n === a ? b : n === b ? a : n))
    commit(ls)
  }

  // ───── 分组：按阶段标记切段 ─────
  interface Section {
    marker: (ParsedLine & { kind: 'marker' }) | null
    items: ParsedLine[]
    endLine: number
  }
  const pq = $derived(parseQuery(query))
  const needle = $derived(pq.terms.length > 0)
  const lineHit = (raw: string): boolean => matchText(pq, [raw])
  const sections = $derived.by((): Section[] => {
    if (!program) return []
    const out: Section[] = []
    let cur: Section = { marker: null, items: [], endLine: 0 }
    for (const l of program.lines) {
      if (l.kind === 'class' || l.kind === 'replacement') continue
      if (l.kind === 'marker') {
        if (cur.marker || cur.items.some((x) => x.kind !== 'blank')) out.push(cur)
        cur = { marker: l, items: [], endLine: l.line }
        continue
      }
      if (lineHit(l.raw)) cur.items.push(l)
      cur.endLine = l.line
    }
    out.push(cur)
    // 搜索时空的阶段就别占地方了
    return needle ? out.filter((s) => s.items.length || (s.marker && lineHit(s.marker.raw))) : out
  })
  /** 有名字的阶段各自的收起 id；两个以上才给「全部收起 / 全部展开」 */
  const stageFoldIds = $derived(
    sections.filter((sec) => sec.marker).map((sec) => stageFoldId(sec.marker!.name))
  )
  const allStagesFolded = $derived(
    stageFoldIds.length > 0 && stageFoldIds.every((id) => sectionCollapsed(id))
  )
  const classLines = $derived(
    program ? program.lines.filter((l) => l.kind === 'class' && lineHit(l.raw)) : []
  )
  const digraphLines = $derived(
    program ? program.lines.filter((l) => l.kind === 'replacement' && lineHit(l.raw)) : []
  )
  const featureLines = $derived(
    program?.lines.filter(
      (line): line is FeatureLine => line.kind === 'feature' && lineHit(line.raw)
    ) ?? []
  )
  const classNames = $derived(program ? [...new Set(program.classes.keys())] : [])
  /** 规则里定义过的特征（插入时写成 [+名]、[-名]） */
  const featureNames = $derived(
    program?.featureNames ?? [
      ...new Set(
        program?.lines
          .filter((line): line is FeatureLine => line.kind === 'feature')
          .map((line) => line.name) ?? []
      )
    ]
  )

  // ───── 编辑状态 ─────
  let editingLine = $state<number | null>(null)
  let draft = $state<RuleDraft>({
    target: '',
    replacement: '',
    contexts: [{ left: '', right: '' }],
    exceptions: [],
    comment: ''
  })
  let lastField = $state<HTMLInputElement | null>(null)
  let editingMarker = $state<number | null>(null)
  let markerDraft = $state('')
  let editingClass = $state<number | null | 'new'>(null)
  let classDraft = $state({ name: '', members: '' })
  let editingDigraph = $state<number | null | 'new'>(null)
  let digraphDraft = $state({ from: '', to: '' })
  let editingStress = $state<number | null>(null)
  let stressDraft = $state({ level: 'primary' as 'primary' | 'secondary', text: '', comment: '' })
  let editingFeature = $state<number | 'new' | null>(null)
  let definitionButton = $state<HTMLButtonElement>()
  let choosingDefinition = $state(false)
  let featureDraft = $state({ sign: '+' as '+' | '-', name: '', members: '', comment: '' })
  let replayKey = $state(0)

  /** 行间插入、删除或调序后，选区和未提交的编辑表单仍指向原来的行。 */
  function remapOpenLines(remap: (line: number) => number | null): void {
    if (selectedLine !== null) selectedLine = remap(selectedLine)
    if (editingLine !== null) editingLine = remap(editingLine)
    if (editingMarker !== null) editingMarker = remap(editingMarker)
    if (editingStress !== null) editingStress = remap(editingStress)
    if (typeof editingFeature === 'number') editingFeature = remap(editingFeature)
    if (typeof editingClass === 'number') editingClass = remap(editingClass)
    if (typeof editingDigraph === 'number') editingDigraph = remap(editingDigraph)
  }

  function openRule(r: ParsedRule): void {
    editingLine = r.line
    selectedLine = r.line
    draft = {
      target: r.target,
      replacement: r.replacement,
      contexts: r.contexts.map((c) => ({ ...c })),
      exceptions: r.exceptions.map((c) => ({ ...c })),
      comment: r.comment
    }
    if (draft.contexts.length === 0) draft.contexts = [{ left: '', right: '' }]
  }
  function saveRule(): void {
    if (editingLine == null) return
    replaceLine(editingLine, formatRule($state.snapshot(draft) as RuleDraft))
    editingLine = null
  }
  function addRuleAfter(line: number): void {
    const l = insertAfter(line, ' > ')
    editingLine = l
    selectedLine = l
    draft = {
      target: '',
      replacement: '',
      contexts: [{ left: '', right: '' }],
      exceptions: [],
      comment: ''
    }
  }
  function addStageAfter(line: number): void {
    const l = insertAfter(line, formatMarker(t('soundChanges.unnamedStage')))
    editingMarker = l
    markerDraft = t('soundChanges.unnamedStage')
  }
  function addSimultaneousAfter(line: number): void {
    if (projectState.readOnly) return
    const ls = lines()
    ls.splice(line, 0, formatSimultaneousStart(t('soundChanges.simultaneousUnnamed')), '-)')
    remapOpenLines((n) => (n > line ? n + 2 : n))
    commit(ls)
  }
  async function renameSimultaneous(group: SimultaneousGroup): Promise<void> {
    if (projectState.readOnly) return
    const original = text,
      owner = projectState.project,
      key = foldKey
    const name = await ui.prompt(t('soundChanges.simultaneousName'), group.name)
    if (
      name === null ||
      text !== original ||
      projectState.project !== owner ||
      foldKey !== key ||
      projectState.readOnly
    )
      return
    replaceLine(group.line, formatSimultaneousStart(name))
  }
  function removeSimultaneous(group: SimultaneousGroup, contents: boolean): void {
    if (projectState.readOnly) return
    const ls = lines()
    const from = group.line,
      to = group.endLine
    if (contents) {
      ls.splice(from - 1, to - from + 1)
      remapOpenLines((n) => (n < from ? n : n <= to ? null : n - (to - from + 1)))
    } else {
      ls.splice(to - 1, 1)
      ls.splice(from - 1, 1)
      remapOpenLines((n) => (n === from || n === to ? null : n > to ? n - 2 : n > from ? n - 1 : n))
    }
    commit(ls.length ? ls : [''])
  }
  const groupableNext = $derived.by(() => {
    const result = new Map<number, ParsedRule>()
    let previous: ParsedRule | null = null
    for (const line of program?.lines ?? []) {
      if (line.kind === 'blank' || line.kind === 'comment') continue
      if (line.kind === 'rule' && !line.simultaneous) {
        if (previous) result.set(previous.line, line)
        previous = line
      } else previous = null
    }
    return result
  })
  function groupWithNext(rule: ParsedRule): void {
    if (projectState.readOnly || rule.simultaneous || !program) return
    const next = groupableNext.get(rule.line)
    if (!next) return
    const ls = lines()
    ls.splice(next.line, 0, '-)')
    ls.splice(rule.line - 1, 0, formatSimultaneousStart(t('soundChanges.simultaneousUnnamed')))
    remapOpenLines((n) => (n < rule.line ? n : n <= next.line ? n + 1 : n + 2))
    commit(ls)
  }
  function openStress(st: StressLine): void {
    editingStress = st.line
    stressDraft = { level: st.level, text: st.text, comment: st.comment }
  }
  function addStressAfter(line: number): void {
    const text = '-2 , -3'
    const l = insertAfter(line, formatStressLine('primary', parseStressText(text)))
    editingStress = l
    stressDraft = { level: 'primary', text, comment: '' }
  }
  function saveStress(): void {
    if (editingStress == null) return
    const d = parseStressText(stressDraft.text)
    replaceLine(editingStress, formatStressLine(stressDraft.level, d, stressDraft.comment))
    editingStress = null
  }
  function openFeature(f: FeatureLine): void {
    if (projectState.readOnly) return
    choosingDefinition = false
    editingClass = null
    editingFeature = f.line
    featureDraft = { sign: f.sign, name: f.name, members: f.members.join(' '), comment: f.comment }
    void tick().then(() =>
      listRoot?.querySelector('[data-local-feature-editor]')?.scrollIntoView({ block: 'nearest' })
    )
  }
  function addFeature(): void {
    if (projectState.readOnly) return
    choosingDefinition = false
    editingClass = null
    editingFeature = 'new'
    featureDraft = { sign: '+', name: '', members: '', comment: '' }
  }
  function declarationEnd(): number {
    if (!text.trim()) return 0
    let end = 0
    for (const line of program?.lines ?? []) {
      if (!['blank', 'comment', 'class', 'replacement', 'feature'].includes(line.kind)) break
      end = line.line
    }
    return end
  }
  function saveFeature(): void {
    if (
      projectState.readOnly ||
      editingFeature == null ||
      !validSoundFeatureName(featureDraft.name.trim())
    )
      return
    const value = formatFeatureLine(
      featureDraft.sign,
      featureDraft.name.trim(),
      soundFeatureMembers(featureDraft.members),
      featureDraft.comment
    )
    if (editingFeature === 'new') insertAfter(declarationEnd(), value)
    else replaceLine(editingFeature, value)
    editingFeature = null
  }
  function removeRule(line: number): void {
    if (editingLine === line) editingLine = null
    if (selectedLine === line) selectedLine = null
    deleteLine(line)
  }
  function duplicateRule(r: ParsedRule): void {
    insertAfter(r.line, r.raw)
  }
  function moveMapping(line: number, dir: -1 | 1): void {
    const next = program?.lines.find((item) => item.line === line + dir)
    if (next?.kind === 'simultaneous-start' || next?.kind === 'simultaneous-end') {
      moveLineBefore(line, dir === 1 ? next.group.endLine + 1 : next.group.line)
    } else moveRule(line, dir)
  }
  function moveRule(line: number, dir: -1 | 1): void {
    const ls = lines()
    const other = line + dir
    if (other < 1 || other > ls.length) return
    swapLines(line, other)
  }
  async function writeNote(line: number, existing = false): Promise<void> {
    if (projectState.readOnly) return
    const original = text,
      owner = projectState.project,
      key = foldKey
    const raw = existing ? lines()[line - 1] : ''
    const prefix = raw.match(/^\s*[;#]\s?/)?.[0] ?? '; '
    const value = await ui.prompt(
      t(existing ? 'soundChanges.lineComment' : 'soundChanges.addLineComment'),
      raw.slice(existing ? prefix.length : 0)
    )
    if (
      !value?.trim() ||
      text !== original ||
      projectState.project !== owner ||
      key !== foldKey ||
      projectState.readOnly
    )
      return
    const content = value.trim().replace(/[\r\n]+/g, ' ')
    if (existing) replaceLine(line, prefix + content)
    else insertAfter(original ? line : 0, '; ' + content)
  }
  function removeNote(line: number): void {
    if (projectState.readOnly) return
    removeRule(line)
  }
  function insertClassName(name: string): void {
    insertToken(name.length === 1 ? name : `{${name}}`)
  }
  function insertToken(token: string): void {
    const el = lastField
    if (!el) return
    const s = el.selectionStart ?? el.value.length
    const e = el.selectionEnd ?? s
    const v = el.value
    el.value = v.slice(0, s) + token + v.slice(e)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.focus()
    el.setSelectionRange(s + token.length, s + token.length)
  }

  function describeCtx(r: ParsedRule): string {
    const ctx = r.contexts.filter((c) => c.left || c.right)
    if (!ctx.length) return t('soundChanges.anyEnv')
    return ctx.map((c) => `${c.left}_${c.right}`).join(' , ')
  }

  const selectedRule = $derived.by(() => {
    if (!program || selectedLine == null) return null
    return (
      program.steps.find((s): s is ParsedRule => s.kind === 'rule' && s.line === selectedLine) ??
      null
    )
  })
  const wordIndex = $derived.by(() => {
    const project = projectState.project
    // 打开、撤销或修改工程后丢弃旧结果；只在选中规则时按需读取词条。
    void project?.meta.updatedAt
    void project?.lexemes.length
    void sampleSourceKey
    void sampleRunOptions
    return new ExampleWordIndex(
      sampleLanguageId && project ? project.lexemes : [],
      sampleLanguageId ?? '',
      sampleInput,
      sampleOrthoId,
      sampleSource
    )
  })
  let preview = $state.raw<RuleExample | null>(null)
  let previewFailed = $state(false)
  const diff = $derived(preview?.sample ? diffSpan(preview.sample, preview.after) : null)
  $effect(() => {
    preview = null
    previewFailed = false
    if (program && selectedRule && editingLine === null) {
      return findRuleExample(
        wordIndex,
        program,
        selectedRule,
        (result) => {
          preview = result
          previewFailed = result === null
        },
        sampleRunOptions
      )
    }
    return undefined
  })

  // 音类
  function openClass(line: number | 'new'): void {
    if (projectState.readOnly) return
    choosingDefinition = false
    editingFeature = null
    editingClass = line
    if (line === 'new') classDraft = { name: '', members: '' }
    else {
      const p = parseClassLine(lines()[line - 1])
      classDraft = {
        name: p?.name ?? '',
        members: p ? formatClassMembers(p.members) : ''
      }
    }
  }
  function saveClass(): void {
    const name = classDraft.name.trim().replace(/^\{|\}$/g, '')
    if (!name) return
    const membersRaw = classDraft.members.trim()
    const members = /[\s,]/.test(membersRaw)
      ? membersRaw.split(/[\s,]+/).filter(Boolean)
      : Array.from(membersRaw)
    const s = formatClassLine(name, members)
    if (editingClass === 'new') {
      const last = classLines[classLines.length - 1]
      insertAfter(last ? last.line : 0, s)
    } else if (editingClass != null) replaceLine(editingClass, s)
    editingClass = null
  }
  function openDigraph(line: number | 'new'): void {
    editingDigraph = line
    if (line === 'new') digraphDraft = { from: '', to: '' }
    else {
      const p = parseReplacementLine(lines()[line - 1])
      digraphDraft = { from: p?.from ?? '', to: p?.to ?? '' }
    }
  }
  function saveDigraph(): void {
    if (!digraphDraft.to.trim()) return
    const s = formatReplacementLine(digraphDraft.from, digraphDraft.to)
    if (editingDigraph === 'new') {
      const last = digraphLines[digraphLines.length - 1] ?? classLines[classLines.length - 1]
      insertAfter(last ? last.line : 0, s)
    } else if (editingDigraph != null) replaceLine(editingDigraph, s)
    editingDigraph = null
  }

  const lastLine = $derived(program ? Math.max(0, ...program.lines.map((l) => l.line)) : 0)
</script>

{#snippet insertChips()}
  <div class="chips insert" use:fiveRows>
    <span class="small muted">{t('soundChanges.insertClass')}</span>
    <button class="chip sym" title={t('stressRule.sigmaTip')} onclick={() => insertToken('σ')}
      >σ</button
    >
    <button class="chip sym" title={t('stressRule.stressTip')} onclick={() => insertToken('ˈ')}
      >ˈ</button
    >
    {#each featureNames as f (f)}
      <button class="chip feat" onclick={() => insertToken(`[+${f}]`)}>[+{f}]</button>
      <button class="chip feat" onclick={() => insertToken(`[-${f}]`)}>[-{f}]</button>
    {/each}
    {#each classNames as c (c)}
      <button class="chip" onclick={() => insertClassName(c.replace(/^\{|\}$/g, ''))}>{c}</button>
    {/each}
  </div>
{/snippet}

{#snippet stressForm(line: number)}
  <div class="form card">
    <div class="form-row">
      <label class="f">
        <span>{t('stressRule.level')}</span>
        <select class="select" bind:value={stressDraft.level}>
          <option value="primary">{t('stressRule.primary')}</option>
          <option value="secondary">{t('stressRule.secondary')}</option>
        </select>
      </label>
      <HelpDot tip={t('stressRule.hint')} />
    </div>
    <StressRuleEditor
      value={stressDraft.text}
      onchange={(text) => (stressDraft.text = text)}
      onfocusfield={(el) => (lastField = el)}
    />
    <label class="f">
      <span>{t('soundChanges.comment')}</span>
      <input class="input" bind:value={stressDraft.comment} />
    </label>
    {@render insertChips()}
    <div class="row">
      <button class="btn primary sm" onclick={saveStress}
        ><Check size={14} />{t('soundChanges.done')}</button
      >
      <button class="btn ghost sm" onclick={() => (editingStress = null)}
        >{t('common.cancel')}</button
      >
      <span class="grow"></span>
      <button
        class="btn ghost sm danger"
        onclick={() => {
          editingStress = null
          removeRule(line)
        }}><Trash2 size={14} />{t('soundChanges.deleteRule')}</button
      >
    </div>
  </div>
{/snippet}

{#snippet featureForm(line: number | 'new')}
  <div class="form card" data-local-feature-editor={line}>
    <SoundFeatureFields
      bind:sign={featureDraft.sign}
      bind:name={featureDraft.name}
      bind:members={featureDraft.members}
      disabled={projectState.readOnly}
    />
    {#if typeof line === 'number'}<span class="small muted"
        >{t('soundDefinitionScope.localFeatureLine', { line })}</span
      >{/if}
    <label class="f">
      <span>{t('soundChanges.comment')}</span>
      <input class="input" bind:value={featureDraft.comment} />
    </label>
    <div class="row">
      <button
        class="btn primary sm"
        data-local-feature-done
        disabled={projectState.readOnly || !validSoundFeatureName(featureDraft.name.trim())}
        onclick={saveFeature}><Check size={14} />{t('soundChanges.done')}</button
      >
      <button class="btn ghost sm" data-local-feature-cancel onclick={() => (editingFeature = null)}
        >{t('common.cancel')}</button
      >
      <span class="grow"></span>
      {#if typeof line === 'number'}<button
          class="btn ghost sm danger"
          onclick={() => {
            editingFeature = null
            removeRule(line)
          }}><Trash2 size={14} />{t('soundChanges.deleteRule')}</button
        >{/if}
    </div>
  </div>
{/snippet}

{#snippet ruleForm(line: number)}
  <div class="form card">
    <div class="form-row">
      <label class="f grow">
        <span>{t('soundChanges.target')}</span>
        <input
          class="input data"
          bind:value={draft.target}
          onfocus={(e) => (lastField = e.currentTarget)}
        />
      </label>
      <span class="arrow">→</span>
      <label class="f grow">
        <span>{t('soundChanges.replacement')}</span>
        <input
          class="input data"
          bind:value={draft.replacement}
          onfocus={(e) => (lastField = e.currentTarget)}
        />
      </label>
      <div class="quick">
        <button class="btn sm" onclick={() => (draft.replacement = '')}
          >{t('soundChanges.quickDelete')}</button
        >
        <button class="btn sm" onclick={() => (draft.replacement = '\\')}
          >{t('soundChanges.quickMetathesis')}</button
        >
        <button class="btn sm" onclick={() => (draft.replacement = '2')}
          >{t('soundChanges.quickGeminate')}</button
        >
      </div>
    </div>

    <div class="form-block">
      <span class="small muted">{t('soundChanges.contexts')}</span>
      {#each draft.contexts as c, i (i)}
        <div class="ctx-row">
          <input
            class="input data"
            placeholder={t('soundChanges.leftEnv')}
            bind:value={c.left}
            onfocus={(e) => (lastField = e.currentTarget)}
          />
          <span class="mono">_</span>
          <input
            class="input data"
            placeholder={t('soundChanges.rightEnv')}
            bind:value={c.right}
            onfocus={(e) => (lastField = e.currentTarget)}
          />
          <button
            class="btn ghost icon sm"
            title={t('common.delete')}
            disabled={draft.contexts.length === 1}
            onclick={() => draft.contexts.splice(i, 1)}><X size={14} /></button
          >
        </div>
      {/each}
      <div class="row">
        <button class="btn ghost sm" onclick={() => draft.contexts.push({ left: '', right: '' })}
          ><Plus size={14} />{t('soundChanges.addContext')}</button
        >
        <button class="btn ghost sm" onclick={() => draft.exceptions.push({ left: '', right: '' })}
          ><Plus size={14} />{t('soundChanges.addException')}</button
        >
      </div>
    </div>

    {#if draft.exceptions.length}
      <div class="form-block">
        <span class="small muted">{t('soundChanges.exception')}</span>
        {#each draft.exceptions as ex, i (i)}
          <div class="ctx-row">
            <input
              class="input data"
              placeholder={t('soundChanges.leftEnv')}
              bind:value={ex.left}
              onfocus={(e) => (lastField = e.currentTarget)}
            />
            <span class="mono">_</span>
            <input
              class="input data"
              placeholder={t('soundChanges.rightEnv')}
              bind:value={ex.right}
              onfocus={(e) => (lastField = e.currentTarget)}
            />
            <button
              class="btn ghost icon sm"
              title={t('common.delete')}
              onclick={() => draft.exceptions.splice(i, 1)}><X size={14} /></button
            >
          </div>
        {/each}
      </div>
    {/if}

    <label class="f">
      <span>{t('soundChanges.comment')}</span>
      <input class="input" bind:value={draft.comment} />
    </label>

    {@render insertChips()}
    <div class="row">
      <button class="btn primary sm" onclick={saveRule}
        ><Check size={14} />{t('soundChanges.done')}</button
      >
      <button class="btn ghost sm" onclick={() => (editingLine = null)}>{t('common.cancel')}</button
      >
      <HelpDot tip={t('soundChanges.formHint')} />
      <span class="grow"></span>
      <button class="btn ghost sm danger" onclick={() => removeRule(line)}
        ><Trash2 size={14} />{t('soundChanges.deleteRule')}</button
      >
    </div>
  </div>
{/snippet}

<svelte:window
  ondragenter={(event) => {
    if (dragLine !== null) dragPoint = { x: event.clientX, y: event.clientY }
  }}
  ondragover={(event) => {
    if (dragLine !== null) dragPoint = { x: event.clientX, y: event.clientY }
  }}
  ondragend={endDrag}
/>
<div class="list" bind:this={listRoot} data-rule-list>
  <!-- 音类与多合字母 -->
  <section class="decl">
    <div class="row decl-head">
      <h3 class="grow">
        {t('soundChanges.classes')}<HelpDot tip={t('soundDefinitionScope.localHint')} />
      </h3>
      <button
        class="btn ghost sm"
        bind:this={definitionButton}
        data-add-temporary-definition
        aria-haspopup="dialog"
        aria-expanded={choosingDefinition}
        disabled={projectState.readOnly || editingClass !== null || editingFeature !== null}
        onclick={() => (choosingDefinition = !choosingDefinition)}
        ><Plus size={14} />{t('soundDefinitionScope.addLocal')}</button
      >
    </div>
    <div class="chips wrap" use:fiveRows>
      {#each classLines as l, li (l.line)}
        {@const p = parseClassLine(l.raw)}
        {#if p}
          <button
            class="chip cls"
            class:active={editingClass === l.line}
            use:deletable={{ identity: l, remove: () => deleteLine(l.line) }}
            {...sortable(`${chipGroup}-classes`, li, (from, to) =>
              moveLineOnto(classLines[from].line, classLines[to].line)
            )}
            onclick={() => openClass(l.line)}
          >
            <b>{p.name.length === 1 ? p.name : `{${p.name}}`}</b><span class="data"
              >{p.members.some((m) => Array.from(m).length > 1)
                ? p.members.join(' ')
                : p.members.join('')}</span
            >
          </button>
        {/if}
      {/each}
      {#each featureLines as feature (feature.line)}
        <button
          class="chip feat"
          data-local-feature={feature.line}
          class:active={editingFeature === feature.line}
          disabled={projectState.readOnly}
          title={t('soundDefinitionScope.localFeatureLine', { line: feature.line })}
          use:deletable={{ identity: feature, remove: () => deleteLine(feature.line) }}
          onclick={() => openFeature(feature)}
        >
          <b>[{feature.sign}{feature.name}]</b><span class="data"
            >{feature.members.join(' ') || '∅'}</span
          ><span class="small muted">L{feature.line}</span>
        </button>
      {/each}
    </div>
    {#if choosingDefinition && definitionButton && !projectState.readOnly}
      <DefinitionKindPicker
        temporary
        anchor={definitionButton}
        onclass={() => openClass('new')}
        onfeature={addFeature}
        onclose={() => (choosingDefinition = false)}
      />
    {/if}
    {#if editingFeature !== null}{@render featureForm(editingFeature)}{/if}
    {#if editingClass !== null}
      <div class="mini-form card">
        <label class="f"
          ><span>{t('soundChanges.className')}</span><input
            class="input"
            data-local-class-name
            bind:value={classDraft.name}
          /><span class="hint">{t('soundChanges.classNameHint')}</span></label
        >
        <label class="f grow"
          ><span>{t('soundChanges.classMembers')}</span><input
            class="input data"
            data-local-class-members
            bind:value={classDraft.members}
          /><span class="hint">{t('soundChanges.membersHint')}</span></label
        >
        <div class="row">
          <button class="btn primary sm" data-local-class-done onclick={saveClass}
            ><Check size={14} />{t('soundChanges.done')}</button
          >
          <button class="btn ghost sm" data-local-class-cancel onclick={() => (editingClass = null)}
            >{t('common.cancel')}</button
          >
          {#if typeof editingClass === 'number'}
            {@const l = editingClass}
            <button
              class="btn ghost sm danger"
              onclick={() => {
                deleteLine(l)
                editingClass = null
              }}><Trash2 size={14} />{t('common.delete')}</button
            >
          {/if}
        </div>
      </div>
    {/if}

    <div class="row decl-head">
      <h3 class="grow">{t('soundChanges.digraphs')}</h3>
      <button class="btn ghost sm" onclick={() => openDigraph('new')}
        ><Plus size={14} />{t('soundChanges.addDigraph')}</button
      >
    </div>
    <div class="chips wrap" use:fiveRows>
      {#each digraphLines as l, li (l.line)}
        {@const p = parseReplacementLine(l.raw)}
        {#if p}
          <button
            class="chip cls"
            class:active={editingDigraph === l.line}
            use:deletable={{ identity: l, remove: () => deleteLine(l.line) }}
            {...sortable(`${chipGroup}-digraphs`, li, (from, to) =>
              moveLineOnto(digraphLines[from].line, digraphLines[to].line)
            )}
            onclick={() => openDigraph(l.line)}
          >
            {#if p.from}<span class="data">{p.from}</span><span class="muted">→</span>{/if}
            <span class="data">{p.to}</span>
            {#if !p.from}<span class="small muted">{t('sourceOrtho.atomic')}</span>{/if}
          </button>
        {/if}
      {/each}
    </div>
    {#if editingDigraph !== null}
      <div class="mini-form card">
        <label class="f"
          ><span>{t('soundChanges.digraphFrom')}</span><input
            class="input data"
            placeholder={t('sourceOrtho.atomicHint')}
            bind:value={digraphDraft.from}
          /></label
        >
        <label class="f"
          ><span>{t('soundChanges.digraphTo')}</span><input
            class="input data"
            bind:value={digraphDraft.to}
          /></label
        >
        <div class="row">
          <button class="btn primary sm" onclick={saveDigraph}
            ><Check size={14} />{t('soundChanges.done')}</button
          >
          <button class="btn ghost sm" onclick={() => (editingDigraph = null)}
            >{t('common.cancel')}</button
          >
          {#if typeof editingDigraph === 'number'}
            {@const l = editingDigraph}
            <button
              class="btn ghost sm danger"
              onclick={() => {
                deleteLine(l)
                editingDigraph = null
              }}><Trash2 size={14} />{t('common.delete')}</button
            >
          {/if}
        </div>
      </div>
    {/if}
  </section>

  <!-- 规则分段 -->
  {#if stageFoldIds.length > 1}
    <div class="row stage-tools">
      <span class="grow"></span>
      <button
        class="btn ghost sm"
        onclick={() => setSectionsCollapsed(stageFoldIds, !allStagesFolded)}
        >{#if allStagesFolded}<ChevronsUpDown size={14} />{t(
            'soundChanges.expandStages'
          )}{:else}<ChevronsDownUp size={14} />{t('soundChanges.collapseStages')}{/if}</button
      >
    </div>
  {/if}
  {#each sections as sec, si (sec.marker?.line ?? -si)}
    {@const folded = !!sec.marker && sectionCollapsed(stageFoldId(sec.marker.name))}
    <!-- 整段都能接住拖过来的规则：放在这一段的末尾；data-stage 供别处按阶段名滚过来定位 -->
    <section
      class="stage"
      class:drop={dropStage === si && dragLine !== null}
      data-stage={sec.marker?.name}
      data-rule-section={si}
      role="list"
      ondragover={(e) => {
        if (dragLine === null) return
        e.preventDefault()
        dragPoint = { x: e.clientX, y: e.clientY }
        updateDrop(e.currentTarget as HTMLElement, e.clientY)
      }}
      ondragleave={(e) => {
        // 真的移出这一段才清掉：在段里的行之间移动时 dragleave 也会冒上来
        const b = (e.currentTarget as HTMLElement).getBoundingClientRect()
        const out =
          e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom
        if (out && dropStage === si) {
          dropStage = null
          dropBefore = null
        }
      }}
      ondrop={(e) => {
        e.preventDefault()
        dropOnLine(dropBefore ?? sec.endLine + 1)
      }}
    >
      {#if sec.marker}
        {@const m = sec.marker}
        <div class="stage-head row">
          {#if editingMarker === m.line}
            <input
              class="input stage-input"
              bind:value={markerDraft}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  replaceLine(m.line, formatMarker(markerDraft, m.comment))
                  editingMarker = null
                }
                if (e.key === 'Escape') editingMarker = null
              }}
            />
            <button
              class="btn primary sm"
              onclick={() => {
                replaceLine(m.line, formatMarker(markerDraft, m.comment))
                editingMarker = null
              }}><Check size={14} /></button
            >
            <button class="btn ghost icon sm" onclick={() => (editingMarker = null)}
              ><X size={14} /></button
            >
            <button
              class="btn ghost icon sm danger"
              title={t('common.delete')}
              onclick={() => {
                deleteLine(m.line)
                editingMarker = null
              }}><Trash2 size={14} /></button
            >
          {:else}
            <button
              class="stage-fold"
              title={folded ? t('common.expand') : t('common.collapse')}
              aria-expanded={!folded}
              onclick={() => toggleSection(stageFoldId(m.name))}
              >{#if folded}<ChevronRight size={15} />{:else}<ChevronDown size={15} />{/if}</button
            >
            <button
              class="stage-name"
              onclick={() => {
                editingMarker = m.line
                markerDraft = m.name
              }}>-* {m.name}</button
            >
            {#if m.comment}<span class="small muted">{m.comment}</span>{/if}
            {#if folded}<button
                class="small muted stage-count"
                onclick={() => toggleSection(stageFoldId(m.name))}
                >{t('soundChanges.stageItems', { n: sec.items.length })}</button
              >{/if}
          {/if}
          <span class="grow"></span>
          <button
            class="btn ghost icon sm"
            title={t('soundChanges.moveUp')}
            onclick={() => moveRule(m.line, -1)}><ChevronUp size={14} /></button
          >
          <button
            class="btn ghost icon sm"
            title={t('soundChanges.moveDown')}
            onclick={() => moveRule(m.line, 1)}><ChevronDown size={14} /></button
          >
        </div>
      {:else if sections.length > 1}
        <div class="stage-head row">
          <span class="small muted">{t('soundChanges.beforeFirstStage')}</span>
        </div>
      {/if}

      {#each folded ? [] : sec.items as item (item.line)}
        {#if gapAt(item.line)}
          <div class="drop-gap"></div>
        {/if}
        {#if item.kind === 'mapping'}
          <div
            class="card mapping-block"
            data-line={item.line}
            data-mapping-block={item.block.directive}
            role="listitem"
          >
            <div class="row wrap mapping-head">
              <span
                class="mapping-handle"
                role="img"
                aria-label={mappingTitle}
                draggable={!projectState.readOnly}
                ondragstart={(e) => beginDrag(e, item.line)}
                ondragend={endDrag}
              >
                <GripVertical size={15} />
              </span>
              <strong>{mappingTitle}</strong><code>{item.block.directive}</code>
              <HelpDot
                tip={[mappingHint, t('phonology.mappingOrderHint')].filter(Boolean).join('\n')}
              /><span class="grow"></span>
              {@render mappingActions?.()}
              <button
                class="btn ghost icon sm"
                title={t('soundChanges.moveUp')}
                disabled={projectState.readOnly || item.line <= 1}
                onclick={() => moveMapping(item.line, -1)}><ChevronUp size={14} /></button
              >
              <button
                class="btn ghost icon sm"
                title={t('soundChanges.moveDown')}
                disabled={projectState.readOnly || item.line >= lastLine}
                onclick={() => moveMapping(item.line, 1)}><ChevronDown size={14} /></button
              >
            </div>
            {@render mappingContent?.()}
          </div>
        {:else if item.kind === 'rule'}
          {@const r = item}
          {#if editingLine === r.line}
            {@render ruleForm(r.line)}
          {:else}
            <div
              class="rule card"
              class:simultaneous-member={!!r.simultaneous}
              data-line={r.line}
              use:deletable={{
                identity: r,
                selected: selectedLine === r.line,
                select: () => {
                  selectedLine = r.line
                },
                remove: () => removeRule(r.line)
              }}
              class:selected={selectedLine === r.line}
              class:dragging={dragLine === r.line}
              role="button"
              tabindex="0"
              draggable={!projectState.readOnly}
              ondragstart={(e) => beginDrag(e, r.line)}
              ondragend={endDrag}
              onclick={() => (selectedLine = selectedLine === r.line ? null : r.line)}
              ondblclick={() => openRule(r)}
              onkeydown={(e) => e.key === 'Enter' && openRule(r)}
            >
              <div class="rule-main row">
                <span class="num">{ordinals.get(r.line) ?? ''}</span>
                {#if r.simultaneous}<span
                    class="badge simultaneous-badge"
                    title={r.simultaneous.name}>{t('soundChanges.simultaneousShort')}</span
                  >{/if}
                <span class="rule-body data">
                  {#if !r.target && !r.replacement}
                    <span class="muted">{t('soundChanges.emptyRule')}</span>
                  {:else}
                    <span class="tg">{r.target || '∅'}</span>
                    <span class="muted">→</span>
                    <span class="rp"
                      >{r.replacement === '\\'
                        ? '⇄'
                        : r.replacement === '2'
                          ? '×2'
                          : r.replacement || '∅'}</span
                    >
                    <span class="muted">/</span>
                    <span class="ctx">{describeCtx(r)}</span>
                    {#if r.exceptions.length}<span class="muted">−</span><span class="exc"
                        >{r.exceptions.map((c) => `${c.left}_${c.right}`).join(' , ')}</span
                      >{/if}
                  {/if}
                </span>
                {#if r.comment}<span class="small muted comment">{r.comment}</span>{/if}
                {#if hits.get(r.line)}<span class="badge accent"
                    >{t('soundChanges.hits', { n: hits.get(r.line)! })}</span
                  >{/if}
                <span class="actions">
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.simultaneousWithNext')}
                    disabled={projectState.readOnly || !groupableNext.has(r.line)}
                    onclick={(e) => {
                      e.stopPropagation()
                      groupWithNext(r)
                    }}><Link2 size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.editRule')}
                    onclick={(e) => {
                      e.stopPropagation()
                      openRule(r)
                    }}><Pencil size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.moveUp')}
                    onclick={(e) => {
                      e.stopPropagation()
                      moveRule(r.line, -1)
                    }}><ChevronUp size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.moveDown')}
                    onclick={(e) => {
                      e.stopPropagation()
                      moveRule(r.line, 1)
                    }}><ChevronDown size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.duplicate')}
                    onclick={(e) => {
                      e.stopPropagation()
                      duplicateRule(r)
                    }}><Copy size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm danger"
                    title={t('soundChanges.deleteRule')}
                    onclick={(e) => {
                      e.stopPropagation()
                      removeRule(r.line)
                    }}><Trash2 size={14} /></button
                  >
                </span>
              </div>
              {#if selectedLine === r.line && selectedRule}
                <div
                  class="preview row"
                  data-rule-example
                  data-source={previewFailed
                    ? 'error'
                    : preview?.lemma !== undefined
                      ? 'lexicon'
                      : preview
                        ? 'generated'
                        : 'loading'}
                >
                  <span class="small muted">{t('soundChanges.sample')}</span>
                  {#if previewFailed}
                    <span class="small warn" role="status">{t('soundChanges.previewFailed')}</span>
                  {:else if !preview}
                    <span class="small muted">{t('common.loading')}</span>
                  {:else if !diff}
                    <span class="small muted">{t('soundChanges.noPreview')}</span>
                  {:else}
                    {#if preview.lemma !== undefined}
                      <span class="small muted" title={preview.lemma}
                        >{t('nav.lexicon')}{preview.lemma && preview.lemma !== preview.sample
                          ? ' · ' + preview.lemma
                          : ''}</span
                      >
                    {/if}
                    {#key replayKey}
                      <span class="morph data" data-example-input={preview.sample}>
                        <span>{diff.prefix}</span>
                        <span class="diff-seg">
                          <span class="old">{diff.beforeMid || '∅'}</span>
                          <span class="new">{diff.afterMid || '∅'}</span>
                        </span>
                        <span>{diff.suffix}</span>
                      </span>
                    {/key}
                    <span class="muted">→</span>
                    <span class="data result">{preview.after}</span>
                    <button
                      class="btn ghost icon sm"
                      title={t('soundChanges.replay')}
                      onclick={(e) => {
                        e.stopPropagation()
                        replayKey++
                      }}><RotateCcw size={13} /></button
                    >
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        {:else if item.kind === 'stress'}
          {@const st = item}
          {#if editingStress === st.line}
            {@render stressForm(st.line)}
          {:else}
            <div
              class="rule card special"
              data-line={st.line}
              use:deletable={{
                identity: st,
                selected: selectedLine === st.line,
                select: () => {
                  selectedLine = st.line
                },
                remove: () => removeRule(st.line)
              }}
              class:dragging={dragLine === st.line}
              role="button"
              tabindex="0"
              draggable={!projectState.readOnly}
              ondragstart={(e) => beginDrag(e, st.line)}
              ondragend={endDrag}
              ondblclick={() => openStress(st)}
              onkeydown={(e) => e.key === 'Enter' && openStress(st)}
            >
              <div class="rule-main row">
                <span class="kind stress" title={t('stressRule.title')}
                  >{st.level === 'secondary' ? 'ˌ' : 'ˈ'}</span
                >
                <span class="rule-body">
                  <b class="small"
                    >{t(st.level === 'secondary' ? 'stressRule.secondary' : 'stressRule.title')}</b
                  >
                  {#if st.special}<span class="clause-chip">{t('stressRule.sumSpecial')}</span>{/if}
                  {#each st.clauses as c, ci (ci)}
                    {#if ci || st.special}<span class="muted small"
                        >{t('stressRule.otherwise')}</span
                      >{/if}
                    <span class="clause-chip data">{describeClause(c)}</span>
                  {:else}
                    {#if !st.special}<span class="muted small">{t('stressRule.none')}</span>{/if}
                  {/each}
                  {#if st.split}<span class="muted small">{describeSplit(st.split, st.head)}</span
                    >{/if}
                </span>
                {#if st.comment}<span class="small muted comment">{st.comment}</span>{/if}
                {#if hits.get(st.line)}<span class="badge accent"
                    >{t('soundChanges.hits', { n: hits.get(st.line)! })}</span
                  >{/if}
                <span class="actions">
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.editRule')}
                    onclick={(e) => {
                      e.stopPropagation()
                      openStress(st)
                    }}><Pencil size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.moveUp')}
                    onclick={(e) => {
                      e.stopPropagation()
                      moveRule(st.line, -1)
                    }}><ChevronUp size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm"
                    title={t('soundChanges.moveDown')}
                    onclick={(e) => {
                      e.stopPropagation()
                      moveRule(st.line, 1)
                    }}><ChevronDown size={14} /></button
                  >
                  <button
                    class="btn ghost icon sm danger"
                    title={t('soundChanges.deleteRule')}
                    onclick={(e) => {
                      e.stopPropagation()
                      removeRule(st.line)
                    }}><Trash2 size={14} /></button
                  >
                </span>
              </div>
            </div>
          {/if}
        {:else if item.kind === 'feature'}
          {@const f = item}
          <div
            class="rule card special"
            data-line={f.line}
            use:deletable={{
              identity: f,
              selected: selectedLine === f.line,
              select: () => {
                selectedLine = f.line
              },
              remove: () => removeRule(f.line)
            }}
            class:dragging={dragLine === f.line}
            role="button"
            tabindex="0"
            draggable={!projectState.readOnly}
            ondragstart={(e) => beginDrag(e, f.line)}
            ondragend={endDrag}
            ondblclick={() => openFeature(f)}
            onkeydown={(e) => e.key === 'Enter' && openFeature(f)}
          >
            <div class="rule-main row">
              <span class="kind feat" title={t('stressRule.feature')}>±</span>
              <span class="rule-body data">
                <b class="feat-name">[{f.sign}{f.name}]</b>
                <span class="muted">=</span>
                <span>{f.members.join(' ') || '∅'}</span>
              </span>
              {#if f.comment}<span class="small muted comment">{f.comment}</span>{/if}
              <span class="actions">
                <button
                  class="btn ghost icon sm"
                  title={t('soundChanges.editRule')}
                  onclick={(e) => {
                    e.stopPropagation()
                    openFeature(f)
                  }}><Pencil size={14} /></button
                >
                <button
                  class="btn ghost icon sm"
                  title={t('soundChanges.moveUp')}
                  onclick={(e) => {
                    e.stopPropagation()
                    moveRule(f.line, -1)
                  }}><ChevronUp size={14} /></button
                >
                <button
                  class="btn ghost icon sm"
                  title={t('soundChanges.moveDown')}
                  onclick={(e) => {
                    e.stopPropagation()
                    moveRule(f.line, 1)
                  }}><ChevronDown size={14} /></button
                >
                <button
                  class="btn ghost icon sm danger"
                  title={t('soundChanges.deleteRule')}
                  onclick={(e) => {
                    e.stopPropagation()
                    removeRule(f.line)
                  }}><Trash2 size={14} /></button
                >
              </span>
            </div>
          </div>
        {:else if item.kind === 'simultaneous-start'}
          <div
            class="card simultaneous-head row"
            role="listitem"
            class:dragging={dragLine === item.line}
            data-line={item.line}
            data-simultaneous-group={item.group.line}
            draggable={!projectState.readOnly && item.group.valid}
            ondragstart={(event) => beginDrag(event, item.group.line, item.group.endLine)}
            ondragend={endDrag}
            use:deletable={{
              identity: item.group,
              remove: () => removeSimultaneous(item.group, true)
            }}
          >
            <GripVertical size={14} /><span class="badge accent"
              >{t('soundChanges.simultaneousShort')}</span
            >
            <HelpDot tip={t('ruleEditing.dragHint')} />
            <button
              class="link grow"
              disabled={projectState.readOnly}
              onclick={() => renameSimultaneous(item.group)}
              >{item.group.name || t('soundChanges.simultaneousUnnamed')}</button
            >
            <HelpDot tip={t('soundChanges.simultaneousHint')} />
            <button
              class="btn ghost sm"
              disabled={projectState.readOnly || !item.group.valid}
              onclick={() => addRuleAfter(item.group.endLine - 1)}
              ><Plus size={14} />{t('soundChanges.addRule')}</button
            >
            <button
              class="btn ghost sm"
              disabled={projectState.readOnly || !item.group.valid}
              onclick={() => removeSimultaneous(item.group, false)}
              >{t('soundChanges.simultaneousUngroup')}</button
            >
            <button
              class="btn ghost icon sm danger"
              disabled={projectState.readOnly}
              title={t('soundChanges.simultaneousDelete')}
              onclick={() => removeSimultaneous(item.group, true)}><Trash2 size={14} /></button
            >
          </div>
        {:else if item.kind === 'simultaneous-end'}
          <div
            class="simultaneous-end small muted"
            data-line={item.line}
            data-simultaneous-end={item.group.line}
          >
            {t('soundChanges.simultaneousEnd')}
          </div>
        {:else if item.kind === 'error'}
          <div
            class="rule card err row"
            use:deletable={{ identity: item, remove: () => removeRule(item.line) }}
          >
            <span class="num mono">{item.line}</span>
            <AlertTriangle size={14} />
            <input
              class="input data grow"
              value={item.raw}
              onchange={(e) => replaceLine(item.line, (e.currentTarget as HTMLInputElement).value)}
            />
            <span class="small">{ruleMsg(item.message ?? '')}</span>
            <button class="btn ghost icon sm danger" onclick={() => removeRule(item.line)}
              ><Trash2 size={14} /></button
            >
          </div>
        {:else if item.kind === 'comment'}
          <div
            class="note row"
            role="listitem"
            class:dragging={dragLine === item.line}
            draggable={!projectState.readOnly}
            ondragstart={(event) => beginDrag(event, item.line)}
            ondragend={endDrag}
            class:selected={selectedLine === item.line}
            data-line={item.line}
            use:deletable={{
              identity: item,
              selected: selectedLine === item.line,
              select: () => {
                selectedLine = item.line
              },
              remove: () => removeNote(item.line)
            }}
          >
            <GripVertical size={12} /><button
              type="button"
              class="small muted note-text"
              onclick={() => (selectedLine = item.line)}
              ondblclick={() => writeNote(item.line, true)}
              >{item.raw.replace(/^\s*[;#]\s?/, '')}</button
            >
            {#if !projectState.readOnly}
              <span class="note-tools row">
                <button
                  class="btn ghost icon sm"
                  title={t('common.edit')}
                  onclick={() => writeNote(item.line, true)}><Pencil size={14} /></button
                >
                <button
                  class="btn ghost icon sm"
                  title={t('soundChanges.moveUp')}
                  disabled={item.line <= 1}
                  onclick={() => moveRule(item.line, -1)}><ChevronUp size={14} /></button
                >
                <button
                  class="btn ghost icon sm"
                  title={t('soundChanges.moveDown')}
                  disabled={item.line >= lastLine}
                  onclick={() => moveRule(item.line, 1)}><ChevronDown size={14} /></button
                >
                <button
                  class="btn ghost icon sm danger"
                  title={t('common.delete')}
                  onclick={() => removeNote(item.line)}><Trash2 size={14} /></button
                >
              </span>
            {/if}
          </div>
        {:else if item.kind === 'include'}
          <!-- 引用另一套音变的一段：这里只占一行，跑的时候把那一段原样跑一遍 -->
          <div
            class="rule card special row"
            class:err={!!item.error}
            data-line={item.line}
            use:deletable={{
              identity: item,
              selected: selectedLine === item.line,
              select: () => {
                selectedLine = item.line
              },
              remove: () => removeRule(item.line)
            }}
          >
            <span class="num mono">{item.line}</span>
            {#if item.error}<AlertTriangle size={14} />{:else}<Link2 size={14} />{/if}
            <span class="grow"
              >{item.error
                ? item.error
                : item.program
                  ? t('soundChanges.include.label', {
                      name: item.ref,
                      range: item.markers.length
                        ? item.markers[0] +
                          (item.markers.length > 1
                            ? ' → ' + item.markers[item.markers.length - 1]
                            : '')
                        : t('soundChanges.include.whole')
                    })
                  : t('soundChanges.include.missing', { name: item.ref })}</span
            >
            {#if item.program && onopenref}
              <button class="btn ghost sm" onclick={() => onopenref?.(item.ref)}
                >{t('soundChanges.include.open')}</button
              >
            {/if}
            <input
              class="input data"
              value={item.raw}
              title={t('soundChanges.include.hint')}
              onchange={(e) => replaceLine(item.line, (e.currentTarget as HTMLInputElement).value)}
            />
            <button class="btn ghost icon sm danger" onclick={() => removeRule(item.line)}
              ><Trash2 size={14} /></button
            >
          </div>
        {/if}
      {/each}
      {#if dropStage === si && gapAt(sec.endLine + 1)}
        <div class="drop-gap"></div>
      {/if}

      <div class="row stage-foot">
        <button
          class="btn ghost sm"
          disabled={projectState.readOnly}
          data-add-simultaneous
          onclick={() => addSimultaneousAfter(sec.endLine)}
          ><Plus size={14} />{t('soundChanges.simultaneousAdd')}</button
        >
        <button class="btn ghost sm" onclick={() => addRuleAfter(sec.endLine)}
          ><Plus size={14} />{sec.marker
            ? t('soundChanges.addRuleHere')
            : t('soundChanges.addRule')}</button
        >
        <button class="btn ghost sm" onclick={() => addStressAfter(sec.endLine)}
          ><Plus size={14} />{t('stressRule.add')}</button
        >
        <button class="btn ghost sm" onclick={() => addStageAfter(sec.endLine)}
          ><Plus size={14} />{t('soundChanges.addStage')}</button
        >
        {#if !projectState.readOnly}
          <button
            class="btn ghost sm"
            data-add-line-comment
            onclick={() =>
              writeNote(sec.items.find((item) => item.line === selectedLine)?.line ?? sec.endLine)}
          >
            <Plus size={14} />{t('soundChanges.addLineComment')}
          </button>
        {/if}
      </div>
    </section>
  {/each}

  {#if program && program.steps.length === 0}
    <p class="muted">{t('soundChanges.noRules')}</p>
    {#if sections.length === 0}
      <div class="row">
        <button class="btn primary sm" onclick={() => addRuleAfter(lastLine)}
          ><Plus size={14} />{t('soundChanges.addRule')}</button
        >
        <button class="btn sm" onclick={() => addStageAfter(lastLine)}
          ><Plus size={14} />{t('soundChanges.addStage')}</button
        >
        {#if !projectState.readOnly}
          <button class="btn sm" data-add-line-comment onclick={() => writeNote(lastLine)}
            ><Plus size={14} />{t('soundChanges.addLineComment')}</button
          >
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .mapping-block {
    border: 1px solid var(--accent);
    border-inline-start-width: 4px;
    padding: 8px 10px;
    background: color-mix(in srgb, var(--accent) 7%, var(--bg-elev));
  }
  .mapping-handle {
    display: inline-flex;
    cursor: grab;
    color: var(--text-3);
  }
  .mapping-head {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .mapping-head code {
    color: var(--accent);
  }

  .simultaneous-head {
    flex-wrap: wrap;
    margin-top: 12px;
    border: 1px solid var(--accent);
    padding: 10px;
    gap: 8px;
  }
  .simultaneous-member {
    border-inline-start: 3px solid var(--accent);
    margin-inline-start: 12px;
  }
  .simultaneous-end {
    border-inline-start: 3px solid var(--accent);
    margin-inline-start: 12px;
    padding: 4px 10px;
  }
  .simultaneous-badge {
    font-size: 10px;
  }
  .simultaneous-head .link {
    border: 0;
    background: transparent;
    color: inherit;
    text-align: start;
    font: inherit;
    font-weight: 600;
    padding: 4px;
    min-inline-size: 120px;
    cursor: pointer;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding-bottom: 40px;
  }
  .decl {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .decl-head {
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .decl-head h3 {
    white-space: nowrap;
    min-inline-size: max-content;
  }
  /* 音类、语素那排按钮排不下时换行，别横着溢出去盖住别的 */
  .chips {
    flex-wrap: wrap;
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .chips.wrap {
    flex-wrap: wrap;
  }
  .chip.sym {
    font-family: var(--font-data);
    min-width: 28px;
    justify-content: center;
    font-weight: 600;
  }
  .chip.feat {
    font-family: var(--font-mono);
    color: #be185d;
  }
  :global([data-theme='dark']) .chip.feat {
    color: #f9a8d4;
  }
  .kind {
    min-width: 24px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 700;
    display: inline-grid;
    place-items: center;
    flex: none;
  }
  .kind.stress {
    font-size: 18px;
    line-height: 1;
    padding-top: 4px;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .kind.feat {
    background: color-mix(in srgb, #be185d 14%, transparent);
    color: #be185d;
  }
  :global([data-theme='dark']) .kind.feat {
    color: #f9a8d4;
  }
  .rule.special {
    background: var(--bg-sunken);
  }
  .clause-chip {
    padding: 0 6px;
    border-radius: 4px;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    font-size: 13px;
  }
  .feat-name {
    color: #be185d;
    font-family: var(--font-mono);
  }
  :global([data-theme='dark']) .feat-name {
    color: #f9a8d4;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    cursor: pointer;
    font-size: 13px;
  }
  .chip:hover,
  .chip.active {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .chip.cls b {
    color: #8b5cf6;
    font-family: var(--font-mono);
  }
  :global([data-theme='dark']) .chip.cls b {
    color: #c4b5fd;
  }
  .mini-form {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 12px;
    align-items: flex-end;
  }
  .mini-form .row {
    width: 100%;
  }
  .f {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 160px;
  }
  .f > span {
    font-size: 12px;
    color: var(--text-2);
  }
  .f .hint {
    font-size: 11px;
    color: var(--text-3);
  }
  .stage {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .stage-head {
    padding: 6px 0 2px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 4px;
  }
  .stage-tools {
    margin: 2px 0 -4px;
  }
  .stage-fold,
  .stage-count {
    display: inline-flex;
    align-items: center;
    border: 0;
    background: none;
    padding: 0 2px;
    color: var(--text-3);
    cursor: pointer;
  }
  .stage-fold:hover,
  .stage-count:hover {
    color: var(--text);
  }
  .stage-name {
    border: 0;
    background: none;
    padding: 2px 6px;
    margin-inline-start: -6px;
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-weight: 700;
    color: var(--accent-text);
    cursor: text;
  }
  .stage-name:hover {
    background: var(--bg-hover);
  }
  .stage-input {
    width: 240px;
  }
  .rule {
    padding: 6px 10px;
    cursor: pointer;
    transition:
      border-color 0.12s,
      box-shadow 0.12s;
  }
  .rule[draggable='true'] {
    cursor: grab;
  }
  .rule.dragging {
    opacity: 0.45;
  }
  .note.dragging,
  .simultaneous-head.dragging {
    opacity: 0.45;
  }
  .note[draggable='true'],
  .simultaneous-head[draggable='true'] {
    cursor: grab;
  }
  .stage.drop {
    background: var(--accent-soft);
    border-radius: var(--radius);
  }
  /* 拖动时的落点：空出一行，松手就插在这儿 */
  .drop-gap {
    pointer-events: none;
    height: 34px;
    margin: 2px 0;
    border: 2px dashed var(--accent);
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  .rule:hover {
    border-color: var(--border-strong);
  }
  .rule.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .rule.err {
    color: var(--danger);
    cursor: default;
    gap: 10px;
  }
  .rule-main {
    gap: 10px;
    min-height: 26px;
  }
  .num {
    min-width: 24px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--bg-sunken);
    color: var(--text-2);
    font-size: 11px;
    font-family: var(--font-mono);
    display: inline-grid;
    place-items: center;
    flex: none;
  }
  .rule.selected .num {
    background: var(--accent);
    color: var(--accent-contrast, #fff);
  }
  .mono {
    font-family: var(--font-mono);
  }
  .rule-body {
    display: inline-flex;
    gap: 8px;
    align-items: baseline;
    flex: 1;
    min-width: 0;
    flex-wrap: wrap;
  }
  .tg {
    color: #b45309;
  }
  .rp {
    color: #0f766e;
  }
  .ctx {
    color: #1d4ed8;
  }
  .exc {
    color: var(--danger);
  }
  :global([data-theme='dark']) .tg {
    color: #fbbf24;
  }
  :global([data-theme='dark']) .rp {
    color: #8fd3c6;
  }
  :global([data-theme='dark']) .ctx {
    color: #93c5fd;
  }
  .comment {
    max-width: 30%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .actions {
    display: none;
    gap: 0;
  }
  .rule:hover .actions,
  .rule.selected .actions {
    display: inline-flex;
  }
  .actions .btn {
    padding: 2px;
  }
  .note {
    gap: 10px;
    padding: 0 10px;
  }
  .note-text {
    border: 0;
    padding: 2px 0;
    background: transparent;
    text-align: start;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .note.selected {
    background: var(--accent-soft);
    border-radius: var(--radius-sm);
  }
  .note-tools {
    flex-shrink: 0;
    gap: 0;
    opacity: 0;
  }
  .note:hover .note-tools,
  .note.selected .note-tools,
  .note:focus-within .note-tools {
    opacity: 1;
  }
  @media (hover: none) {
    .note-tools {
      opacity: 1;
    }
  }
  .stage-foot {
    padding: 2px 0 0 4px;
    flex-wrap: wrap;
  }
  .preview {
    gap: 10px;
    margin-top: 6px;
    padding: 6px 10px;
    border-top: 1px dashed var(--border);
    font-size: 16px;
  }
  .morph {
    display: inline-flex;
    align-items: baseline;
  }
  .diff-seg {
    display: inline-flex;
    align-items: baseline;
    gap: 2px;
    padding: 0 3px;
    border-radius: 4px;
    background: var(--accent-soft);
  }
  .diff-seg .old {
    color: var(--danger);
    animation: strike 1.6s ease forwards;
  }
  .diff-seg .new {
    display: inline-block;
    color: var(--accent-text);
    font-weight: 600;
    animation: fadeIn 1.6s ease forwards;
  }
  @keyframes strike {
    0%,
    45% {
      opacity: 1;
      text-decoration: none;
    }
    75%,
    100% {
      opacity: 0.45;
      text-decoration: line-through;
    }
  }
  @keyframes fadeIn {
    0%,
    45% {
      opacity: 0;
      max-width: 0;
      transform: translateY(6px);
    }
    75%,
    100% {
      opacity: 1;
      max-width: 4em;
      transform: translateY(0);
    }
  }
  .result {
    font-weight: 600;
  }
  .form {
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-color: var(--accent);
  }
  .form-row {
    display: flex;
    gap: 10px;
    align-items: flex-end;
    flex-wrap: wrap;
  }
  .arrow {
    padding-bottom: 8px;
    color: var(--text-3);
    font-size: 18px;
  }
  .quick {
    display: flex;
    gap: 4px;
    padding-bottom: 1px;
  }
  .form-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ctx-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .ctx-row .input {
    max-width: 220px;
  }
</style>
