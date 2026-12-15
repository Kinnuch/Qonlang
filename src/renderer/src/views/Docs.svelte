<script lang="ts">
  import { Download } from '@lucide/svelte'
  import { markdownImage } from '$lib/core/documentMarkdownSyntax'
  import {
    readDocumentFiles,
    documentDestination,
    selectedDocumentFonts,
    type DocumentBatch
  } from '$lib/core/documentImport'
  import { importDocumentBatch } from '$lib/core/documentImportBackground'
  import { prepareDocumentFonts } from '$lib/core/documentFontImport'
  import { pageStyles, documentFontStyles } from '$lib/core/documentStyles'
  import DocumentImportPreview from '$lib/ui/DocumentImportPreview.svelte'
  import { CodeXml, TextCursorInput } from '@lucide/svelte'
  import { applyEdit, type ScriptEdit } from '$lib/ui/documentScriptTyping'
  import DocumentToolbar from '$lib/ui/DocumentToolbar.svelte'
  import DocumentCssField from '$lib/ui/DocumentCssField.svelte'
  import { VisualEditor, type VisualOptions, type VisualPosition } from '$lib/ui/documentVisual'
  import { sourceEdit, sourceTable, type InsertCommand } from '$lib/ui/documentSource'
  import { readDocumentImage, MAX_DOCUMENT_IMAGE } from '$lib/core/documentMedia'
  import type { DocumentTool } from '$lib/core/documentToolbar'
  import { scriptTyping, type ScriptPosition } from '$lib/ui/documentScriptTyping'
  import { deletable } from '$lib/ui/deletable'
  import type { PageView } from '$lib/state/ui.svelte'
  import { matchQuery, parseQuery } from '$lib/core/query'
  import { SEARCH_FIELDS } from '$lib/core/searchFields'
  /** 文档页：项目内 Markdown / HTML 页面，编辑 / 分栏 / 预览，[[…]] 链到项目里的各种东西。 */
  import { projectState } from '$lib/state/project.svelte'
  import { ui, type Section } from '$lib/state/ui.svelte'
  import { platform } from '$lib/platform'
  import { matchesShortcut } from '$lib/state/shortcuts.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { createDoc, now } from '$lib/core/factory'
  import { createDocEmbedResolver, parseDocEmbed } from '$lib/core/docEmbeds'
  import type { MdLink } from '$lib/core/markdown'
  import {
    documentFormat,
    escapeDocumentText,
    renderDocument,
    documentHtmlPage,
    documentMarkdown
  } from '$lib/core/documentFormat'
  import { tick, onDestroy } from 'svelte'
  import { documentSelectionLookup } from '$lib/ui/documentSelectionLookup'
  import { restoreDocumentPosition } from '$lib/ui/documentPosition'
  import { flashOn } from '$lib/ui/flash'
  import { hasSentenceTextMention } from '$lib/core/docReferences'
  import { docLink, DOC_LINK_TARGET, type DocLinkKind } from '$lib/core/docLinks'
  import type { DocPage, Id, Project } from '$lib/core/model'
  import { docFolderOf, docFoldersFor, validDocFolder, moveDocs } from '$lib/core/docFolders'
  import { DOC_PAGE_DRAG } from '$lib/ui/DocFolders.svelte'
  import RecordClipboardTools from '$lib/ui/RecordClipboardTools.svelte'
  import ProjectDirectory from '$lib/ui/ProjectDirectory.svelte'
  import DocumentGroups from '$lib/ui/DocumentGroups.svelte'
  import DirectoryInspector from '$lib/ui/DirectoryInspector.svelte'
  import { untrack } from 'svelte'
  import { rememberDocument } from '$lib/core/docFolders'
  import { copyProjectRecords, pasteProjectRecords } from '$lib/state/recordClipboard.svelte'
  import Portal from '$lib/ui/Portal.svelte'
  import TagInput from '$lib/ui/TagInput.svelte'
  import Hint from '$lib/ui/Hint.svelte'
  import HelpDot from '$lib/ui/HelpDot.svelte'
  import DocLinkPicker from '$lib/ui/DocLinkPicker.svelte'
  import { Plus, Trash2, Upload, Eye, Pencil, Columns2, FileText } from '@lucide/svelte'
  import GuideLink from '$lib/ui/GuideLink.svelte'

  let { inspectorTitle = $bindable('') }: { inspectorTitle?: string } = $props()

  const project = $derived(projectState.project!)
  const langId = $derived(projectState.currentLanguageId)
  /** 回到这一页时接着看上次那篇文档、上次的视图 */
  const memo = ui.memo<{
    lang: Id | null
    selectedId: Id | null
    view: 'edit' | 'split' | 'preview'
    folderId: Id
    folderView: boolean
    directoryRoot: boolean
    sidebarOpen: boolean
    recentDocs: Id[]
    editorMode: 'visual' | 'source'
    visualPositions: Map<Id, VisualPosition>
    editorPositions: Map<
      string,
      {
        start: number
        end: number
        direction: 'forward' | 'backward' | 'none'
        top: number
        left: number
      }
    >
  }>('docs')
  const editorPositions =
    memo.editorPositions instanceof Map
      ? memo.editorPositions
      : new Map<
          string,
          {
            start: number
            end: number
            direction: 'forward' | 'backward' | 'none'
            top: number
            left: number
          }
        >()
  memo.editorPositions = editorPositions
  function docEditor(
    node: HTMLTextAreaElement,
    id: string
  ): { update: (value: string) => void; destroy: () => void } {
    let current = id,
      last = {
        start: node.selectionStart,
        end: node.selectionEnd,
        direction: node.selectionDirection,
        top: node.scrollTop,
        left: node.scrollLeft
      },
      frame = 0
    const remember = (): void => {
      last = {
        start: node.selectionStart,
        end: node.selectionEnd,
        direction: node.selectionDirection,
        top: node.scrollTop,
        left: node.scrollLeft
      }
      editorPositions.set(current, last)
      if (editorPositions.size > 256) editorPositions.delete(editorPositions.keys().next().value!)
      ui.saveWorkingStateSoon()
    }
    const restore = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const saved = editorPositions.get(current)
        if (saved) {
          node.setSelectionRange(
            Math.min(saved.start, node.value.length),
            Math.min(saved.end, node.value.length),
            saved.direction
          )
          node.scrollTop = saved.top
          node.scrollLeft = saved.left
          last = saved
        }
      })
    }
    for (const type of ['input', 'select', 'keyup', 'pointerup', 'scroll', 'blur'])
      node.addEventListener(type, remember)
    restore()
    return {
      update: (value) => {
        if (value === current) return
        editorPositions.set(current, last)
        current = value
        restore()
      },
      destroy: () => {
        cancelAnimationFrame(frame)
        editorPositions.set(current, last)
        for (const type of ['input', 'select', 'keyup', 'pointerup', 'scroll', 'blur'])
          node.removeEventListener(type, remember)
      }
    }
  }
  let selectedId = $state<Id | null>(
    memo.lang === projectState.currentLanguageId ? (memo.selectedId ?? null) : null
  )
  // 打开文档页默认看预览；新建文档时自动切到编辑
  let editorMode = $state<'visual' | 'source'>(memo.editorMode ?? 'visual')
  let view = $state<'edit' | 'split' | 'preview'>(memo.view ?? 'preview')
  let folderId = $state<Id>(memo.folderId ?? '')
  let folderView = $state(memo.folderView ?? false)
  let directoryRoot = $state(memo.directoryRoot ?? false)
  let sidebarOpen = $state(memo.sidebarOpen ?? false)
  const folders = $derived(docFoldersFor(project, langId))
  const folderPaths = $derived(new Map(folders.map((folder) => [folder.id, folder.path])))
  const folderIds = $derived(new Set(folders.map((folder) => folder.id)))
  const folderOf = (doc: Pick<DocPage, 'folderId'>): Id =>
    doc.folderId && folderIds.has(doc.folderId) ? doc.folderId : ''

  const matchingDocs = $derived.by(() => {
    const pq = parseQuery(ui.search, SEARCH_FIELDS.docs)
    return project.docs.filter(
      (d) =>
        (!langId || d.languageId === langId || d.languageId === null) &&
        matchQuery(pq, (f) =>
          f === 'title' ? [d.title] : f === 'body' ? [d.markdown] : [d.title, d.markdown]
        )
    )
  })
  const list = $derived(
    ui.search.trim() ? matchingDocs : matchingDocs.filter((d) => folderOf(d) === folderId)
  )
  const selected = $derived(project.docs.find((d) => d.id === selectedId) ?? null)
  let recentDocs = $state.raw<Id[]>(Array.isArray(memo.recentDocs) ? memo.recentDocs : [])
  $effect(() => {
    const id = selected?.id
    if (!id) return
    untrack(() => {
      if (recentDocs[0] === id) return
      recentDocs = rememberDocument(recentDocs, id)
      memo.recentDocs = recentDocs
      ui.saveWorkingStateSoon()
    })
  })
  const allDocTags = $derived([...new Set(project.docs.flatMap((doc) => doc.tags ?? []))].sort())
  $effect(() => {
    if (!validDocFolder(project, folderId)) folderId = ''
    if (selected && langId && selected.languageId && selected.languageId !== langId)
      selectedId = null
  })
  function pick(d: DocPage): void {
    folderId = folderOf(d)
    selectedId = d.id
    folderView = false
    directoryRoot = false
  }
  function openFolder(id: Id): void {
    if (!validDocFolder(project, id)) return
    folderId = id
    folderView = false
    directoryRoot = false
    ui.search = ''
    sidebarOpen = true
  }
  // 浏览其他目录时保留正文、选区和滚动位置。只有打开具体记录才更换页面。
  function browseFolder(id: Id, root = false): void {
    if (!validDocFolder(project, id)) return
    folderId = id
    directoryRoot = root
    folderView = true
    ui.search = ''
    ui.syntaxOpen = false
    ui.inspectorOpen = true
    resetInspectorScroll()
  }
  function browseRoot(): void {
    browseFolder('', true)
  }
  function resetInspectorScroll(): void {
    void tick().then(() => document.getElementById('inspector-slot')?.scrollTo(0, 0))
  }
  /** `[[…]]`：找得到就画成能点的链接，找不到画成「没找到」的样子，悬浮说清楚缺的是哪一类 */
  const resolveEmbed = $derived.by(() => {
    void projectState.calculationRevision
    return createDocEmbedResolver(project, selected?.languageId ?? langId)
  })
  function resolveLink(inner: string, existingBody = false): MdLink {
    const embedded = parseDocEmbed(inner)
    if (embedded)
      return (
        resolveEmbed(embedded, existingBody) ?? {
          text: t('docs.embedMissing'),
          title: t('docs.embedMissing')
        }
      )
    const { ref, hit } = docLink(project, inner, selected?.languageId ?? null)
    const shown = ref.name + (ref.sub ? ` › ${ref.sub}` : '')
    if (!hit)
      return {
        text: shown,
        title: t('docs.linkMissing', { kind: t(`docs.kinds.${ref.kind}`), name: ref.name })
      }
    return {
      target: { kind: hit.kind, id: hit.id, sub: hit.sub },
      text: shown,
      title: hit.subMissing
        ? t('docs.linkSubMissing', { name: hit.name, sub: ref.sub })
        : `${t(`docs.kinds.${hit.kind}`)} · ${hit.name}${hit.subLabel ? ` › ${hit.subLabel}` : ''}`
    }
  }
  const html = $derived(selected ? renderDocument(selected, { resolve: resolveLink }) : '')
  let reference = $state<string | null>(null)

  // 在同一篇文档内替换渲染后的正文时，保留右栏自己的阅读位置。
  function previewBody(
    node: HTMLElement,
    value: { id: Id; html: string }
  ): {
    update: (next: { id: Id; html: string }) => void
  } {
    let docId = value.id
    const update = (next: { id: Id; html: string }): void => {
      const pane = node.parentElement!
      const top = docId === next.id ? pane.scrollTop : 0
      const left = docId === next.id ? pane.scrollLeft : 0
      node.innerHTML = next.html
      pane.scrollTop = top
      pane.scrollLeft = left
      docId = next.id
    }
    update(value)
    return { update }
  }

  $effect(() => {
    inspectorTitle = importBatch
      ? t('docs.importPages')
      : showDirectory
        ? t('sharedFolders.view')
        : t('docs.page')
  })
  $effect(() => {
    const id = ui.takePending('doc')
    if (id) {
      const target = project.docs.find((doc) => doc.id === id)
      if (!target) return
      if (target.languageId && langId && target.languageId !== langId)
        projectState.currentLanguageId = target.languageId
      ui.search = ''
      pick(target)
      ui.cancelScrollRestore('docs')
      reference = ui.takePendingSub()
      if (reference) view = 'preview'
    }
  })
  $effect(() => {
    const ref = reference
    if (!ref || !selected || view === 'edit') return
    const id = ref.slice(ref.indexOf(':') + 1)
    const text = project.sentences
      .find((s) => s.id === id)
      ?.text.trim()
      .replace(/\s+/g, ' ')
    void html
    void tick().then(() => {
      const preview = document.querySelector('[data-tour="docs-preview"]')
      const plain = (node: Node): string =>
        node.nodeType === Node.TEXT_NODE
          ? (node.textContent ?? '')
          : node instanceof Element && ['PRE', 'CODE'].includes(node.tagName)
            ? '\0'
            : [...node.childNodes].map(plain).join('')
      const target = ref.startsWith('text:')
        ? [...(preview?.querySelectorAll('q,p,li,blockquote,div') ?? [])].find((e) =>
            hasSentenceTextMention(plain(e), text ?? '')
          )
        : [...(preview?.querySelectorAll('[data-kind="sentence"]') ?? [])].find(
            (e) => (e as HTMLElement).dataset.id === id
          )
      if (target) {
        target.scrollIntoView({ block: 'center' })
        flashOn(target as HTMLElement, false).update(true)
      }
      reference = null
    })
  })
  // 「返回」用：报上当前位置，返回时原样恢复
  $effect(() =>
    ui.reportView('docs', () => ({
      kind: 'doc',
      lang: projectState.currentLanguageId,
      id: selectedId,
      docView: view,
      docEditor: editorMode,
      docFolder: folderId,
      root: directoryRoot ? '1' : '',
      folders: folderView ? '1' : ''
    }))
  )
  $effect(() => {
    const r = ui.takeRestore('docs')
    if (!r) return
    const v: PageView = r.view ?? {}
    selectedId = v.id ?? null
    directoryRoot = v.root === '1'
    folderView = v.folders === '1'
    folderId = v.docFolder ?? (selected ? docFolderOf(project, selected) : '')
    if (v.docView === 'edit' || v.docView === 'split' || v.docView === 'preview') view = v.docView
    if (v.docEditor === 'source' || v.docEditor === 'visual') editorMode = v.docEditor
    const { reading } = r
    if (reading && v.id) {
      const id = v.id
      void tick().then(() => {
        if (selectedId === id && ui.section === 'docs') restoreDocumentPosition(id, reading)
      })
    }
  })
  $effect(() => {
    Object.assign(memo, {
      lang: projectState.currentLanguageId,
      selectedId,
      editorMode,
      view,
      folderId,
      folderView,
      directoryRoot,
      sidebarOpen
    })
  })

  function pasteHere(): void {
    const owner = project,
      target = folderId
    void pasteProjectRecords(
      owner,
      target,
      undefined,
      () => projectState.project === owner && folderId === target,
      { allowFolders: !!target }
    )
  }
  function touch(d?: DocPage): void {
    if (projectState.readOnly) return
    if (d) d.updatedAt = now()
    projectState.touch()
  }
  let fileInput: HTMLInputElement
  let importBatch = $state.raw<
    | (DocumentBatch & {
        owner: Project
        folder: Id
      })
    | null
  >(null)
  const showDirectory = $derived(!importBatch && (folderView || !selected))
  let reading = $state(false)
  const importLifetime = new AbortController()
  onDestroy(() => importLifetime.abort())
  const customStyle = $derived(pageStyles(selected?.css))
  const fontSheet = $derived(documentFontStyles(project.settings.documentFonts))
  $effect(() => {
    if (importBatch && (importBatch.owner !== project || projectState.readOnly)) importBatch = null
  })
  $effect(() => {
    if (!fontSheet) return
    const style = document.createElement('style')
    style.textContent = fontSheet
    document.head.appendChild(style)
    return () => style.remove()
  })
  $effect(() => {
    if (!selected || (view === 'edit' && editorMode === 'source') || !customStyle.css) return
    const style = document.createElement('style')
    style.textContent = customStyle.css
    document.head.appendChild(style)
    return () => style.remove()
  })
  async function importFiles(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!files.length || reading || projectState.readOnly) return
    const owner = project,
      folder = folderId
    reading = true
    try {
      const language = langId
      const result =
        files.length > 1
          ? await ui.withProgress(
              t('docs.importPages'),
              files.length,
              (signal, report) => importDocumentBatch(files, language, signal, report),
              importLifetime.signal
            )
          : await readDocumentFiles(files, language)
      if (result && !importLifetime.signal.aborted && project === owner && !projectState.readOnly) {
        importBatch = {
          ...prepareDocumentFonts(result, owner.settings.documentFonts),
          owner,
          folder
        }
        ui.syntaxOpen = false
        ui.inspectorOpen = true
        resetInspectorScroll()
      }
    } finally {
      reading = false
    }
  }
  function commitImport(pages: DocPage[]): void {
    if (!importBatch || projectState.readOnly || importBatch.owner !== project || !pages.length)
      return
    const folder = importBatch.folder
    if (folder && validDocFolder(project, folder)) for (const page of pages) page.folderId = folder
    const existing = project.settings.documentFonts ?? []
    const fonts = selectedDocumentFonts(pages, importBatch.fontsByPage, existing)
    if (fonts.length > existing.length) project.settings.documentFonts = fonts
    project.docs.unshift(...pages)
    importBatch = null
    ui.search = ''
    pick(pages[0])
    view = 'preview'
    touch()
  }
  function followImportedLink(event: MouseEvent): void {
    if (!selected || !(event.target instanceof Element)) return
    const a = event.target.closest<HTMLAnchorElement>('a[href]')
    if (!a || a.closest('[data-kind]') || !selected.sourcePath) return
    const selection = a.ownerDocument.getSelection()
    if (
      event.detail &&
      selection?.rangeCount &&
      !selection.isCollapsed &&
      selection.getRangeAt(0).intersectsNode(a)
    )
      return
    const href = a.dataset.docLink || a.getAttribute('href')
    if (!href) return
    const match = documentDestination(project.docs, selected, href)
    if (a.dataset.docLink || match) event.preventDefault()
    if (!match || (langId && match.page.languageId && match.page.languageId !== langId)) return
    pick(match.page)
    void tick().then(() => {
      if (selected?.id !== match.page.id) return
      const pane = document.querySelector<HTMLElement>('[data-tour="docs-preview"]')
      const target = pane?.querySelector<HTMLElement>(
        '[data-doc-anchor="' + CSS.escape(match.anchor) + '"]'
      )
      if (target) target.scrollIntoView({ block: 'start' })
      else if (pane) pane.scrollTop = 0
    })
  }
  function add(): void {
    if (projectState.readOnly) return
    const d = createDoc(langId, t('docs.untitled'))
    if (folderId && validDocFolder(project, folderId)) d.folderId = folderId
    if (ui.prefs.defaultDocFormat === 'html') d.format = 'html'
    project.docs.unshift(d)
    selectedId = d.id
    folderView = false
    directoryRoot = false
    view = 'edit'
    touch()
    queueMicrotask(() => document.getElementById('doc-title')?.focus())
  }
  function remove(d: DocPage): void {
    if (projectState.readOnly) return
    const owner = project
    const idx = project.docs.indexOf(d)
    if (idx < 0) return
    const snap = $state.snapshot(d) as DocPage
    project.docs.splice(idx, 1)
    if (selectedId === d.id) selectedId = null
    touch()
    ui.toast(t('docs.deleted'), {
      action: {
        label: t('common.undo'),
        run: () => {
          if (
            projectState.project !== owner ||
            projectState.readOnly ||
            owner.docs.some((doc) => doc.id === snap.id)
          )
            return
          project.docs.splice(Math.min(idx, project.docs.length), 0, snap)
          pick(snap)
          touch()
        }
      }
    })
  }
  let moving = $state<{ kind: 'doc' | 'folder'; ids: Id[]; target: Id } | null>(null)
  let movingOwner: Project | null = null
  const moveOptions = $derived(folders)
  function movePages(ids: Id[], target?: Id): void {
    if (projectState.readOnly) return
    if (target === undefined) {
      movingOwner = project
      moving = { kind: 'doc', ids, target: folderId }
      return
    }
    if (moveDocs(project, ids, target)) {
      folderId = target
      touch()
    }
  }
  function applyMove(): void {
    if (!moving || movingOwner !== project || projectState.readOnly) return
    const choice = moving
    moving = null
    if (choice.kind === 'doc') movePages(choice.ids, choice.target)
  }
  function pageDrag(event: DragEvent, id: Id): void {
    if (projectState.readOnly || !event.dataTransfer) {
      event.preventDefault()
      return
    }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(DOC_PAGE_DRAG, JSON.stringify({ projectId: project.meta.id, id }))
  }
  function changeLanguage(d: DocPage): void {
    if (langId && d.languageId) projectState.currentLanguageId = d.languageId
    touch(d)
  }
  async function exportMd(d: DocPage): Promise<void> {
    await platform.saveTextFile(
      `${d.title || 'doc'}.md`,
      (d.sourcePath ? '' : `# ${d.title}\n\n`) + documentMarkdown(d)
    )
  }
  async function exportHtml(d: DocPage): Promise<void> {
    await platform.saveTextFile(
      `${d.title || 'doc'}.html`,
      documentHtmlPage(
        d,
        { resolve: resolveLink },
        project.settings.readingLineHeight,
        project.settings.documentFonts
      )
    )
  }
  async function exportPdf(d: DocPage): Promise<void> {
    // 链接照样解析：导出的纸面上不该留着 `语素:` 这样的前缀
    const page = documentHtmlPage(
      d,
      { resolve: resolveLink },
      project.settings.readingLineHeight,
      project.settings.documentFonts
    )
    await platform.exportPdf(page, `${d.title || 'doc'}.pdf`)
  }
  /** 点链接：跳到对应模块并定位、高亮那一条（各页面自己认 pendingSelect） */
  function onPreviewClick(e: MouseEvent): void {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-kind][data-id], a')
    if (!a) return
    const selection = a.ownerDocument.getSelection()
    if (
      e.detail > 0 &&
      selection &&
      !selection.isCollapsed &&
      selection.rangeCount &&
      selection.getRangeAt(0).intersectsNode(a)
    ) {
      e.preventDefault()
      return
    }
    if (!a.dataset.kind) return
    e.preventDefault()
    followReference(a.dataset.kind as DocLinkKind, a.dataset.id!, a.dataset.sub)
  }
  function onPreviewKey(e: KeyboardEvent): void {
    if (
      e.key !== 'Enter' ||
      !(e.target instanceof HTMLElement) ||
      e.target.matches('a[href]') ||
      !e.target.dataset.kind ||
      !e.target.dataset.id
    )
      return
    e.preventDefault()
    followReference(e.target.dataset.kind, e.target.dataset.id, e.target.dataset.sub)
  }
  function followReference(kind: string, id: Id, sub?: string): void {
    if (kind === 'phoneme' || kind === 'orthography') {
      const language = project.languages.find((l) =>
        kind === 'phoneme'
          ? l.phonemes.some((p) => p.id === id)
          : l.orthographies.some((o) => o.id === id)
      )
      if (language) ui.jump('phonology', kind, id, language.id)
      return
    }
    if (kind === 'soundRule') {
      ui.jump('soundChanges', 'documentRule', id, undefined, sub)
      return
    }
    if (!Object.hasOwn(DOC_LINK_TARGET, kind)) return
    const to = DOC_LINK_TARGET[kind as DocLinkKind]
    if (!to) return
    ui.jump(to.section as Section, to.pending, id, linkLanguage(kind as DocLinkKind, id), sub)
  }
  /** 目标在哪门语言：跳之前先切过去，「返回」才回得到原来那门 */
  function linkLanguage(kind: DocLinkKind, id: Id): Id | null | undefined {
    if (kind === 'script')
      return project.languages.find((l) => l.scripts.some((sc) => sc.id === id))?.id
    if (kind === 'paradigm')
      return project.paradigms.find((p) => p.id === id)?.languageId ?? undefined
    if (kind === 'language') return id
    if (kind === 'lexeme') return project.lexemes.find((x) => x.id === id)?.languageId
    if (kind === 'morpheme') return project.morphemes.find((x) => x.id === id)?.languageId
    if (kind === 'sentence') return project.sentences.find((x) => x.id === id)?.languageId
    if (kind === 'phrase') return project.phrasebook.find((x) => x.id === id)?.languageId
    if (kind === 'doc') return project.docs.find((x) => x.id === id)?.languageId ?? undefined
    return undefined
  }
  /** 插入链接的选择器开着没有 */
  let scriptPosition = $state<ScriptPosition | null>(null)
  const { toggle: toggleScript, attach: scriptInput } = scriptTyping(
    (kind) => (scriptPosition = kind)
  )
  let pickerOpen = $state(false)
  let embedding = $state(false)
  const visualPositions = (memo.visualPositions ??= new Map<Id, VisualPosition>())
  let visual: VisualEditor | undefined
  let active = $state<DocumentTool[]>([])
  let inTable = $state(false)
  let field: HTMLTextAreaElement | undefined = $state()
  let bookmark: {
    id: Id
    value: string
    start: number
    end: number
    top: number
    left: number
  } | null = null

  function visualInput(
    node: HTMLElement,
    options: VisualOptions
  ): { update: (next: VisualOptions) => void; destroy: () => void } {
    active = []
    inTable = false
    const editor = new VisualEditor(node, options)
    visual = editor
    return {
      update: (next) => editor.update(next),
      destroy: () => {
        editor.destroy()
        if (visual === editor) visual = undefined
      }
    }
  }
  function visualKey(event: KeyboardEvent): void {
    if (projectState.readOnly || event.defaultPrevented) return
    if (
      matchesShortcut('docInsertInternalLink', event) ||
      matchesShortcut('docInsertLink', event)
    ) {
      event.preventDefault()
      event.stopPropagation()
      rememberSelection()
      void command({ kind: 'link' })
    }
  }
  function checkTable(): void {
    if (field)
      inTable = !!sourceTable(
        field.value,
        field.selectionStart,
        field.dataset.documentSource === 'html'
      )
  }
  function rememberSelection(): void {
    if (editorMode === 'visual') {
      visual?.remember()
      return
    }
    if (!field || !selected) return
    checkTable()
    bookmark = {
      id: selected.id,
      value: field.value,
      start: field.selectionStart,
      end: field.selectionEnd,
      top: field.scrollTop,
      left: field.scrollLeft
    }
  }
  function sourceCommand(edit: ScriptEdit | null, script?: ScriptPosition): void {
    const ta = field
    if (!ta || !selected || projectState.readOnly) return
    const pos = bookmark?.id === selected.id && bookmark.value === ta.value ? bookmark : null
    bookmark = null
    const top = pos?.top ?? ta.scrollTop,
      left = pos?.left ?? ta.scrollLeft
    ta.focus({ preventScroll: true })
    if (pos) ta.setSelectionRange(pos.start, pos.end)
    if (script) toggleScript(script)
    else if (edit) applyEdit(ta, edit)
    ta.scrollTop = top
    ta.scrollLeft = left
    checkTable()
  }
  async function command(item: InsertCommand): Promise<void> {
    const doc = selected,
      mode = editorMode
    if (!doc || projectState.readOnly || view === 'preview') return
    if (item.kind === 'link' || item.kind === 'embed') {
      embedding = item.kind === 'embed'
      pickerOpen = true
      return
    }
    if (item.kind === 'image') {
      const file = item.file
      if (file.size > MAX_DOCUMENT_IMAGE) {
        ui.toast(t('docs.imageLimit'), { kind: 'error' })
        return
      }
      const url = await readDocumentImage(file)
      if (selected !== doc || editorMode !== mode || projectState.readOnly || (!visual && !field))
        return
      if (!url) {
        ui.toast(t('docs.tools.imageError'), { kind: 'error' })
        return
      }
      item = {
        kind: 'insert',
        value:
          mode === 'source' && documentFormat(doc) === 'markdown'
            ? markdownImage(file.name, url)
            : '<img src="' + url + '" alt="' + escapeDocumentText(file.name) + '">'
      }
    }
    if (
      mode === 'source' &&
      item.kind === 'insert' &&
      item.value.startsWith('[[') &&
      item.value.endsWith(']]') &&
      documentFormat(doc) === 'html'
    ) {
      item = { ...item, label: resolveLink(item.value.slice(2, -2)).text }
    }
    if (mode === 'visual') {
      if (visual?.execute(item) === false && item.kind === 'tableEdit')
        ui.toast(t('docs.tools.tableError'))
    } else if (field) {
      if (item.kind === 'sup' || item.kind === 'sub') {
        sourceCommand(null, item.kind)
        return
      }
      const pos = bookmark?.id === doc.id && bookmark.value === field.value ? bookmark : null
      const edit = sourceEdit(
        field.value,
        pos?.start ?? field.selectionStart,
        pos?.end ?? field.selectionEnd,
        documentFormat(doc) === 'html',
        item
      )
      if (!edit && item.kind === 'tableEdit') ui.toast(t('docs.tools.tableError'))
      sourceCommand(edit)
    }
  }
  function editMode(mode: 'visual' | 'source'): void {
    if (editorMode !== mode) {
      active = []
      inTable = false
      bookmark = null
    }
    editorMode = mode
    if (view === 'preview') view = 'edit'
  }
  function onSourceKey(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (!selected || event.defaultPrevented || event.isComposing || pickerOpen) return
    const field = event.currentTarget
    if (matchesShortcut('docOpenLink', event)) {
      const links = /\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|<a\b[^>]*>[\s\S]*?<\/a>/gi
      const hit = [...field.value.matchAll(links)].find(
        (match) =>
          match.index <= field.selectionStart && field.selectionEnd <= match.index + match[0].length
      )
      if (!hit) return
      const rendered = renderDocument({ ...selected, markdown: hit[0] }, { resolve: resolveLink })
      const anchor = new DOMParser().parseFromString(rendered, 'text/html').querySelector('a')
      if (!anchor) return
      if (anchor.dataset.kind && anchor.dataset.id)
        followReference(anchor.dataset.kind as DocLinkKind, anchor.dataset.id, anchor.dataset.sub)
      else if (/^https?:\/\//i.test(anchor.href)) void platform.openExternal(anchor.href)
      else return
    } else if (!projectState.readOnly && matchesShortcut('docInsertInternalLink', event)) {
      rememberSelection()
      pickerOpen = true
    } else if (!projectState.readOnly && matchesShortcut('docInsertLink', event)) {
      const label =
        field.value.slice(field.selectionStart, field.selectionEnd) || t('docs.insertLink')
      const html = documentFormat(selected) === 'html'
      const link = html
        ? '<a href="https://">' + escapeDocumentText(label) + '</a>'
        : '[' + label + '](https://)'
      const start = html ? '<a href="'.length : label.length + 3
      rememberSelection()
      const at = field.selectionStart
      sourceCommand({
        from: at,
        to: field.selectionEnd,
        text: link,
        start: at + start,
        end: at + start + 'https://'.length
      })
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<div class="page">
  <div class="page-head row">
    <h1>{t('docs.title')}</h1>
    <GuideLink section="docs" />
    <span class="grow"></span>
    {#if selected}
      <div class="seg" data-doc-modes>
        <button
          data-doc-mode="visual"
          class:active={editorMode === 'visual'}
          aria-pressed={editorMode === 'visual'}
          onclick={() => editMode('visual')}
          ><TextCursorInput size={14} />{t('docs.visualEditor')}</button
        >
        <button
          data-doc-mode="source"
          class:active={editorMode === 'source'}
          aria-pressed={editorMode === 'source'}
          onclick={() => editMode('source')}><CodeXml size={14} />{t('docs.sourceEditor')}</button
        >
      </div>
      <div class="seg" data-tour="docs-views">
        <button class:active={view === 'edit'} onclick={() => (view = 'edit')}
          ><Pencil size={14} />{t('docs.edit')}</button
        >
        <button class:active={view === 'split'} onclick={() => (view = 'split')}
          ><Columns2 size={14} />{t('docs.split')}</button
        >
        <button class:active={view === 'preview'} onclick={() => (view = 'preview')}
          ><Eye size={14} />{t('docs.preview')}</button
        >
      </div>
    {/if}
    <input
      hidden
      type="file"
      multiple
      accept=".md,.markdown,.htm,.html,.css"
      data-doc-files
      bind:this={fileInput}
      onchange={(e) => void importFiles(e.currentTarget)}
    />
    <button
      class="btn"
      data-doc-import
      disabled={projectState.readOnly || reading}
      onclick={() => fileInput.click()}
    >
      <Download size={15} />{t('docs.importPages')}
    </button>
    <button class="btn primary" data-tour="docs-add" disabled={projectState.readOnly} onclick={add}
      ><Plus size={16} />{t('docs.add')}</button
    >
  </div>
  <ProjectDirectory
    kind="doc"
    navigationOnly
    currentId={folderId}
    rootView={directoryRoot}
    {sidebarOpen}
    ontoggleSidebar={() => (sidebarOpen = !sidebarOpen)}
    onroot={browseRoot}
    onbrowse={browseFolder}
    onopen={openFolder}
  />
  <Hint
    id="docs"
    text={t(selected && documentFormat(selected) === 'html' ? 'docs.htmlSyntax' : 'docs.hint')}
  />
  <RecordClipboardTools
    controls={false}
    {project}
    kind="doc"
    ids={selectedId ? [selectedId] : []}
    {folderId}
    enabled={!pickerOpen}
    onpasted={(ids) => {
      selectedId = ids[0] ?? null
    }}
  />

  <div class="body">
    {#if sidebarOpen}<aside
        class="pages"
        id="docs-sidebar"
        data-page-sidebar="docs"
        data-tour="docs-list"
      >
        <DocumentGroups documents={matchingDocs} recent={recentDocs} {selectedId} onpick={pick} />
        <ProjectDirectory
          kind="doc"
          currentId={folderId}
          compact
          rootView={directoryRoot}
          onroot={browseRoot}
          onopen={openFolder}
          onbrowse={browseFolder}
        />
        <div class="small muted folder-path" data-doc-folder-path>
          {folderPaths.get(folderId) ?? 'Default'}
        </div>
        {#each list as d (d.id)}
          <button
            class="pg"
            class:active={selectedId === d.id}
            onclick={() => pick(d)}
            data-doc-page={d.id}
            draggable={!projectState.readOnly}
            ondragstart={(event) => pageDrag(event, d.id)}
            use:deletable={{
              selected: selectedId === d.id,
              select: () => {
                pick(d)
              },
              actions: [
                {
                  label: t('sharedFolders.copy'),
                  run: () => copyProjectRecords(project, [{ kind: 'doc', id: d.id }], 'copy')
                },
                {
                  label: t('sharedFolders.cut'),
                  disabled: projectState.readOnly,
                  run: () => copyProjectRecords(project, [{ kind: 'doc', id: d.id }], 'cut')
                },
                {
                  label: t('sharedFolders.paste'),
                  disabled: projectState.readOnly,
                  run: pasteHere
                },
                {
                  label: t('docFolders.movePage'),
                  disabled: projectState.readOnly,
                  run: () => movePages([d.id])
                }
              ],
              remove: () => remove(d)
            }}
          >
            <FileText size={14} />
            <span class="grow ellip">{d.title || t('docs.untitled')}</span>
            {#if ui.search.trim()}<span
                class="tiny muted"
                title={folderPaths.get(folderOf(d)) ?? 'Default'}
                >{folderPaths.get(folderOf(d)) ?? 'Default'}</span
              >{/if}
            {#if d.tags?.length}
              <span class="tiny muted ellip doc-tags" title={d.tags.join(', ')}
                >{d.tags.join(', ')}</span
              >
            {/if}
          </button>
        {/each}
        {#if list.length === 0}<p class="small muted">{t('docs.empty')}</p>{/if}
      </aside>{/if}
    {#if selected}
      {@const d = selected}
      <div
        class="editor"
        class:split={view === 'split'}
        use:documentSelectionLookup={{
          project,
          languageId:
            d.languageId ??
            langId ??
            project.settings.defaultLanguageId ??
            project.languages[0]?.id,
          revision: projectState.calculationRevision,
          docId: d.id,
          enabled: ui.prefs.documentSelectionLookup !== false
        }}
      >
        {#if view !== 'preview'}
          <div class="pane">
            {#key d.id}
              <DocumentToolbar
                {inTable}
                activeScript={scriptPosition}
                {active}
                onprepare={rememberSelection}
                oncommand={(item) => void command(item)}
              />
            {/key}
            {#if editorMode === 'visual'}
              <div
                class="preview md-body visual-pane"
                data-working-scroll="docs-visual"
                data-reader-id={d.id}
              >
                <div
                  class="visual-editor"
                  data-doc-content
                  data-doc-visual
                  contenteditable={!projectState.readOnly}
                  role="textbox"
                  tabindex="0"
                  aria-multiline="true"
                  aria-readonly={projectState.readOnly}
                  aria-label={t('docs.visualEditor')}
                  use:visualInput={{
                    positions: visualPositions,
                    page: d,
                    markdown: d.markdown,
                    format: documentFormat(d),
                    resolve: resolveLink,
                    change: (text) => {
                      if (!projectState.readOnly && selected === d) {
                        d.markdown = text
                        touch(d)
                      }
                    },
                    selection: (tools, table) => {
                      active = tools
                      inTable = table
                    },
                    key: visualKey
                  }}
                ></div>
              </div>
            {:else}
              <textarea
                id="doc-md"
                bind:this={field}
                onselect={checkTable}
                onkeyup={checkTable}
                onpointerup={checkTable}
                use:docEditor={d.id}
                use:scriptInput={d.id}
                class="textarea md"
                bind:value={d.markdown}
                readonly={projectState.readOnly}
                oninput={() => touch(d)}
                onkeydown={onSourceKey}
                data-document-source={documentFormat(d)}
                placeholder={t(
                  documentFormat(d) === 'html' ? 'docs.htmlPlaceholder' : 'docs.placeholder'
                )}
              ></textarea>
            {/if}
          </div>
        {/if}
        {#if view !== 'edit'}
          <div
            class="pane preview md-body"
            data-working-scroll="docs-preview"
            data-reader-id={d.id}
            data-tour="docs-preview"
            role="presentation"
            onclick={(e) => {
              followImportedLink(e)
              if (!e.defaultPrevented) onPreviewClick(e)
            }}
            onkeydown={onPreviewKey}
          >
            {#if !d.sourcePath}<h1>{d.title}</h1>{/if}
            <div
              class="preview-body"
              data-doc-content
              class:styled={!!customStyle.css}
              use:previewBody={{ id: d.id, html }}
            ></div>
          </div>
        {/if}
      </div>
    {:else}
      <div class="grow center muted">{t('docs.select')}</div>
    {/if}
  </div>
</div>

{#if moving}<div class="overlay" role="dialog" aria-modal="true" tabindex="-1" data-doc-move-dialog>
    <div class="move-dialog card">
      <h3>{t(moving.kind === 'doc' ? 'docFolders.movePage' : 'docFolders.moveFolder')}</h3>
      <label
        >{t('docFolders.destination')}<select
          class="select"
          data-doc-move-target
          bind:value={moving.target}
          >{#each moveOptions as folder (folder.id)}<option value={folder.id}>{folder.path}</option
            >{/each}</select
        ></label
      >
      <div class="row">
        <span class="grow"></span><button class="btn" onclick={() => (moving = null)}
          >{t('common.cancel')}</button
        ><button
          class="btn primary"
          data-doc-move-confirm
          disabled={projectState.readOnly ||
            !moveOptions.some((folder) => folder.id === moving?.target)}
          onclick={applyMove}>{t('docFolders.move')}</button
        >
      </div>
    </div>
  </div>{/if}

{#if pickerOpen && selected}
  <DocLinkPicker
    embed={embedding}
    languageId={selected.languageId ?? langId}
    onpick={(text) => void command({ kind: 'insert', value: text })}
    onclose={() => {
      pickerOpen = false
      embedding = false
    }}
  />
{/if}

{#if !importBatch && selected}
  <Portal>
    <DirectoryInspector
      kind="doc"
      label={t('docs.page')}
      folders={folderView}
      onchange={(next) => (folderView = next)}
    />
  </Portal>
{/if}

{#if importBatch}
  <Portal>
    {#key importBatch}
      <DocumentImportPreview
        docs={importBatch.docs}
        errors={importBatch.errors}
        fontsByPage={importBatch.fontsByPage}
        oncancel={() => (importBatch = null)}
        onconfirm={commitImport}
      />
    {/key}
  </Portal>
{:else if showDirectory}
  <Portal>
    <ProjectDirectory
      kind="doc"
      inInspector
      currentId={folderId}
      rootView={directoryRoot}
      onroot={browseRoot}
      onopen={openFolder}
      onbrowse={browseFolder}
    />
  </Portal>
{:else if selected}
  {@const d = selected}
  <Portal>
    <div class="field">
      <label for="doc-title">{t('docs.pageTitle')}</label><input
        id="doc-title"
        class="input"
        bind:value={d.title}
        readonly={projectState.readOnly}
        oninput={() => touch(d)}
      />
    </div>
    <div class="field">
      <label for="doc-lang">{t('docs.language')}</label>
      <select
        id="doc-lang"
        class="select"
        bind:value={d.languageId}
        disabled={projectState.readOnly}
        onchange={() => changeLanguage(d)}
      >
        <option value={null}>{t('docs.projectWide')}</option>
        {#each project.languages as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
      </select>
    </div>
    <div class="field">
      <label for="doc-folder">{t('docFolders.title')}</label><select
        id="doc-folder"
        class="select"
        data-doc-page-folder
        value={folderOf(d)}
        disabled={projectState.readOnly}
        onchange={(event) => movePages([d.id], event.currentTarget.value)}
        >{#each folders as folder (folder.id)}<option value={folder.id}>{folder.path}</option
          >{/each}</select
      >
    </div>
    <p class="small muted">{t('docs.updated')}: {d.updatedAt.slice(0, 16).replace('T', ' ')}</p>
    <div class="field" data-doc-tags>
      <span class="small muted">{t('common.tags')}</span>
      {#if projectState.readOnly}<div>
          {(d.tags ?? []).join(', ') || '—'}
        </div>{:else}{#key d.id}<TagInput
            tags={[...(d.tags ?? [])]}
            suggestions={allDocTags}
            onchange={(tags) => {
              if (projectState.readOnly) return
              d.tags = [...tags]
              touch(d)
            }}
          />{/key}{/if}
    </div>

    <div class="field">
      <label for="doc-format">{t('docs.format')}<HelpDot tip={t('docs.formatHint')} /></label>
      <select
        id="doc-format"
        class="select"
        data-document-format
        value={documentFormat(d)}
        disabled={projectState.readOnly}
        onchange={(e) => {
          d.format = e.currentTarget.value === 'html' ? 'html' : 'markdown'
          touch(d)
        }}
      >
        <option value="markdown">Markdown</option><option value="html">HTML</option>
      </select>
    </div>
    {#key d.id}
      <DocumentCssField
        css={d.css}
        invalid={customStyle.invalid}
        readOnly={projectState.readOnly}
        title={d.sourcePath ? '' : d.title}
        body={() => html}
        onchange={(value) => {
          if (projectState.readOnly || selected !== d || (d.css ?? '') === value) return
          d.css = value
          touch(d)
        }}
      />
    {/key}
    <div class="row wrap">
      <button class="btn sm" onclick={() => exportMd(d)}><Upload size={14} />Markdown</button>
      <button class="btn sm" data-document-export-html onclick={() => exportHtml(d)}
        ><Upload size={14} />HTML</button
      >
      <button class="btn sm" onclick={() => exportPdf(d)}><Upload size={14} />PDF</button>
    </div>
    <p class="small muted">{t(documentFormat(d) === 'html' ? 'docs.htmlSyntax' : 'docs.syntax')}</p>
    <button class="btn sm danger" disabled={projectState.readOnly} onclick={() => remove(d)}
      ><Trash2 size={14} />{t('common.delete')}</button
    >
  </Portal>
{/if}

<style>
  .doc-tags {
    max-inline-size: 40%;
  }
  .page {
    padding: 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100%;
  }
  .page-head {
    flex-wrap: wrap;
    gap: 10px;
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 14px;
  }
  .pages {
    width: 250px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow: auto;
  }
  .folder-path {
    padding: 4px 8px;
    overflow-wrap: anywhere;
  }
  .move-dialog {
    width: min(420px, 90vw);
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 18px;
  }
  .move-dialog label {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pg {
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: start;
    border: 0;
    background: none;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    color: var(--text-2);
    font-size: 13px;
    width: 100%;
  }
  .pg:hover {
    background: var(--bg-hover);
  }
  .pg.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .ellip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .editor {
    container: doc-editor / inline-size;
    grid-auto-rows: minmax(0, 1fr);
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 12px;
  }
  @container doc-editor (width < 500px) {
    .editor.split > .pane {
      grid-column: 1 / -1;
    }
    .editor.split .md {
      min-height: 0;
    }
    .editor :global([data-tour='docs-toolbar']) {
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: thin;
      flex: none;
    }
    .editor :global([data-doc-tool]) {
      flex: none;
    }
    .editor .preview {
      padding: 8px 10px;
    }
  }
  .editor.split {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .pane {
    min-inline-size: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .visual-pane {
    contain: paint;
    flex: 1;
    min-block-size: 0;
  }
  /* 导入页面可能给 body 设了最小宽度，编辑区仍须服从实际可用列宽。 */
  .visual-pane .visual-editor[data-doc-content] {
    min-block-size: 100%;
    min-inline-size: 0 !important;
    max-inline-size: 100%;
    outline: none;
    overflow-wrap: anywhere;
    cursor: text;
    contain: layout;
    flex: none;
    white-space: normal;
  }
  .visual-editor :global([data-doc-token]),
  .visual-editor :global([data-qon-formula]) {
    white-space: normal;
    user-select: all;
  }
  .visual-editor :global([data-kind]) {
    cursor: text;
  }
  .visual-pane:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .preview :global(img) {
    max-inline-size: 100%;
    block-size: auto;
  }
  .visual-editor :global(table),
  .preview-body :global(table) {
    max-inline-size: 100%;
  }
  .visual-editor :global(table),
  .preview-body:not(.styled) :global(table) {
    /* 正文使用 display:contents 时，表格就是滚动栏的弹性子项，长文档中不可压缩到零。 */
    flex: none;
    display: block;
    overflow-x: auto;
  }
  @container doc-editor (width < 650px) {
    .visual-editor :global(table) {
      margin-inline: 0 !important;
    }
  }
  .md {
    flex: 1;
    min-height: 0;
    font-family: var(--font-mono);
    font-size: 13px;
    line-height: 1.55;
    resize: none;
  }
  .preview {
    overflow: auto;
    padding: 14px 18px;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-family: var(--font-corpus-tr);
  }
  .preview h1 {
    margin: 0 0 10px;
    font-size: 22px;
  }
  .preview :global(h2) {
    font-size: 18px;
    margin: 16px 0 6px;
  }
  .preview :global(h3) {
    font-size: 15px;
    margin: 12px 0 4px;
  }
  .preview :global(p) {
    margin: 6px 0;
  }
  .preview :global(table) {
    border-collapse: collapse;
    margin: 8px 0;
  }
  .preview :global(td),
  .preview :global(th) {
    border: 1px solid var(--border);
    padding: 3px 8px;
  }
  .preview :global(code) {
    font-family: var(--font-mono);
    background: var(--bg-sunken);
    padding: 0 4px;
    border-radius: 3px;
  }
  .preview :global(pre) {
    background: var(--bg-sunken);
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    overflow: auto;
  }
  .preview :global(blockquote) {
    border-inline-start: 3px solid var(--border-strong);
    margin: 6px 0;
    padding-inline-start: 10px;
    color: var(--text-2);
  }
  .preview :global([data-kind][data-id]) {
    cursor: pointer;
  }
  .preview :global([data-kind][data-id]:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .preview :global(.qe) {
    display: block;
    margin-block: 0.6em;
    padding: 0.45em 0.8em;
    color: inherit;
    border-inline-start: 3px solid var(--accent);
    text-decoration: none;
    background: var(--bg-sunken);
    border-start-end-radius: var(--radius-sm);
    border-end-end-radius: var(--radius-sm);
    overflow-wrap: anywhere;
  }
  .preview :global(.qe:hover) {
    background: var(--accent-soft);
  }
  .preview :global(.qe-primary),
  .preview :global(.qe-line),
  .preview :global(.qe-caption) {
    display: block;
    white-space: pre-wrap;
  }
  .preview :global(.qe-primary) {
    font-family: var(--font-data);
    font-weight: 600;
  }
  .preview :global(.qe-caption),
  .preview :global(.qe-word small) {
    font: 0.86em var(--font-ui);
    color: var(--text-2);
  }
  .preview :global(.qe-analysis) {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3em 1em;
    margin-block: 0.24em;
  }
  .preview :global(.qe-word) {
    display: inline-flex;
    flex-direction: column;
    font-family: var(--font-data);
  }
  .preview :global(a.wl) {
    color: var(--accent-text);
    text-decoration: none;
    border-bottom: 1px solid var(--accent);
  }
  .preview-body:not(.styled) {
    display: contents;
  }
  .preview-body:not(.styled) :global(pre),
  .preview-body:not(.styled) :global(img) {
    flex-shrink: 0;
  }
  .preview-body:not(.styled) :global(td:empty),
  .preview-body:not(.styled) :global(th:empty),
  .visual-editor :global(td:empty),
  .visual-editor :global(th:empty) {
    min-inline-size: 2em;
    height: 1.55em;
  }
  .preview-body.styled {
    flex: none;
    min-inline-size: 0;
    contain: paint;
    overflow-wrap: anywhere;
  }
  .preview-body :global([data-kind][role='link']) {
    cursor: pointer;
  }
  .preview-body :global([data-kind][role='link']:hover) {
    text-decoration: underline;
  }
  .preview {
    overflow-anchor: none;
  }
  .preview :global(a),
  .preview :global(.wl) {
    font: inherit;
    letter-spacing: inherit;
  }
  .preview :global(.wl.missing) {
    color: var(--text-3);
    border-bottom: 1px dashed var(--border-strong);
    cursor: help;
  }
  .center {
    display: grid;
    place-items: center;
  }
  .tiny {
    font-size: 11px;
  }
  @media (max-width: 900px) {
    .pages {
      width: 180px;
    }
  }
</style>
