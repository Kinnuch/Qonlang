<script module lang="ts">
  import type { Project } from '$lib/core/model'
  import type { ProjectClipboardRef } from '$lib/core/projectFolders'
  const bulkMime = 'text/x-qonlang-directory-batch'
  // 拖动可能跨过检视器和左侧目录树。只接受当前窗口自己发起的批量拖动。
  let batchDrag: {
    owner: Project
    token: string
    refs: ProjectClipboardRef[]
    currentId: string
    rootView: boolean
    finish: () => void
  } | null = null
</script>

<script lang="ts">
  import {
    Folder,
    FolderPlus,
    ChevronRight,
    ChevronDown,
    ArrowUp,
    LayoutGrid,
    ListFilter,
    PanelLeftOpen,
    List,
    MoreHorizontal,
    FileText,
    Quote,
    MessageCircle,
    HardDrive
  } from '@lucide/svelte'
  import { onDestroy, tick, untrack } from 'svelte'
  import { directoryOpenDrag } from './directoryOpenDrag'
  import { projectState } from '$lib/state/project.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import DirectoryBatchBar, { type DirectoryAction } from './DirectoryBatchBar.svelte'
  import { directoryMarquee } from './directoryMarquee'
  import {
    directoryKey,
    selectDirectoryItem,
    type DirectorySelection
  } from '$lib/core/directorySelection'
  import {
    exportDirectorySelection,
    moveDirectorySelection,
    removeDirectorySelection
  } from '$lib/state/directoryBatch'
  import { Check } from '@lucide/svelte'
  import ProjectDirectoryMenus from './ProjectDirectoryMenus.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { matchesShortcut, defaultShortcut, shortcutCapture } from '$lib/state/shortcuts.svelte'
  import { newId } from '$lib/core/factory'
  import {
    projectFolders,
    ensureProjectFolders,
    projectFolderOf,
    createProjectFolder,
    renameProjectFolder,
    moveProjectFolder,
    removeProjectFolder,
    projectFolderMoveTargets,
    reorderProjectFolder,
    moveProjectRecords,
    type ProjectRecordKind,
    type ProjectRecordRef
  } from '$lib/core/projectFolders'
  import { lazy, lazyMore } from '$lib/ui/lazy.svelte'
  import {
    createProjectDirectoryProjection,
    directoryCollections,
    type DirectoryFilter,
    type ProjectDirectoryProjection
  } from '$lib/core/projectDirectory'
  import { createFolderIndex } from '$lib/core/folderTree'
  import {
    copyProjectRecords,
    pasteProjectRecords,
    clipboardRecordEventAllowed,
    directoryClipboardTarget
  } from '$lib/state/recordClipboard.svelte'

  let {
    kind,
    currentId = '',
    compact = false,
    navigationOnly = false,
    inInspector = false,
    hideNavigation = false,
    sidebarOpen = false,
    ontoggleSidebar,
    tour,
    rootView = false,
    onroot,
    onbrowse,
    onopen,
    onopenroot,
    onimport,
    onexport
  }: {
    kind: ProjectRecordKind
    currentId?: string
    compact?: boolean
    navigationOnly?: boolean
    inInspector?: boolean
    hideNavigation?: boolean
    sidebarOpen?: boolean
    ontoggleSidebar?: () => void
    tour?: string
    rootView?: boolean
    onroot: () => void
    onbrowse: (id: string) => void
    onopen: (id: string) => void
    onopenroot?: () => void
    onimport?: (id: string, json: boolean) => void
    onexport?: (id: string | null, format: string, recursive: boolean) => void
  } = $props()
  const project = $derived(projectState.project!)
  const sidebarSection = $derived(
    kind === 'sentence' ? 'corpus' : kind === 'phrase' ? 'phrasebook' : 'docs'
  )
  const treeMemo = untrack(() =>
    ui.memo<{ directoryCollapsed: string[]; directoryFilter: DirectoryFilter }>(sidebarSection)
  )
  const filters = [
    ['all', 'sharedFolders.allKinds', ListFilter],
    ['sentence', 'nav.corpus', Quote],
    ['phrase', 'nav.phrasebook', MessageCircle],
    ['doc', 'nav.docs', FileText]
  ] as const
  let filter = $state<DirectoryFilter>(
    filters.find(([value]) => value === treeMemo.directoryFilter)?.[0] ?? 'all'
  )
  function filterBy(value: DirectoryFilter): void {
    treeMemo.directoryFilter = filter = value
    ui.saveWorkingStateSoon()
  }
  const lz = lazy(80)
  const metadata = $derived(
    project.settings.folderMetadata ??
      ui.prefs.defaultFolderMetadata ?? ['tags', 'createdAt', 'size']
  )
  const mode = $derived(project.settings.folderView ?? ui.prefs.defaultFolderView ?? 'icons')
  const projection: ProjectDirectoryProjection = $derived(
    navigationOnly
      ? { rows: [], byId: new Map(), rootCount: 0, rootBytes: 0 }
      : createProjectDirectoryProjection(project, {
          filter: compact ? 'all' : filter,
          sizes: !compact && mode === 'details' && metadata.includes('size')
        })
  )
  const rows = $derived(projection.rows)
  const folders = $derived(
    navigationOnly ? projectFolders(project) : rows.filter((folder) => !folder.default)
  )
  const index = $derived(createFolderIndex(folders))
  const path = $derived(index.path(currentId))
  let collapsed = $state.raw(
    new Set<string>(Array.isArray(treeMemo.directoryCollapsed) ? treeMemo.directoryCollapsed : [])
  )
  const visibleRows = $derived.by(() => {
    const out = [] as typeof rows
    let hiddenDepth: number | null = null
    for (const row of rows) {
      if (row.default) {
        out.push(row)
        continue
      }
      if (hiddenDepth !== null && row.depth > hiddenDepth) continue
      hiddenDepth = null
      out.push(row)
      if (collapsed.has(row.id)) hiddenDepth = row.depth
    }
    return out
  })
  const shown = $derived(
    compact
      ? visibleRows
      : rootView
        ? rows.filter((row) => row.default || !row.parentId)
        : currentId
          ? rows.filter((row) => !row.default && row.parentId === currentId)
          : []
  )
  const detailColumns = $derived(
    '24px minmax(140px,1fr) 48px ' +
      ['type', 'tags', 'createdAt', 'size']
        .filter((key) => metadata.includes(key as 'type' | 'tags' | 'createdAt' | 'size'))
        .map(() => 'minmax(80px,auto)')
        .join(' ') +
      ' 40px'
  )
  let menu = $state<{ id: string | null; x: number; y: number; root?: boolean } | null>(null),
    recursive = $state(true),
    over = $state<string | null>(null),
    overRoot = $state(false)
  const effectiveFolder = (record: { folderId?: string }): string =>
    project.folders !== undefined
      ? index.has(record.folderId ?? '')
        ? (record.folderId ?? '')
        : ''
      : projectFolderOf(project, record)
  const files = $derived.by(() => {
    if (compact || navigationOnly || rootView) return []
    const out: {
      kind: ProjectRecordKind
      id: string
      name: string
      tags: string[]
      createdAt?: string
      languageId: string | null
      bytes: number
    }[] = []
    for (const [recordKind, list] of directoryCollections(project, filter))
      for (const record of list)
        if (effectiveFolder(record) === currentId)
          out.push({
            kind: recordKind,
            id: record.id,
            name: 'title' in record ? record.title : record.text,
            tags: record.tags ?? [],
            createdAt: record.createdAt,
            languageId: record.languageId,
            bytes:
              mode === 'details' && metadata.includes('size')
                ? new TextEncoder().encode(JSON.stringify(record)).length
                : 0
          })
    return out
  })
  function toggleBranch(id: string): void {
    const next = new Set(collapsed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    collapsed = next
    treeMemo.directoryCollapsed = [...next]
    ui.saveWorkingStateSoon()
  }
  let clipboardRef = $state<ProjectClipboardRef | null>(null)
  let batchMenu = $state<{ x: number; y: number } | null>(null)
  let batchBusy = $state(false)
  const selectable = $derived(!compact && !navigationOnly)
  const order = $derived.by(() => {
    if (!selectable) return []
    const refs: ProjectClipboardRef[] = []
    for (const row of shown) if (row.id) refs.push({ kind: 'folder', id: row.id })
    for (const file of files) refs.push({ kind: file.kind, id: file.id })
    return refs
  })
  const orderedKeys = $derived(order.map(directoryKey))
  const scope = $derived(JSON.stringify([project.meta.id, currentId, rootView, filter]))
  let selection = $state.raw<DirectorySelection>({ keys: new Set(), anchor: null })
  const selected = $derived(
    selection.keys.size ? order.filter((ref) => selection.keys.has(directoryKey(ref))) : []
  )
  function setSelection(next: DirectorySelection): void {
    batchMenu = null
    clipboardRef = null
    selection = next
  }
  function clearSelection(): void {
    setSelection({ keys: new Set(), anchor: null })
  }
  function selectAll(): void {
    setSelection({ keys: new Set(orderedKeys), anchor: orderedKeys[0] ?? null })
  }
  // 只让这一层仍存在的条目参与后续命令。切换图标/详情时保留选择。
  $effect(() => {
    const ordered = orderedKeys
    untrack(() => {
      if (!selection.keys.size) return
      const remaining = new Set(ordered.filter((key) => selection.keys.has(key)))
      if (remaining.size !== selection.keys.size)
        setSelection({
          keys: remaining,
          anchor: selection.anchor && remaining.has(selection.anchor) ? selection.anchor : null
        })
    })
  })
  function selectRow(e: MouseEvent | KeyboardEvent, key: string, check = false): boolean {
    if (!selectable || !key) return false
    if (!check && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      clearSelection()
      return false
    }
    e.preventDefault()
    e.stopPropagation()
    if (!batchBusy)
      setSelection(
        selectDirectoryItem(orderedKeys, selection, key, {
          ctrlKey: e.ctrlKey || (check && !e.shiftKey),
          metaKey: e.metaKey,
          shiftKey: e.shiftKey
        })
      )
    return true
  }
  function showBatch(e: MouseEvent, key?: string): boolean {
    if (!selectable || !selected.length) return false
    if (key !== undefined && !selection.keys.has(key)) {
      clearSelection()
      return false
    }
    if (!key && !(e.target instanceof Element && e.target.closest('.folder-grid'))) return false
    e.preventDefault()
    e.stopPropagation()
    fileMenu = null
    menu = null
    batchMenu = { x: e.clientX, y: e.clientY }
    return true
  }
  function refsForClipboard(): ProjectClipboardRef[] {
    return selected.length ? selected : clipboardRef ? [clipboardRef] : []
  }
  async function batchAction(action: DirectoryAction): Promise<void> {
    if (batchBusy) return
    if (action === 'clear') {
      clearSelection()
      return
    }
    if (action === 'all') {
      selectAll()
      return
    }
    if (projectState.readOnly) return
    const refs = selected
    if (action !== 'paste' && !refs.length) return
    const before = selection
    batchBusy = true
    try {
      if (action === 'paste') {
        await paste(currentId, rootView)
        return
      }
      if (action === 'copy' || action === 'cut') {
        await copyProjectRecords(project, refs, action)
        return
      }
      if (action === 'export') {
        await exportDirectorySelection(project, refs)
        return
      }
      const changed =
        action === 'move'
          ? await moveDirectorySelection(project, refs, currentId, rootView)
          : await removeDirectorySelection(project, refs)
      if (changed && before === selection) clearSelection()
    } finally {
      batchBusy = false
    }
  }
  function batchStart(e: DragEvent, key: string): boolean {
    if (!selectable || selected.length < 2 || !selection.keys.has(key) || !e.dataTransfer)
      return false
    const token = newId(),
      before = selection
    batchDrag = {
      owner: project,
      token,
      refs: selected,
      currentId,
      rootView,
      finish: () => {
        if (before === selection) clearSelection()
      }
    }
    e.dataTransfer.setData(bulkMime, token)
    e.dataTransfer.effectAllowed = 'move'
    return true
  }
  function clipboardEvent(event: ClipboardEvent, operation: 'copy' | 'cut' | 'paste'): void {
    if (
      compact ||
      navigationOnly ||
      (inInspector && !directoryClipboardTarget(event)) ||
      !clipboardRecordEventAllowed(event) ||
      projectState.readOnly
    )
      return
    if (operation === 'paste') {
      void paste(currentId, rootView, event)
    } else {
      const refs = refsForClipboard()
      if (refs.length) void copyProjectRecords(project, refs, operation, event)
    }
  }
  $effect(() => {
    void currentId
    void rootView
    void project.meta.id
    void filter
    lz.reset()
    clearSelection()
  })
  let fileMenu = $state<{ ref: ProjectRecordRef; x: number; y: number } | null>(null)
  function fileContext(event: MouseEvent, ref: ProjectRecordRef): void {
    if (showBatch(event, directoryKey(ref))) return
    event.preventDefault()
    event.stopPropagation()
    menu = null
    fileMenu = {
      ref,
      x: event.clientX,
      y: event.clientY
    }
  }
  $effect(() => {
    void project.meta.id
    void currentId
    void rootView
    void filter
    fileMenu = null
  })
  $effect(() => {
    if (!fileMenu) return
    const close = (event: Event): void => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') fileMenu = null
        return
      }
      if (event.target instanceof Element && event.target.closest('[data-directory-file-menu]'))
        return
      fileMenu = null
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', close)
    }
  })
  let panel: HTMLElement
  // 切换目录后，原按钮可能已卸载。把焦点留给当前目录，避免下一次粘贴落入中央列表。
  function retainDirectoryFocus(): void {
    if (!inInspector || !panel.contains(document.activeElement)) return
    void tick().then(() => {
      if (panel?.isConnected && document.activeElement === document.body)
        panel.focus({ preventScroll: true })
    })
  }
  function parentFolder(): void {
    retainDirectoryFocus()
    if (currentId && index.parent(currentId)) onbrowse(index.parent(currentId))
    else onroot()
  }
  function openFile(ref: ProjectRecordRef): void {
    const list =
      ref.kind === 'sentence'
        ? project.sentences
        : ref.kind === 'phrase'
          ? project.phrasebook
          : project.docs
    const record = list.find((item) => item.id === ref.id)
    if (!record) return
    ui.jump(
      ref.kind === 'sentence' ? 'corpus' : ref.kind === 'phrase' ? 'phrasebook' : 'docs',
      ref.kind,
      ref.id,
      record.languageId ?? undefined
    )
  }
  async function moveFile(ref: ProjectRecordRef): Promise<void> {
    if (projectState.readOnly) return
    const owner = project,
      target = await ui.choose(
        t('sharedFolders.move'),
        currentId,
        rows.map((row) => ({
          value: row.id,
          label:
            index
              .path(row.id)
              .map((folder) => folder.name)
              .join(' / ') || 'Default'
        }))
      )
    if (target === null || projectState.project !== owner || projectState.readOnly) return
    if (moveProjectRecords(owner, [ref], target)) projectState.touch()
  }
  let stopOpening: (() => void) | undefined
  onDestroy(() => stopOpening?.())
  function fileStart(event: DragEvent, ref: ProjectRecordRef): void {
    stopOpening?.()
    const key = directoryKey(ref)
    const canOpen = inInspector && ref.kind === kind
    const multi = selected.length > 1 && selection.keys.has(key)
    if (!event.dataTransfer || batchBusy || (projectState.readOnly && (!canOpen || multi))) {
      event.preventDefault()
      return
    }
    if (batchStart(event, key)) return
    const mime =
      ref.kind === 'sentence'
        ? 'text/x-qonlang-sentence'
        : ref.kind === 'phrase'
          ? 'text/x-qonlang-phrase'
          : 'text/x-qonlang-doc'
    const owner = project
    const payload = JSON.stringify({ projectId: owner.meta.id, id: ref.id })
    event.dataTransfer.setData(mime, payload)
    event.dataTransfer.effectAllowed = !canOpen
      ? 'move'
      : projectState.readOnly
        ? 'link'
        : 'linkMove'
    if (canOpen) {
      stopOpening = directoryOpenDrag(
        event.currentTarget as HTMLElement,
        kind,
        mime,
        payload,
        t('sharedFolders.dropToOpen'),
        () => {
          if (projectState.project === owner) openFile(ref)
        }
      )
    }
  }
  const formats = $derived(
    kind === 'sentence' ? ['csv', 'json', 'leipzig', 'markdown', 'html', 'latex'] : ['csv', 'json']
  )
  $effect(() => {
    void project.meta.id
    void currentId
    void rootView
    menu = null
    over = null
    overRoot = false
  })
  $effect(() => {
    if (!menu) return
    const close = (event: Event): void => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') menu = null
        return
      }
      if (event.target instanceof Element && event.target.closest('[data-project-folder-menu]'))
        return
      menu = null
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', close)
    }
  })
  function context(event: MouseEvent, id: string | null, root?: boolean): void {
    if (showBatch(event, id === null ? undefined : 'folder:' + id)) return
    event.preventDefault()
    event.stopPropagation()
    menu = {
      id,
      ...(root === undefined ? {} : { root }),
      x: event.clientX,
      y: event.clientY
    }
    fileMenu = null
  }
  async function create(parent: string): Promise<void> {
    if (projectState.readOnly) return
    const owner = project,
      name = await ui.prompt(t('sharedFolders.create'), '')
    if (name === null || owner !== projectState.project || projectState.readOnly) return
    if (createProjectFolder(owner, name, newId(), parent)) {
      projectState.touch()
      if (!parent && !rootView) onroot()
    } else ui.toast(t('sharedFolders.invalid'))
  }
  async function rename(id: string): Promise<void> {
    const folder = folders.find((item) => item.id === id)
    if (!folder || projectState.readOnly) return
    const owner = project,
      name = await ui.prompt(t('sharedFolders.rename'), folder.name)
    if (name === null || owner !== projectState.project || projectState.readOnly) return
    if (renameProjectFolder(owner, id, name)) projectState.touch()
    else ui.toast(t('sharedFolders.invalid'))
  }
  async function tags(id: string): Promise<void> {
    const folder = folders.find((item) => item.id === id)
    if (!folder || projectState.readOnly) return
    const owner = project,
      value = await ui.prompt(t('sharedFolders.tags'), (folder.tags ?? []).join(', '))
    if (value === null || owner !== projectState.project || projectState.readOnly) return
    const stored = ensureProjectFolders(owner).find((item) => item.id === id)
    if (stored) {
      stored.tags = value
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
      projectState.touch()
    }
  }
  async function remove(id: string): Promise<void> {
    if (!id || projectState.readOnly) return
    const owner = project
    if (
      !(await ui.confirm(
        t('sharedFolders.remove'),
        t('sharedFolders.removeHint'),
        t('common.delete')
      ))
    )
      return
    if (owner !== projectState.project || projectState.readOnly) return
    const tree = ensureProjectFolders(owner),
      at = tree.findIndex((folder) => folder.id === id)
    if (at < 0) return
    const old = $state.snapshot(tree[at]),
      parent = index.parent(id),
      children = tree
        .filter((folder) => index.parent(folder.id) === id)
        .map((folder) => ({ id: folder.id, name: folder.name }))
    const records: ProjectRecordRef[] = []
    for (const [kind, list] of [
      ['sentence', owner.sentences],
      ['phrase', owner.phrasebook],
      ['doc', owner.docs]
    ] as const)
      for (const record of list) if (record.folderId === id) records.push({ kind, id: record.id })
    if (!removeProjectFolder(owner, id)) return
    const after = new Map(projectFolders(owner).map((folder) => [folder.id, folder.name]))
    if (currentId === id) {
      if (parent) onbrowse(parent)
      else onroot()
    }
    projectState.touch()
    ui.toast(t('sharedFolders.removed'), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (projectState.project !== owner || projectState.readOnly) return
          const tree = ensureProjectFolders(owner)
          if (tree.some((folder) => folder.id === id)) return
          const names = new Set(
            tree.filter((folder) => (folder.parentId ?? '') === parent).map((folder) => folder.name)
          )
          let restoredName = old.name,
            serial = 2
          while (names.has(restoredName) || (!parent && restoredName.toLowerCase() === 'default'))
            restoredName = `${old.name} (${serial++})`
          const restored = { ...old, name: restoredName }
          owner.folders = [...tree.slice(0, at), restored, ...tree.slice(at)]
          for (const child of owner.folders) {
            const before = children.find((item) => item.id === child.id)
            if (before && (child.parentId ?? '') === parent) {
              child.parentId = id
              if (child.name === after.get(child.id)) child.name = before.name
            }
          }
          const restore = records.filter((ref) => {
            const list =
              ref.kind === 'sentence'
                ? owner.sentences
                : ref.kind === 'phrase'
                  ? owner.phrasebook
                  : owner.docs
            const record = list.find((item) => item.id === ref.id)
            return record && projectFolderOf(owner, record) === parent
          })
          moveProjectRecords(owner, restore, id)
          projectState.touch()
        }
      }
    })
  }
  async function chooseMove(id: string): Promise<void> {
    if (projectState.readOnly) return
    const owner = project,
      targets = projectFolderMoveTargets(owner, id)
    const target = await ui.choose(
      t('sharedFolders.move'),
      '',
      rows
        .filter((row) => targets.has(row.id))
        .map((row) => ({
          value: row.id,
          label:
            index
              .path(row.id)
              .map((folder) => folder.name)
              .join(' / ') || t('sharedFolders.root')
        }))
    )
    if (target === null || owner !== projectState.project || projectState.readOnly) return
    if (moveProjectFolder(owner, id, target)) projectState.touch()
    else ui.toast(t('sharedFolders.invalid'))
  }
  function dragStart(event: DragEvent, id: string): void {
    if (!id || projectState.readOnly || !event.dataTransfer) {
      event.preventDefault()
      return
    }
    if (batchStart(event, 'folder:' + id)) return
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(
      'text/x-qonlang-project-folder',
      JSON.stringify({ projectId: project.meta.id, id })
    )
  }
  function dragOver(event: DragEvent, id: string, rootTarget = false): void {
    if (
      projectState.readOnly ||
      !event.dataTransfer ||
      ![...event.dataTransfer.types].some((type) => type.startsWith('text/x-qonlang-'))
    )
      return
    if (
      event.dataTransfer.types.includes(bulkMime) &&
      (!batchDrag ||
        batchDrag.owner !== project ||
        (!id && !rootTarget && batchDrag.refs.some((r) => r.kind === 'folder')))
    )
      return
    if (!id && !rootTarget && event.dataTransfer.types.includes('text/x-qonlang-project-folder'))
      return
    overRoot = rootTarget
    event.dataTransfer.dropEffect = 'move'
    event.preventDefault()
    event.stopPropagation()
    over = id
  }
  function drop(event: DragEvent, id: string, rootTarget = false): void {
    over = null
    overRoot = false
    if (projectState.readOnly || !event.dataTransfer) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer.types.includes(bulkMime)) {
      const drag = batchDrag
      batchDrag = null
      if (!drag || drag.owner !== project || event.dataTransfer.getData(bulkMime) !== drag.token)
        return
      if (!id && !rootTarget && drag.refs.some((r) => r.kind === 'folder')) return
      void moveDirectorySelection(
        project,
        drag.refs,
        drag.currentId,
        drag.rootView,
        id,
        rootTarget
      ).then((changed) => {
        if (changed) drag.finish()
      })
      return
    }
    for (const [mime, recordKind] of [
      ['text/x-qonlang-project-folder', null],
      ['text/x-qonlang-sentence', 'sentence'],
      ['text/x-qonlang-doc', 'doc'],
      ['text/x-qonlang-phrase', 'phrase']
    ] as const) {
      const raw = event.dataTransfer.getData(mime)
      if (!raw) continue
      try {
        const value = JSON.parse(raw)
        if (!value || value.projectId !== project.meta.id || typeof value.id !== 'string') return
        let changed: boolean | number
        if (recordKind) {
          const ids =
            Array.isArray(value.ids) && value.ids.every((key: unknown) => typeof key === 'string')
              ? value.ids
              : [value.id]
          changed = moveProjectRecords(
            project,
            ids.map((key: string) => ({ kind: recordKind, id: key })),
            id
          )
        } else {
          if (!id && !rootTarget) {
            ui.toast(t('sharedFolders.defaultHint'))
            return
          }
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
          changed =
            id && event.clientX < rect.left + rect.width * 0.2
              ? reorderProjectFolder(project, value.id, id)
              : moveProjectFolder(project, value.id, id)
        }
        if (changed) projectState.touch()
        else ui.toast(t('sharedFolders.invalid'))
      } catch {
        /* 外部或旧的拖动不改工程。 */
      }
      return
    }
  }
  function clipboard(id: string, mode: 'copy' | 'cut'): void {
    void copyProjectRecords(project, [{ kind: 'folder', id }], mode)
  }
  async function paste(id: string, rootTarget = false, event?: ClipboardEvent): Promise<void> {
    const owner = project,
      at = currentId,
      wasRoot = rootView,
      before = selection,
      beforeScope = scope
    const result = await pasteProjectRecords(
      owner,
      id,
      event,
      () => projectState.project === owner && currentId === at && rootView === wasRoot,
      { allowFolders: !!id || rootTarget }
    )
    if (!result?.ok || projectState.project !== owner) return
    // 粘贴后不能让后续删除仍指向原件。仅选中当前层、当前筛选中真正新增的副本。
    // 目录内的子记录不在本层，剪切移动也不会留下旧的多选。
    if (selectable && selection === before && scope === beforeScope) {
      if (result.mode === 'copy' && id === currentId && rootTarget === rootView) {
        const pasted = new Set(result.refs.map(directoryKey))
        for (const folderId of result.folderIds)
          pasted.add(directoryKey({ kind: 'folder', id: folderId }))
        const keys = new Set(orderedKeys.filter((key) => pasted.has(key)))
        setSelection({ keys, anchor: keys.values().next().value ?? null })
      } else clearSelection()
    }
    if (rootTarget && result.refs.length) {
      const wanted = new Map<ProjectRecordKind, Set<string>>()
      for (const ref of result.refs) {
        if (!wanted.has(ref.kind)) wanted.set(ref.kind, new Set())
        wanted.get(ref.kind)!.add(ref.id)
      }
      for (const [recordKind, list] of [
        ['sentence', owner.sentences],
        ['phrase', owner.phrasebook],
        ['doc', owner.docs]
      ] as const)
        if (list.some((record) => wanted.get(recordKind)?.has(record.id) && !record.folderId)) {
          onbrowse('')
          break
        }
    }
  }
  function removeFile(ref: ProjectRecordRef): void {
    if (projectState.readOnly) return
    const owner = project,
      key = ref.kind === 'sentence' ? 'sentences' : ref.kind === 'phrase' ? 'phrasebook' : 'docs',
      list = owner[key],
      at = list.findIndex((row) => row.id === ref.id)
    if (at < 0) return
    const saved = JSON.parse(JSON.stringify(list[at]))
    const label = 'title' in saved ? saved.title : saved.text
    ;(owner[key] as { id: string }[]) = (list as { id: string }[]).filter(
      (row) => row.id !== ref.id
    )
    projectState.touch()
    ui.toast(t('sharedFolders.removed', { name: label || '—' }), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (
            projectState.project !== owner ||
            projectState.readOnly ||
            owner[key].some((row) => row.id === saved.id)
          )
            return
          ;(owner[key] as { id: string }[]).splice(Math.min(at, owner[key].length), 0, saved)
          projectState.touch()
        }
      }
    })
  }
