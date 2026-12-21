<script lang="ts">
  import { documentLatex, latexImageName, latexProjectZip } from '$lib/core/documentLatex'
  import { texPreamble, texText, texHref } from '$lib/core/latexSyntax'
  import { latexEdit, latexTableAt } from '$lib/ui/documentLatexSource'
  import { Download } from '@lucide/svelte'
  import { sourceLinkAt } from '$lib/core/documentSourceLink'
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
    showDocumentTitle,
    renderDocument,
    documentHtmlPage,
    documentMarkdown
  } from '$lib/core/documentFormat'
  import { transferReading } from '$lib/ui/documentReading'
  import { tick, onDestroy } from 'svelte'
  import { documentScripts, originalDocumentText } from '$lib/ui/documentScripts'
  import {
    documentSelectionLookup,
    sourceCharacterAt,
    type DocumentWordRequest
  } from '$lib/ui/documentSelectionLookup'
  import DocWordDialog from '$lib/ui/DocWordDialog.svelte'
  import { restoreListViewPosition } from '$lib/ui/listViewPosition'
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
  import DocumentNotePreview from '$lib/ui/DocumentNotePreview.svelte'
  import DocumentNoteDialog from '$lib/ui/DocumentNoteDialog.svelte'
  import { applyDocumentNote, noteClick } from '$lib/ui/documentNotes'
  import DocumentAnchorDialog from '$lib/ui/DocumentAnchorDialog.svelte'
  import {
    anchorNode,
    linkedAnchor,
    formatAnchorLink,
    formatBookmark
  } from '$lib/core/documentAnchors'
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
    previewPositions: Map<Id, { top: number; left: number }>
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
  let preferredEditor = $state<'visual' | 'source'>(memo.editorMode ?? 'visual')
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
  const latex = $derived(selected?.format === 'latex')
  const editorMode = $derived(latex ? 'source' : preferredEditor)
  let toolbarWidth = $state(1000)
  const compactTools = $derived(!!selected && toolbarWidth < 820)
  const iconModes = $derived(toolbarWidth < 630)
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
  let positionRun = 0
  let stopRestoring: (() => void) | undefined
  function cancelDocumentRestore(): void {
    positionRun++
    stopRestoring?.()
    stopRestoring = undefined
  }
  onDestroy(cancelDocumentRestore)
  function pick(d: DocPage): void {
    cancelDocumentRestore()
    reference = null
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
    const { ref, hit, ambiguous } = docLink(project, inner, selected?.languageId ?? langId)
    const shown = ref.name + (ref.sub ? ` › ${ref.sub}` : '')
    if (!hit)
      return {
        text: shown,
        missingWord:
          !ambiguous && ref.kind === 'lexeme' && ref.name && !ref.name.startsWith('qon:')
            ? ref.name
            : undefined,
        title: ambiguous
          ? t('docs.navigation.ambiguous')
          : t('docs.linkMissing', { kind: t(`docs.kinds.${ref.kind}`), name: ref.name })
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
  let reference = $state.raw<{ page: Id; value: string } | null>(null)

  // 从侧栏切换文章也记录各自的位置，明确的链接目标和返回记录在渲染后覆盖这个默认值。
  const previewPositions =
    memo.previewPositions instanceof Map
      ? memo.previewPositions
      : new Map<Id, { top: number; left: number }>()
  memo.previewPositions = previewPositions
  function previewBody(
    node: HTMLElement,
    value: { id: Id; html: string }
  ): {
    update: (next: { id: Id; html: string }) => void
    destroy: () => void
  } {
    const pane = node.parentElement!
    let docId: Id | null = null
    const remember = (): void => {
      if (!docId || !pane.isConnected) return
      previewPositions.set(docId, { top: pane.scrollTop, left: pane.scrollLeft })
      if (previewPositions.size > 256)
        previewPositions.delete(previewPositions.keys().next().value!)
    }
    const update = (next: { id: Id; html: string }): void => {
      remember()
      const saved = previewPositions.get(next.id)
      node.innerHTML = next.html
      pane.scrollTop = saved?.top ?? 0
      pane.scrollLeft = saved?.left ?? 0
      docId = next.id
    }
    update(value)
    pane.addEventListener('scroll', remember, { passive: true })
    return {
      update,
      destroy: () => {
        remember()
        pane.removeEventListener('scroll', remember)
      }
    }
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
    if (!id) return
    const sub = ui.takePendingSub()
    const target = project.docs.find((doc) => doc.id === id)
    if (!target) {
      ui.toast(t('docs.navigation.missing'))
      return
    }
    if (target.languageId && langId && target.languageId !== langId)
      projectState.currentLanguageId = target.languageId
    ui.search = ''
    pick(target)
    ui.cancelScrollRestore('docs')
    cancelDocumentRestore()
    reference = { page: id, value: sub || 'anchor:' }
    view = 'preview'
  })
  // 返回正文中的例句时，优先选中最里层的段落或表格行，避免把整篇文章当成命中位置。
  function passage(root: HTMLElement, ref: string, id: string): HTMLElement | undefined {
    if (ref.startsWith('link:'))
      return [...root.querySelectorAll<HTMLElement>('[data-kind="sentence"]')].find(
        (n) => n.dataset.id === id
      )
    const excerpt = ref.startsWith('excerpt:')
    if (excerpt && id.includes('\n')) {
      const [address, ...rest] = id.split('\n')
      const hit =
        /^(p|div|section|article|header|footer|li|dt|dd|pre|blockquote|h[1-6]|tr|caption):(\d+)$/.exec(
          address
        )
      const located = hit ? root.querySelectorAll<HTMLElement>(hit[1])[Number(hit[2])] : undefined
      if (located?.getClientRects().length) return located
      id = rest.join(' ')
    }
    const text = (excerpt ? id : project.sentences.find((s) => s.id === id)?.text)
      ?.trim()
      .replace(/\s+/g, ' ')
    if (!text) return
    const plain = (n: Node): string => {
      if (n instanceof Text) return n.data
      if (n instanceof HTMLElement && n.hasAttribute('data-qon-script-source'))
        return originalDocumentText(n)
      if (n instanceof Element) {
        if (!excerpt && n.matches('pre,code')) return '\0'
        if (n.matches('br')) return ' '
        return [...n.childNodes].map(plain).join(n.matches('tr') ? ' ' : '')
      }
      return ''
    }
    let best: HTMLElement | undefined
    for (const n of root.querySelectorAll<HTMLElement>(
      'p,q,li,blockquote,h1,h2,h3,h4,h5,h6,tr,caption,dt,dd,div,section,article,pre'
    )) {
      if (!n.getClientRects().length) continue
      if (best && !best.contains(n)) break
      const candidate = plain(n).trim().replace(/\s+/g, ' ')
      if (excerpt ? candidate.includes(text) : hasSentenceTextMention(candidate, text)) best = n
    }
    return best
  }
  $effect(() => {
    const pending = reference,
      page = selected
    if (!pending || !page || view === 'edit' || page.id !== pending.page) return
    void html
    let cancelled = false
    void tick().then(() => {
      if (cancelled || ui.section !== 'docs' || reference !== pending || selectedId !== page.id)
        return
      const pane = document.querySelector<HTMLElement>('[data-tour="docs-preview"]')
      const root = pane?.querySelector<HTMLElement>('[data-doc-content]')
      if (!pane || !root || pane.dataset.readerId !== page.id) return
      cancelDocumentRestore()
      reference = null
      const ref = pending.value,
        id = ref.slice(ref.indexOf(':') + 1)
      if (ref === 'anchor:') {
        pane.scrollTo(0, 0)
        return
      }
      const section = ref.startsWith('anchor:')
      const target = section ? anchorNode(root, page, id) : passage(root, ref, id)
      if (!target) {
        ui.toast(t('docs.navigation.missing'))
        return
      }
      for (
        let details = target.closest('details');
        details;
        details = details.parentElement?.closest('details') ?? null
      )
        details.open = true
      const offset = target.getBoundingClientRect().top - pane.getBoundingClientRect().top
      const gap = section ? 12 : Math.max(12, (pane.clientHeight - target.offsetHeight) / 2)
      pane.scrollTop += offset - gap
      // 图片与工程字体可能稍后才撑开前面的段落。短暂校准，滚轮和下一次点击会立即接管。
      stopRestoring = restoreListViewPosition(
        pane,
        { top: pane.scrollTop, left: pane.scrollLeft, anchor: { id, offset: gap } },
        () => selectedId === page.id && target.isConnected && ui.section === 'docs',
        () => target
      )
      flashOn(target, false).update(true)
    })
    return () => {
      cancelled = true
    }
  })
  // 「返回」用：报上当前位置，返回时原样恢复
  $effect(() =>
    ui.reportView('docs', () => ({
      kind: 'doc',
      lang: projectState.currentLanguageId,
      id: selectedId,
      docView: view,
      docEditor: preferredEditor,
      docFolder: folderId,
      root: directoryRoot ? '1' : '',
      folders: folderView ? '1' : ''
    }))
  )
  $effect(() => {
    const r = ui.takeRestore('docs')
    if (!r) return
    reference = null
    cancelDocumentRestore()
    const run = positionRun
    const v: PageView = r.view ?? {}
    selectedId = v.id ?? null
    directoryRoot = v.root === '1'
    folderView = v.folders === '1'
    folderId = v.docFolder ?? (selected ? docFolderOf(project, selected) : '')
    if (v.docView === 'edit' || v.docView === 'split' || v.docView === 'preview') view = v.docView
    if (v.docEditor === 'source' || v.docEditor === 'visual') preferredEditor = v.docEditor
    const { reading } = r
    if (reading && v.id) {
      const id = v.id
      void tick().then(() => {
        if (positionRun === run && selectedId === id && ui.section === 'docs')
          stopRestoring = restoreDocumentPosition(id, reading)
      })
    }
  })
  $effect(() => {
    Object.assign(memo, {
      lang: projectState.currentLanguageId,
      selectedId,
      editorMode: preferredEditor,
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
  // 预览、可视化和源码的快捷键共用同一个分派器。项目链接不按名称或网页路径二次猜测。
  function openLink(a: HTMLElement, external = false): boolean {
    if (!selected) return false
    if (a.dataset.kind && a.dataset.id) {
      followReference(a.dataset.kind, a.dataset.id, a.dataset.sub)
      return true
    }
    const href = a.dataset.docLink || a.getAttribute('href')
    if (!href) return false
    const match = documentDestination(project.docs, selected, href)
    if (!match && !a.dataset.docLink && /^https?:\/\//i.test(href)) {
      if (external) void platform.openExternal(href)
      return external
    }
    const target = match?.anchor
      ? linkedAnchor(match.page, match.anchor, a.textContent ?? '')
      : undefined
    if (!match || (match.anchor && !target)) {
      ui.toast(t('docs.navigation.missing'))
      return true
    }
    ui.jump(
      'docs',
      'doc',
      match.page.id,
      match.page.languageId ?? undefined,
      'anchor:' + (target?.key ?? '')
    )
    return true
  }
  function add(): void {
    if (projectState.readOnly) return
    const d = createDoc(langId, t('docs.untitled'))
    if (folderId && validDocFolder(project, folderId)) d.folderId = folderId
    if (ui.prefs.defaultDocFormat === 'html' || ui.prefs.defaultDocFormat === 'latex')
      d.format = ui.prefs.defaultDocFormat
    project.docs.unshift(d)
    selectedId = d.id
    folderView = false
    directoryRoot = false
    view = d.format === 'latex' ? 'split' : 'edit'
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
  async function exportTex(d: DocPage, bundle = false): Promise<void> {
    const data = documentLatex(d, { resolve: resolveLink })
    const name = d.title || 'doc'
    if (bundle || Object.keys(data.images).length) {
      await platform.saveBinaryFile(name + '.zip', latexProjectZip(data))
    } else await platform.saveTextFile(name + '.tex', data.source)
  }
  function changeFormat(d: DocPage, format: string): void {
    if (projectState.readOnly || selected !== d) return
    if (format !== 'latex' && format !== 'html' && format !== 'markdown') return
    if (documentFormat(d) === format) return
    active = []
    inTable = false
    bookmark = null
    scriptPosition = null
    d.format = format
    if (format === 'latex') view = 'split'
    touch(d)
  }
  function addTemplate(): void {
    if (!selected || !field || projectState.readOnly || !latex) return
    const text = field.value,
      source = texPreamble(text, selected.title)
    if (source === text) return
    const open = '\\begin{document}'
    const offset = text.includes(open)
      ? source.length - text.length
      : source.indexOf('\n', source.indexOf(open) + open.length) +
        1 +
        (selected.title ? '\\maketitle\n'.length : 0)
    rememberSelection()
    sourceCommand({
      from: 0,
      to: text.length,
      text: source,
      start: offset + field.selectionStart,
      end: offset + field.selectionEnd
    })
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
        {
          resolve: resolveLink,
          scripts: {
            project,
            languageId: d.languageId ?? langId,
            overrides: ui.prefs.skin?.scriptFonts
          }
        },
        project.settings.readingLineHeight,
        project.settings.documentFonts
      )
    )
  }
  async function exportPdf(d: DocPage): Promise<void> {
    // 链接照样解析：导出的纸面上不该留着 `语素:` 这样的前缀
    const page = documentHtmlPage(
      d,
      {
        resolve: resolveLink,
        scripts: {
          project,
          languageId: d.languageId ?? langId,
          overrides: ui.prefs.skin?.scriptFonts
        }
      },
      project.settings.readingLineHeight,
      project.settings.documentFonts
    )
    await platform.exportPdf(page, `${d.title || 'doc'}.pdf`)
  }
  /** 点链接：跳到对应模块并定位、高亮那一条（各页面自己认 pendingSelect） */
  function onPreviewClick(e: MouseEvent): void {
    if (noteClick(e)) {
      cancelDocumentRestore()
      return
    }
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
    if (openLink(a)) e.preventDefault()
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
  type NoteKind = 'footnote' | 'sidenote'
  let noteDialog = $state.raw<{ page: DocPage; kind: NoteKind; noteId?: string } | null>(null)
  function editNote(kind: NoteKind, noteId?: string): void {
    if (!selected || projectState.readOnly) return
    noteDialog = { page: selected, kind, noteId }
  }
  async function submitNote(value: string | null): Promise<void> {
    const state = noteDialog
    noteDialog = null
    await tick()
    if (!state || state.page !== selected || projectState.readOnly) return
    const { page, kind, noteId } = state
    applyDocumentNote({
      page,
      kind,
      noteId,
      value,
      visual,
      field,
      change: (markdown: string) => {
        if (selected === page && !projectState.readOnly && markdown !== page.markdown) {
          page.markdown = markdown
          touch(page)
        }
      }
    })
    bookmark = null
  }
  let anchorDialog = $state.raw<{ page: DocPage; marker: boolean; initial: string } | null>(null)
  async function applyAnchor(href: string, label: string): Promise<void> {
    const state = anchorDialog
    anchorDialog = null
    // 等模态对话框解除正文的 inert 状态，再把焦点还给原选区。
    await tick()
    if (!state || state.page !== selected) return
    const html = editorMode === 'visual' || documentFormat(state.page) === 'html'
    void command({
      kind: 'insert',
      value: latex
        ? state.marker
          ? '\\hypertarget{' + texText(label) + '}{}'
          : href.startsWith('#')
            ? '\\hyperlink{' +
              texText(decodeURIComponent(href.slice(1))) +
              '}{' +
              texText(label) +
              '}'
            : texHref(href, label)
        : state.marker
          ? formatBookmark(label, html)
          : formatAnchorLink(href, label, html),
      beforeSelection: state.marker
    })
  }
  let wordRequest = $state.raw<DocumentWordRequest | null>(null)
  function requestWord(request: DocumentWordRequest): void {
    if (request.project !== project || request.docId !== selected?.id || projectState.readOnly) {
      request.complete()
      return
    }
    wordRequest = request
  }
  let pickerOpen = $state(false)
  let embedding = $state(false)
  const visualPositions = (memo.visualPositions ??= new Map<Id, VisualPosition>())
  let visualRoot = $state<HTMLElement>()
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
    if (event.defaultPrevented) return
    if (matchesShortcut('docOpenLink', event)) {
      const node = document.getSelection()?.anchorNode
      const a = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(
        '[data-kind][data-id],a[href]'
      )
      if (a && openLink(a, true)) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    if (projectState.readOnly) return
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
    if (field && latex) {
      inTable = !!latexTableAt(field.value, field.selectionStart)
      return
    }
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
  function createAndInsert(add: () => string): void {
    if (
      !selected ||
      !pickerOpen ||
      projectState.readOnly ||
      view === 'preview' ||
      (!visual && !field)
    )
      return
    if (field && bookmark && (selected.id !== bookmark.id || field.value !== bookmark.value)) return
    projectState.transaction(() => {
      const token = add()
      if (token) void command({ kind: 'insert', value: token })
    })
  }
  async function command(item: InsertCommand): Promise<void> {
    const doc = selected,
      mode = editorMode
    if (!doc || projectState.readOnly || view === 'preview') return
    if (item.kind === 'footnote' || item.kind === 'sidenote') {
      editNote(item.kind)
      return
    }
    if (item.kind === 'anchor' || item.kind === 'bookmark') {
      const selection = document.getSelection()
      const initial =
        mode === 'source' && field
          ? field.value.slice(field.selectionStart, field.selectionEnd)
          : selection?.anchorNode &&
              document.querySelector('[data-doc-visual]')?.contains(selection.anchorNode)
            ? selection.toString()
            : ''
      anchorDialog = {
        page: doc,
        marker: item.kind === 'bookmark',
        initial: initial.trim().replace(/\s+/g, ' ').slice(0, 512)
      }
      return
    }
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
      if (latex) {
        let n = 1
        while (doc.latexImages?.[latexImageName(url, n)]) n++
        const name = latexImageName(url, n)
        ;(doc.latexImages ??= {})[name] = url
        item = { kind: 'insert', value: '\\includegraphics[width=\\linewidth]{' + name + '}' }
      } else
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
      (latex || documentFormat(doc) === 'html')
    ) {
      item = { ...item, label: resolveLink(item.value.slice(2, -2)).text }
    }
    if (mode === 'visual') {
      if (visual?.execute(item) === false && item.kind === 'tableEdit')
        ui.toast(t('docs.tools.tableError'))
    } else if (field) {
      if (!latex && (item.kind === 'sup' || item.kind === 'sub')) {
        sourceCommand(null, item.kind)
        return
      }
      const pos = bookmark?.id === doc.id && bookmark.value === field.value ? bookmark : null
      const start = pos?.start ?? field.selectionStart
      const end =
        item.kind === 'insert' && item.beforeSelection ? start : (pos?.end ?? field.selectionEnd)
      const edit = latex
        ? latexEdit(field.value, start, end, item)
        : sourceEdit(field.value, start, end, documentFormat(doc) === 'html', item)
      if (!edit && item.kind === 'tableEdit') ui.toast(t('docs.tools.tableError'))
      sourceCommand(edit)
    }
  }
  function changeMode(next: 'edit' | 'split' | 'preview', mode = editorMode): void {
    const page = selected
    if (!page || (next === view && mode === editorMode)) return
    cancelDocumentRestore()
    reference = null
    const run = positionRun
    const restore = transferReading(page.id, page.markdown, view, editorMode, next, mode)
    view = next
    if (!latex) preferredEditor = mode
    const apply = (): void => {
      if (
        run === positionRun &&
        selected === page &&
        view === next &&
        editorMode === mode &&
        ui.section === 'docs'
      )
        restore()
    }
    void tick().then(() => {
      apply()
      requestAnimationFrame(apply)
    })
  }
  function editMode(mode: 'visual' | 'source'): void {
    if (editorMode !== mode) {
      active = []
      inTable = false
      bookmark = null
    }
    changeMode(view === 'preview' ? 'edit' : view, mode)
  }
  function followSourceLink(start: number, end: number, labelOnly = false): boolean {
    if (!selected) return false
    const hit = sourceLinkAt(selected, start, end, labelOnly)
    if (!hit) return false
    const rendered = renderDocument({ ...selected, markdown: hit }, { resolve: resolveLink })
    const anchor = new DOMParser()
      .parseFromString(rendered, 'text/html')
      .querySelector<HTMLElement>('[data-kind][data-id],a[href]')
    return !!anchor && openLink(anchor, true)
  }
  function onSourceClick(e: MouseEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.detail !== 1 ||
      e.shiftKey ||
      e.altKey ||
      !selected ||
      pickerOpen
    )
      return
    const field = e.currentTarget
    if (field.selectionStart !== field.selectionEnd) return
    const pos = field.selectionStart
    if (documentFormat(selected) === 'markdown') {
      const lineEnd = field.value.indexOf('\n', pos)
      const line = field.value.slice(
        field.value.lastIndexOf('\n', pos - 1) + 1,
        lineEnd < 0 ? undefined : lineEnd
      )
      if (!/\[|<a\b/i.test(line)) return
    }
    const at = sourceCharacterAt(field, e)
    if (at !== undefined && followSourceLink(at, at + 1, true)) e.preventDefault()
  }
  function onSourceKey(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (!selected || event.defaultPrevented || event.isComposing || pickerOpen) return
    const field = event.currentTarget
    if (matchesShortcut('docOpenLink', event)) {
      if (!followSourceLink(field.selectionStart, field.selectionEnd)) return
    } else if (!projectState.readOnly && matchesShortcut('docInsertInternalLink', event)) {
      rememberSelection()
      pickerOpen = true
    } else if (!projectState.readOnly && matchesShortcut('docInsertLink', event)) {
      const label =
        field.value.slice(field.selectionStart, field.selectionEnd) || t('docs.insertLink')
      const html = documentFormat(selected) === 'html'
      const link = latex
        ? texHref('https://', label)
        : html
          ? '<a href="https://">' + escapeDocumentText(label) + '</a>'
          : '[' + label + '](https://)'
      const start = latex ? '\\href{'.length : html ? '<a href="'.length : label.length + 3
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
  <div
    class="page-head row file-toolbar"
    bind:clientWidth={toolbarWidth}
    class:compact={compactTools}
    data-document-toolbar-row
  >
    <h1>{t('docs.title')}</h1>
    <GuideLink section="docs" />
    <span class="grow"></span>
    {#if selected}
      {#if latex}
        <span class="latex-mode badge" data-doc-mode="latex"><CodeXml size={14} />LaTeX</span>
      {:else}
        <div class="seg" data-doc-modes>
          <button
            data-doc-mode="visual"
            aria-label={t('docs.visualEditor')}
            title={iconModes ? t('docs.visualEditor') : undefined}
            class:active={editorMode === 'visual'}
            aria-pressed={editorMode === 'visual'}
            onclick={() => editMode('visual')}
            ><TextCursorInput size={14} />{#if !iconModes}{t('docs.visualEditor')}{/if}</button
          >
          <button
            data-doc-mode="source"
            aria-label={t('docs.sourceEditor')}
            title={iconModes ? t('docs.sourceEditor') : undefined}
            class:active={editorMode === 'source'}
            aria-pressed={editorMode === 'source'}
            onclick={() => editMode('source')}
            ><CodeXml size={14} />{#if !iconModes}{t('docs.sourceEditor')}{/if}</button
          >
        </div>
      {/if}
      <div class="seg" data-tour="docs-views">
        <button
          class:active={view === 'edit'}
          aria-label={t('docs.edit')}
          title={iconModes ? t('docs.edit') : undefined}
          onclick={() => changeMode('edit')}
          ><Pencil size={14} />{#if !iconModes}{t('docs.edit')}{/if}</button
        >
        <button
          class:active={view === 'split'}
          aria-label={t('docs.split')}
          title={iconModes ? t('docs.split') : undefined}
          onclick={() => changeMode('split')}
          ><Columns2 size={14} />{#if !iconModes}{t('docs.split')}{/if}</button
        >
        <button
          class:active={view === 'preview'}
          aria-label={t('docs.preview')}
          title={iconModes ? t('docs.preview') : undefined}
          onclick={() => changeMode('preview')}
          ><Eye size={14} />{#if !iconModes}{t('docs.preview')}{/if}</button
        >
      </div>
    {/if}
    <input
      hidden
      type="file"
      multiple
      accept=".md,.markdown,.htm,.html,.tex,.latex,.css,.png,.jpeg,.jpg,.gif,.webp"
      data-doc-files
      bind:this={fileInput}
      onchange={(e) => void importFiles(e.currentTarget)}
    />
    <div class="row file-actions">
      <button
        class="btn"
        class:icon={compactTools}
        title={compactTools ? t('docs.importPages') : undefined}
        aria-label={t('docs.importPages')}
        data-doc-import
        disabled={projectState.readOnly || reading}
        onclick={() => fileInput.click()}
      >
        <Download size={15} />{#if !compactTools}{t('docs.importPages')}{/if}
      </button>
      <button
        class="btn primary"
        data-tour="docs-add"
        disabled={projectState.readOnly}
        onclick={add}><Plus size={16} />{t('docs.add')}</button
      >
    </div>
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
    text={t(
      latex
        ? 'texDocs.hint'
        : selected && documentFormat(selected) === 'html'
          ? 'docs.htmlSyntax'
          : 'docs.hint'
    )}
  />
  <RecordClipboardTools
    controls={false}
    {project}
    kind="doc"
    ids={selectedId ? [selectedId] : []}
    {folderId}
    enabled={!pickerOpen && !anchorDialog && !noteDialog && !wordRequest}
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
        data-directory-open-target="doc"
        class:split={view === 'split'}
        use:documentScripts={{
          project,
          languageId:
            d.languageId ??
            langId ??
            project.settings.defaultLanguageId ??
            project.languages[0]?.id ??
            null,
          revision: projectState.calculationRevision,
          css: d.css,
          overrides: ui.prefs.skin?.scriptFonts
        }}
        use:documentSelectionLookup={{
          project,
          oncreate: requestWord,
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
                {latex}
                ontemplate={addTemplate}
                hasTemplate={/^[ \t]*\\documentclass\b/m.test(d.markdown)}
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
                  bind:this={visualRoot}
                  contenteditable={!projectState.readOnly}
                  role="textbox"
                  tabindex="0"
                  aria-multiline="true"
                  aria-readonly={projectState.readOnly}
                  aria-label={t('docs.visualEditor')}
                  use:visualInput={{
                    positions: visualPositions,
                    page: d,
                    lexemeCount: project.lexemes.length,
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
                    noteLabels: {
                      footnote: t('docs.tools.footnote'),
                      sidenote: t('docs.tools.sidenote')
                    },
                    noteClick: (e) => noteClick(e, projectState.readOnly ? undefined : editNote),
                    open: (a) => openLink(a, true),
                    key: visualKey
                  }}
                ></div>
              </div>
            {:else}
              <textarea
                id="doc-md"
                data-working-scroll="docs-source"
                data-reader-id={d.id}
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
                onclick={onSourceClick}
                data-document-source={documentFormat(d)}
                placeholder={t(
                  latex
                    ? 'texDocs.placeholder'
                    : documentFormat(d) === 'html'
                      ? 'docs.htmlPlaceholder'
                      : 'docs.placeholder'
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
            onclick={onPreviewClick}
            onkeydown={onPreviewKey}
          >
            {#if showDocumentTitle(d)}<h1>{d.title}</h1>{/if}
            <div
              class="preview-body"
              data-doc-content
              class:styled={latex || !!customStyle.css}
              class:tex-preview={latex}
              use:previewBody={{ id: d.id, html }}
            ></div>
          </div>
        {/if}
      </div>
    {:else}
      <div class="grow center muted" data-directory-open-target="doc">{t('docs.select')}</div>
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

{#if visualRoot && !noteDialog && selected}
  {#key selected.id}<DocumentNotePreview root={visualRoot} />{/key}
{/if}

{#if noteDialog && selected === noteDialog.page}
  <DocumentNoteDialog
    page={noteDialog.page}
    kind={noteDialog.kind}
    noteId={noteDialog.noteId}
    onapply={submitNote}
    onclose={() => (noteDialog = null)}
  />
{/if}
{#if anchorDialog && selected === anchorDialog.page}
  <DocumentAnchorDialog
    {project}
    page={anchorDialog.page}
    marker={anchorDialog.marker}
    initial={anchorDialog.initial}
    onapply={applyAnchor}
    oncancel={() => (anchorDialog = null)}
  />
{/if}

{#if wordRequest && wordRequest.project === project && wordRequest.docId === selected?.id}
  <DocWordDialog request={wordRequest} onclose={() => (wordRequest = null)} />
{/if}
{#if pickerOpen && selected}
  <DocLinkPicker
    folderId={selected.folderId}
    embed={embedding}
    languageId={selected.languageId ?? langId}
    onpick={(text) => void command({ kind: 'insert', value: text })}
    oncreate={createAndInsert}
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
      <label for="doc-format">{t('docs.format')}<HelpDot tip={t('texDocs.formatHint')} /></label>
      <select
        id="doc-format"
        class="select"
        data-document-format
        value={documentFormat(d)}
        disabled={projectState.readOnly}
        onchange={(e) => changeFormat(d, e.currentTarget.value)}
      >
        <option value="markdown">Markdown</option><option value="html">HTML</option><option
          value="latex">LaTeX</option
        >
      </select>
    </div>
    {#key d.id}
      <DocumentCssField
        css={d.css}
        invalid={customStyle.invalid}
        readOnly={projectState.readOnly}
        title={showDocumentTitle(d) ? d.title : ''}
        body={() => html}
        onchange={(value) => {
          if (projectState.readOnly || selected !== d || (d.css ?? '') === value) return
          d.css = value
          touch(d)
        }}
      />
    {/key}
    <div class="row wrap doc-exports">
      <button class="btn sm" onclick={() => exportMd(d)}><Upload size={14} />Markdown</button>
      <button class="btn sm" data-document-export-html onclick={() => exportHtml(d)}
        ><Upload size={14} />HTML</button
      >
      <button class="btn sm" data-document-export-latex onclick={() => exportTex(d)}
        ><Upload size={14} />LaTeX</button
      >
      <button class="btn sm" onclick={() => exportPdf(d)}><Upload size={14} />PDF</button>
    </div>
    {#if latex}<button class="btn sm" data-document-tex-project onclick={() => exportTex(d, true)}
        ><Upload size={14} />{t('texDocs.project')}</button
      >{/if}
    <p class="small muted">
      {t(
        latex ? 'texDocs.syntax' : documentFormat(d) === 'html' ? 'docs.htmlSyntax' : 'docs.syntax'
      )}
    </p>
    <button class="btn sm danger" disabled={projectState.readOnly} onclick={() => remove(d)}
      ><Trash2 size={14} />{t('common.delete')}</button
    >
  </Portal>
{/if}

<style>
  .tex-preview {
    display: block;
    overflow-x: auto;
    line-height: 1.68;
  }
  .tex-preview :global(h1),
  .tex-preview :global(h2),
  .tex-preview :global(h3) {
    margin-block: 1em 0.45em;
  }
  .tex-preview :global(h1:first-child) {
    margin-block-start: 0;
  }
  .tex-preview :global(h1) {
    font-size: 1.4em;
  }
  .tex-preview :global(h2) {
    font-size: 1.22em;
  }
  .tex-preview :global(ul),
  .tex-preview :global(ol),
  .tex-preview :global(table),
  .tex-preview :global(pre) {
    margin-block: 0.7em;
  }
  .tex-preview :global([data-qon-formula]) {
    overflow-wrap: anywhere;
  }
  .latex-mode {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--accent-text);
    background: var(--accent-soft);
    padding: 4px 9px;
  }
  .doc-exports {
    flex-wrap: wrap;
    gap: 6px;
  }
  .md[data-document-source='latex'] {
    font-family: var(--font-mono);
    line-height: 1.6;
    tab-size: 2;
    white-space: pre-wrap;
  }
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
  [data-doc-content] :global(.qon-note-ref) {
    color: var(--accent-text);
    display: inline;
    cursor: pointer;
    vertical-align: super;
    font-size: 0.78em;
    line-height: 1;
    white-space: nowrap;
  }
  [data-doc-content] :global(.qon-sidenote) {
    display: inline-block;
    background: var(--accent-soft);
    border-inline-start: 2px solid var(--accent);
    font-size: 0.88em;
    line-height: 1.5;
    overflow-wrap: anywhere;
    margin-inline: 0.45em;
    padding: 0.3em 0.65em;
    border-radius: var(--radius-sm);
  }
  @container doc-editor (width > 530px) {
    .editor:not(.split) .preview-body :global(.qon-sidenote) {
      float: inline-end;
      clear: inline-end;
      inline-size: 26%;
      margin-block-end: 0.5em;
    }
  }
  [data-doc-content] :global(.qon-footnotes) {
    border-block-start: 1px solid var(--border-strong);
    clear: both;
    font-size: 0.9em;
    margin-block-start: 1.8em;
    padding-block-start: 0.7em;
    overflow-wrap: anywhere;
  }
  [data-doc-content] :global(.qon-footnotes > div) {
    padding-block: 0.35em;
  }
  [data-doc-content] :global(.qon-footnotes a) {
    margin-inline-start: 0.45em;
  }
  [data-doc-content] :global([data-note-definition]) {
    display: none !important;
  }
  [data-doc-content] :global([data-qon-bookmark]) {
    display: inline-block;
    inline-size: 0.65em;
    block-size: 1em;
    margin-inline: 0.1em;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
    vertical-align: -0.08em;
  }
  .visual-editor :global([data-doc-token]),
  .visual-editor :global([data-qon-formula]) {
    white-space: normal;
    user-select: all;
  }
  .visual-editor :global([data-kind][data-id]),
  .visual-editor :global(a[href]) {
    cursor: pointer;
  }
  .visual-editor :global(a[href]:hover),
  .visual-editor :global([data-kind][data-id]:hover) {
    text-decoration: underline;
    text-underline-offset: 0.16em;
  }
  .visual-editor :global(.qon-note-ref[data-note-kind]) {
    display: inline-flex;
    align-items: center;
    gap: 0.25em;
    font: 600 0.77em/1.45 var(--font-ui);
    padding-inline: 0.4em;
    margin-inline: 0.14em;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--accent-text);
    background: var(--bg-elev);
    font-variant-numeric: tabular-nums;
    vertical-align: super;
    user-select: none;
  }
  .visual-editor :global(.qon-note-ref[data-note-kind='sidenote']) {
    vertical-align: baseline;
    border-color: transparent;
    border-inline-start: 2px solid var(--accent);
    background: var(--accent-soft);
    border-start-start-radius: 0;
    border-end-start-radius: 0;
  }
  .visual-editor :global(.qon-note-ref[data-note-kind]:is(:hover, :focus-visible)) {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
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