</script>

{#snippet check(key: string, picked: boolean, name: string)}
  <button
    type="button"
    class="check"
    role="checkbox"
    aria-checked={picked}
    aria-label={t('sharedFolders.pickItem', { name })}
    title={t('sharedFolders.pickItem', { name })}
    data-directory-check={key}
    onclick={(e) => selectRow(e, key, true)}
  >
    <span
      >{#if picked}<Check size={12} strokeWidth={3} />{/if}</span
    >
  </button>
{/snippet}

<svelte:window
  ondragend={() => {
    batchDrag = null
    over = null
    overRoot = false
  }}
/>
<svelte:document
  onkeydowncapture={(event) => {
    if (
      compact ||
      navigationOnly ||
      (inInspector && !directoryClipboardTarget(event)) ||
      shortcutCapture.active ||
      !clipboardRecordEventAllowed(event)
    )
      return
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'a'
    ) {
      event.preventDefault()
      event.stopPropagation()
      selectAll()
      return
    }
    if (event.key === 'Escape' && selected.length) {
      event.preventDefault()
      event.stopPropagation()
      clearSelection()
      return
    }
    if (
      event.key === ' ' &&
      !event.repeat &&
      event.target instanceof Element &&
      event.target.closest('.folder-open')
    ) {
      const key = event.target.closest<HTMLElement>('[data-directory-key]')?.dataset.directoryKey
      if (key) selectRow(event, key, true)
      return
    }
    if (projectState.readOnly || batchBusy) return
    if (matchesShortcut('recordDelete', event) && selected.length) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) void batchAction('delete')
      return
    }
    const copyKey = matchesShortcut('recordCopy', event),
      cutKey = matchesShortcut('recordCut', event),
      pasteKey = matchesShortcut('recordPaste', event)
    if (!copyKey && !cutKey && !pasteKey) {
      if (
        defaultShortcut('recordCopy', event) ||
        defaultShortcut('recordCut', event) ||
        defaultShortcut('recordPaste', event)
      )
        event.preventDefault()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    if (pasteKey) void paste(currentId, rootView)
    else {
      const refs = refsForClipboard()
      if (refs.length) void copyProjectRecords(project, refs, copyKey ? 'copy' : 'cut')
    }
  }}
  oncopy={(event) => clipboardEvent(event, 'copy')}
  oncut={(event) => clipboardEvent(event, 'cut')}
  onpaste={(event) => clipboardEvent(event, 'paste')}
/>
<section
  role="group"
  aria-label={t('sharedFolders.title')}
  class:directory={!navigationOnly}
  class:navigation-only={navigationOnly}
  class:compact
  class:in-inspector={inInspector}
  bind:this={panel}
  tabindex="-1"
  data-project-directory={kind}
  data-root-view={rootView}
  oncontextmenu={(event) => context(event, null)}
>
  {#if navigationOnly}
    <nav
      class="root-navigation"
      data-root-navigation={sidebarSection}
      aria-label={t('sharedFolders.path')}
    >
      <span class="root-controls">
        <button
          type="button"
          class="root-triangle"
          data-page-sidebar-toggle={sidebarSection}
          aria-controls={`${sidebarSection}-sidebar`}
          aria-expanded={sidebarOpen}
          aria-label={t(sidebarOpen ? 'sharedFolders.hideSidebar' : 'sharedFolders.showSidebar')}
          title={t(sidebarOpen ? 'sharedFolders.hideSidebar' : 'sharedFolders.showSidebar')}
          onclick={() => ontoggleSidebar?.()}
          >{#if sidebarOpen}<ChevronDown size={13} />{:else}<ChevronRight size={13} />{/if}</button
        >
        <button
          type="button"
          class="btn ghost sm root-link"
          data-project-root-open
          data-tour={tour}
          class:root-drop={overRoot}
          oncontextmenu={(event) => context(event, null, true)}
          ondragover={(event) => dragOver(event, '', true)}
          ondragleave={() => {
            overRoot = false
            over = null
          }}
          ondrop={(event) => drop(event, '', true)}
          onclick={onroot}><HardDrive size={15} />{t('sharedFolders.root')}</button
        >
      </span>
      {#if !rootView}{#if !currentId}<ChevronRight size={12} /><button
            class="btn ghost sm"
            data-project-breadcrumb=""
            onclick={() => onbrowse('')}>Default</button
          >{:else}{#each path as part (part.id)}<ChevronRight size={12} /><button
              class="btn ghost sm"
              data-project-breadcrumb={part.id}
              onclick={() => onbrowse(part.id)}>{part.name}</button
            >{/each}{/if}{/if}
    </nav>
  {:else if compact}
    <div class="tree-root-row">
      <button
        class="folder-open root-open"
        class:active={rootView}
        data-project-root-open
        class:root-drop={overRoot}
        oncontextmenu={(event) => context(event, null, true)}
        ondragover={(event) => dragOver(event, '', true)}
        ondragleave={() => {
          overRoot = false
          over = null
        }}
        ondrop={(event) => drop(event, '', true)}
        onclick={onroot}
        ><HardDrive size={18} /><strong>{t('sharedFolders.root')}</strong><span
          class="folder-count"
          title={t('sharedFolders.rootHint')}>{projection.rootCount}</span
        ></button
      ><span class="menu-slot"></span>
    </div>
  {:else}
    <div class="row toolbar">
      {#if !(hideNavigation && rootView)}
        <h2 class="grow row">
          {#if rootView}<HardDrive size={21} />{:else}<Folder size={21} />{/if}<span
            class="directory-title"
            title={rootView
              ? t('sharedFolders.root')
              : currentId
                ? (projection.byId.get(currentId)?.name ?? 'Default')
                : 'Default'}
            >{rootView
              ? t('sharedFolders.root')
              : currentId
                ? (projection.byId.get(currentId)?.name ?? 'Default')
                : 'Default'}</span
          >
        </h2>
      {:else}<span class="grow"></span>{/if}
      {#if inInspector && !rootView}
        <button
          class="btn icon sm"
          data-project-parent
          title={t('sharedFolders.parent')}
          aria-label={t('sharedFolders.parent')}
          onclick={parentFolder}><ArrowUp size={15} /></button
        >
      {/if}
      <div class="directory-tools">
        <div class="seg kind-filter" role="group" aria-label={t('sharedFolders.filterByKind')}>
          {#each filters as [value, label, Icon] (value)}
            <button
              type="button"
              data-folder-filter={value}
              class:active={filter === value}
              aria-pressed={filter === value}
              aria-label={t(label)}
              title={t(label)}
              onclick={() => filterBy(value)}><Icon size={16} /></button
            >
          {/each}
        </div>
        <div class="seg">
          <button
            data-folder-view="icons"
            class:active={mode === 'icons'}
            title={t('sharedFolders.icons')}
            onclick={() => {
              if (!projectState.readOnly) {
                project.settings.folderView = 'icons'
                projectState.touch()
              }
            }}><LayoutGrid size={16} /></button
          ><button
            data-folder-view="details"
            class:active={mode === 'details'}
            title={t('sharedFolders.details')}
            onclick={() => {
              if (!projectState.readOnly) {
                project.settings.folderView = 'details'
                projectState.touch()
              }
            }}><List size={16} /></button
          >
        </div>
        {#if inInspector && (!rootView || onopenroot)}
          {@const label = rootView
            ? t('sharedFolders.allPhrases')
            : t(`sharedFolders.open.${kind}`)}
          <button
            class="btn icon sm show-records"
            title={label}
            aria-label={label}
            data-project-open-records
            onclick={() => (rootView ? onopenroot?.() : onopen(currentId))}
            ><PanelLeftOpen size={15} /></button
          >
        {/if}
      </div>
      <button
        class="btn sm"
        data-project-folder-create
        aria-label={t('sharedFolders.create')}
        disabled={projectState.readOnly || (!rootView && !currentId)}
        title={!rootView && !currentId ? t('sharedFolders.defaultHint') : t('sharedFolders.create')}
        onclick={() => create(rootView ? '' : currentId)}
        ><FolderPlus size={15} /><span>{t('sharedFolders.create')}</span></button
      >
    </div>
    {#if !inInspector && (!hideNavigation || !rootView)}<nav
        class="row crumbs"
        aria-label={t('sharedFolders.path')}
      >
        {#if !hideNavigation}<button
            class="btn ghost sm"
            data-project-root-open
            class:root-drop={overRoot}
            oncontextmenu={(event) => context(event, null, true)}
            ondragover={(event) => dragOver(event, '', true)}
            ondragleave={() => {
              overRoot = false
              over = null
            }}
            ondrop={(event) => drop(event, '', true)}
            onclick={onroot}><HardDrive size={14} />{t('sharedFolders.root')}</button
          >
          {#if !rootView}{#if !currentId}<ChevronRight size={13} /><button
                class="btn ghost sm"
                data-project-breadcrumb=""
                onclick={() => onbrowse('')}>Default</button
              >{:else}{#each path as part (part.id)}<ChevronRight size={13} /><button
                  class="btn ghost sm"
                  data-project-breadcrumb={part.id}
                  onclick={() => onbrowse(part.id)}>{part.name}</button
                >{/each}{/if}{/if}{/if}
        <span class="grow"></span>{#if !rootView}<button
            class="btn sm"
            data-project-parent
            onclick={parentFolder}><ArrowUp size={14} />{t('sharedFolders.parent')}</button
          ><button class="btn sm" data-project-open-records onclick={() => onopen(currentId)}
            >{t(`sharedFolders.open.${kind}`)}</button
          >{/if}
      </nav>{/if}
  {/if}
  {#if !navigationOnly}
    {#if !compact}
      <DirectoryBatchBar
        count={selected.length}
        total={order.length}
        bind:menu={batchMenu}
        run={batchAction}
        busy={batchBusy}
      />
    {/if}
    <div
      use:directoryMarquee={{
        enabled: selectable && !batchBusy,
        scope: scope + mode,
        get: () => selection,
        set: setSelection
      }}
      class="folder-grid"
      class:details={mode === 'details' && !compact}
      role="list"
      style:--detail-columns={detailColumns}
    >
      {#if !compact && mode === 'details'}<div class="detail-heading" role="listitem">
          <span></span><span>{t('common.name')}</span><span title={t('sharedFolders.countHint')}
            >{t('sharedFolders.count')}</span
          >{#each ['type', 'tags', 'createdAt', 'size'].filter( (key) => metadata.includes(key as 'type' | 'tags' | 'createdAt' | 'size') ) as key (key)}<span
              >{t(`sharedFolders.${key}`)}</span
            >{/each}<span></span>
        </div>{/if}
      {#each shown as folder (folder.id)}
        {@const key = 'folder:' + folder.id}
        {@const picked = !!folder.id && selection.keys.has(key)}
        <div
          class="folder-row"
          class:picked
          data-directory-key={selectable && folder.id ? key : undefined}
          role="listitem"
          class:over={!overRoot && over === folder.id}
          data-project-folder={folder.id}
          data-folder-depth={folder.depth}
          data-folder-total={folder.count}
          style:--depth={compact ? folder.depth + 1 : 0}
          onfocusin={() => (clipboardRef = folder.id ? { kind: 'folder', id: folder.id } : null)}
          draggable={!projectState.readOnly && !!folder.id}
          ondragstart={(event) => dragStart(event, folder.id)}
          ondragover={(event) => dragOver(event, folder.id)}
          ondragleave={() => (over = null)}
          ondrop={(event) => drop(event, folder.id)}
          oncontextmenu={(event) => context(event, folder.id)}
        >
          {#if selectable && folder.id}{@render check(key, picked, folder.name)}{/if}
          {#if compact}{#if folder.children}<button
                class="tree-fold"
                data-folder-branch={folder.id}
                aria-expanded={!collapsed.has(folder.id)}
                title={t(
                  collapsed.has(folder.id)
                    ? 'sharedFolders.expandBranch'
                    : 'sharedFolders.collapseBranch'
                )}
                onclick={() => toggleBranch(folder.id)}
                >{#if collapsed.has(folder.id)}<ChevronRight size={13} />{:else}<ChevronDown
                    size={13}
                  />{/if}</button
              >{:else}<span class="tree-fold-placeholder"></span>{/if}{/if}
          <button
            class="folder-open"
            data-project-folder-open={folder.id}
            class:active={!rootView && currentId === folder.id}
            onclick={(e) => {
              if (selectRow(e, key)) return
              retainDirectoryFocus()
              onbrowse(folder.id)
            }}
            ><Folder size={compact ? 17 : mode === 'details' ? 21 : 34} /><strong
              >{folder.name}</strong
            ><span
              class="folder-count"
              title={t(folder.default ? 'sharedFolders.defaultHint' : 'sharedFolders.countHint')}
              >{folder.count}</span
            >
            {#if !compact && mode === 'details'}{#if metadata.includes('type')}<span
                  >{t('sharedFolders.folder')}</span
                >{/if}{#if metadata.includes('tags')}<span
                  >{(folder.tags ?? []).join(', ') || '—'}</span
                >{/if}{#if metadata.includes('createdAt')}<time
                  >{folder.createdAt ? new Date(folder.createdAt).toLocaleDateString() : '—'}</time
                >{/if}{#if metadata.includes('size')}<span title={t('sharedFolders.sizeHint')}
                  >{(folder.bytes / 1024).toFixed(1)} KB</span
                >{/if}<span></span>{/if}
          </button><button
            class="btn ghost sm more"
            title={t('sharedFolders.actions')}
            onclick={(event) => context(event, folder.id)}><MoreHorizontal size={15} /></button
          >
        </div>
      {/each}
      {#if !compact}{#each files.slice(0, lz.shown) as file (JSON.stringify([file.kind, file.id]))}
          {@const key = directoryKey(file)}
          {@const picked = selection.keys.has(key)}
          <div
            class="folder-row file-row"
            class:picked
            data-directory-key={key}
            role="listitem"
            data-directory-file={file.id}
            data-directory-kind={file.kind}
            onfocusin={() => (clipboardRef = { kind: file.kind, id: file.id })}
            draggable={!projectState.readOnly || (inInspector && file.kind === kind)}
            ondragstart={(event) => fileStart(event, file)}
            oncontextmenu={(event) => fileContext(event, file)}
          >
            {@render check(key, picked, file.name)}
            <button
              class="folder-open"
              onclick={(e) => {
                if (!selectRow(e, key)) openFile(file)
              }}
              >{#if file.kind === 'sentence'}<Quote
                  size={mode === 'details' ? 21 : 32}
                />{:else if file.kind === 'phrase'}<MessageCircle
                  size={mode === 'details' ? 21 : 32}
                />{:else}<FileText size={mode === 'details' ? 21 : 32} />{/if}<strong
                >{file.name || '—'}</strong
              >
              {#if mode === 'details'}<span>—</span>{#if metadata.includes('type')}<span
                    >{t(`sharedFolders.kinds.${file.kind}`)}</span
                  >{/if}{#if metadata.includes('tags')}<span>{file.tags.join(', ') || '—'}</span
                  >{/if}{#if metadata.includes('createdAt')}<time
                    >{file.createdAt ? new Date(file.createdAt).toLocaleDateString() : '—'}</time
                  >{/if}{#if metadata.includes('size')}<span title={t('sharedFolders.sizeHint')}
                    >{(file.bytes / 1024).toFixed(1)} KB</span
                  >{/if}{/if}
              {#if file.kind === 'doc'}
                {#if mode !== 'details' && file.tags.length}
                  <small class="file-tags" title={file.tags.join(', ')}
                    >{file.tags.join(', ')}</small
                  >
                {/if}
              {:else}
                <small
                  >{project.languages.find((language) => language.id === file.languageId)?.abbr ??
                    ''}</small
                >
              {/if}
            </button><button
              class="btn ghost sm more"
              title={t('sharedFolders.actions')}
              onclick={(event) => fileContext(event, file)}><MoreHorizontal size={15} /></button
            >
          </div>
        {/each}{#if files.length > lz.shown}<div use:lazyMore={lz}></div>{/if}{/if}
    </div>
    {#if !compact && !shown.length && !files.length}<p class="directory-empty muted">
        {t(filter === 'all' ? 'sharedFolders.empty' : 'sharedFolders.noMatches')}
      </p>{/if}
  {/if}
</section>
<ProjectDirectoryMenus
  {project}
  {currentId}
  {rootView}
  {kind}
  {formats}
  bind:recursive
  bind:menu
  bind:fileMenu
  {onroot}
  {onbrowse}
  {onopen}
  {create}
  {rename}
  {tags}
  {chooseMove}
  {clipboard}
  {paste}
  {onimport}
  {onexport}
  {remove}
  {openFile}
  {moveFile}
  {removeFile}
/>

<style>
  :global([data-directory-opening]) {
    position: relative;
  }
  :global([data-directory-opening])::before,
  :global([data-directory-opening])::after {
    position: absolute;
    pointer-events: none;
    border-radius: var(--radius);
    z-index: 50;
  }
  :global([data-directory-opening])::before {
    content: '';
    inset: 0;
    border: 2px dashed var(--accent);
    background: color-mix(in srgb, var(--accent-soft) 52%, transparent);
  }
  :global([data-directory-opening])::after {
    content: attr(data-directory-opening);
    inset-block-start: 16px;
    inset-inline: 8px;
    margin-inline: auto;
    inline-size: fit-content;
    max-inline-size: calc(100% - 16px);
    padding: 6px 12px;
    border: 1px solid var(--accent);
    background: var(--bg-elev);
    color: var(--accent-text);
    box-shadow: var(--shadow);
    font-size: 13px;
    font-weight: 600;
  }
  .directory:not(.compact) .folder-grid {
    user-select: none;
    align-content: start;
    padding-block-end: 18px;
    min-block-size: 64px;
  }
  .folder-row.picked,
  .folder-row.picked:hover {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .folder-row.picked:hover {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .check {
    position: absolute;
    inset-block-start: 2px;
    inset-inline-start: 2px;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    background: transparent;
    display: grid;
    place-items: center;
    opacity: 0;
    color: var(--accent-text);
    cursor: pointer;
  }
  .check span {
    display: grid;
    place-items: center;
    border-radius: 4px;
    width: 15px;
    height: 15px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elev);
  }
  .check:hover span,
  .check:focus-visible span {
    border-color: var(--accent);
  }
  .folder-row:hover .check,
  .folder-row.picked .check,
  .check:focus-visible,
  .folder-grid:has(.picked) .check {
    opacity: 1;
  }
  .picked .check span {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent, #fff);
  }
  .in-inspector .details .folder-row[data-directory-key] .folder-open {
    padding-inline-start: 31px;
  }
  .file-tags {
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--text-3);
  }
  .directory.in-inspector {
    padding: 0;
    container-type: inline-size;
  }
  .directory-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .in-inspector .toolbar,
  .in-inspector .directory-tools {
    gap: 6px;
  }
  .in-inspector h2 {
    flex: 1 1 0;
  }
  .in-inspector .directory-tools {
    flex-basis: 100%;
    order: 1;
  }
  .in-inspector .show-records {
    margin-inline-start: auto;
  }
  .in-inspector .seg button {
    padding: 5px 8px;
  }
  @container (width < 310px) {
    .in-inspector [data-project-folder-create] span {
      display: none;
    }
    .in-inspector .seg button {
      padding-inline: 6px;
    }
  }
  .in-inspector .folder-grid:not(.details) {
    grid-template-columns: repeat(auto-fill, minmax(min(115px, 100%), 1fr));
  }
  @container (width < 620px) {
    .in-inspector .detail-heading,
    .in-inspector .details .file-row .folder-open > span:first-of-type,
    .in-inspector .details .folder-open > span:empty {
      display: none;
    }
    .in-inspector .details .folder-open {
      display: flex;
      flex-flow: row wrap;
      justify-content: start;
      gap: 4px 10px;
      padding-block: 8px;
      padding-inline: 9px 32px;
    }
    .in-inspector .details .folder-open strong {
      flex: 1 1 calc(100% - 66px);
      text-align: start;
    }
    .in-inspector .details .file-row .folder-open strong {
      flex-basis: calc(100% - 32px);
    }
    .in-inspector .details .folder-open :is(span, small, time) {
      color: var(--text-3);
    }
  }
  .navigation-only {
    min-width: 0;
    color: var(--text);
  }
  .root-navigation {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    font-size: 0.85rem;
  }
  .root-controls {
    display: inline-flex;
    align-items: center;
    gap: 1px;
  }
  .root-triangle {
    display: grid;
    place-items: center;
    width: 20px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-3);
    cursor: pointer;
  }
  .root-triangle:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .root-triangle:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .root-link {
    gap: 5px;
  }
  .navigation-only :global(svg) {
    stroke-width: 1.5;
    flex: none;
  }

  .directory {
    min-width: 0;
    padding: 8px;
    color: var(--text);
  }
  .directory :global(svg) {
    stroke-width: 1.5;
    flex: none;
  }
  .toolbar,
  .crumbs {
    flex-wrap: wrap;
    margin-block-end: 10px;
    gap: 8px;
  }
  h2 {
    font-size: 1rem;
    margin: 0;
    font-weight: 600;
    min-width: 0;
    flex: 1 0 160px;
  }
  .directory-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .folder-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 9px;
  }
  .folder-row {
    position: relative;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm, 8px);
    min-width: 0;
    background: var(--bg-elev);
    color: var(--text);
  }
  .folder-row:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  .root-drop {
    outline: 2px solid var(--accent);
    background: var(--accent-soft);
  }
  .folder-row.over {
    outline: 2px solid var(--accent);
    background: var(--accent-soft);
  }
  .folder-open {
    border: 0;
    background: transparent;
    color: var(--text);
    cursor: pointer;
    width: 100%;
    display: flex;
    min-height: 106px;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 7px;
    padding: 14px;
  }
  .folder-open :global(svg) {
    color: var(--accent);
  }
  .folder-open strong {
    overflow-wrap: anywhere;
    font-size: 0.9rem;
    font-weight: 500;
  }
  .folder-open.active {
    background: var(--accent-soft);
  }
  .folder-open:focus-visible,
  .tree-fold:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .folder-count {
    color: var(--text-3);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
  }
  .more {
    position: absolute;
    inset-inline-end: 2px;
    inset-block-start: 2px;
    color: var(--text-2);
  }
  .details {
    grid-template-columns: 1fr;
    overflow-x: auto;
  }
  .details .folder-open,
  .detail-heading {
    display: grid;
    grid-template-columns: var(--detail-columns);
    align-items: center;
    min-height: 44px;
    gap: 12px;
    padding: 12px 34px 12px 14px;
    text-align: start;
  }
  .detail-heading {
    color: var(--text-2);
    font-size: 0.8rem;
  }
  .details .folder-open strong {
    min-width: 0;
  }
  .details span,
  .details time {
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  .compact {
    padding: 4px;
  }
  .compact .folder-grid {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .compact .folder-row {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) 24px;
    align-items: center;
    border: 0;
    border-radius: var(--radius-sm, 5px);
    margin: 0;
    padding-inline-start: calc(var(--depth) * 16px);
    background: transparent;
  }
  .compact .folder-row:hover {
    background: var(--bg-hover);
  }
  .compact .folder-open,
  .tree-root-row .folder-open {
    min-height: 32px;
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) auto;
    align-items: center;
    justify-content: start;
    padding: 5px 4px;
    gap: 6px;
    text-align: start;
    border-radius: var(--radius-sm, 5px);
  }
  .compact .folder-open strong {
    font-size: 0.82rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    overflow-wrap: normal;
  }
  .compact .more {
    position: static;
    width: 24px;
    padding: 4px;
  }
  .tree-fold,
  .tree-fold-placeholder {
    width: 18px;
    height: 24px;
    display: grid;
    place-items: center;
    background: transparent;
    border: 0;
    color: var(--text-2);
    padding: 0;
  }
  .tree-fold {
    cursor: pointer;
  }
  .tree-root-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 24px;
    align-items: center;
    margin-block-end: 3px;
  }
  .tree-root-row strong {
    font-weight: 600;
  }
  .menu-slot {
    width: 24px;
  }
  .directory-empty {
    padding: 12px;
    font-size: 0.85rem;
  }
</style>
