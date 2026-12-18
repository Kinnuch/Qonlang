import { texCommands, untexText, texText } from '$lib/core/latexSyntax'
/** 共享目录只操作打开的工程。使用独立草稿签发剪贴板，不能挤掉用户刚复制的内容。 */
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import type { DocPage, Project } from '$lib/core/model'
import { newId } from '$lib/core/factory'
import { createFolderIndex } from '$lib/core/folderTree'
import {
  createProjectClipboard,
  ensureProjectFolders,
  pasteProjectClipboard,
  type ProjectClipboardRef
} from '$lib/core/projectFolders'
import { parseDocEmbed, formatDocEmbed } from '$lib/core/docEmbeds'
import { docLink } from '$lib/core/docLinks'
import { documentDestination } from '$lib/core/documentImport'
import { closesMarkdownFence, markdownFence } from '$lib/core/markdownTable'
import { checkVersion, syncDraft } from './recordChanges'
import {
  integer,
  object,
  safeInput,
  schema,
  strictKeys,
  stringField as str,
  text,
  type Obj
} from './recordSchema'
import type { McpContext, McpToolDef } from './tools'

const kinds = ['folder', 'sentence', 'phrase', 'doc'] as const
const action = {
  type: 'string',
  enum: ['copy', 'move'],
  description: '复制或移动。目录会带上所有子目录、例句、短语和文档。'
}
const selection = {
  items: {
    type: 'array',
    minItems: 1,
    maxItems: 100,
    description: '按稳定 ID 选择 1 到 100 项，父子重叠时只处理一次。',
    items: schema(
      {
        kind: { type: 'string', enum: kinds, description: '目录、例句、短语或文档。' },
        id: str('该项的稳定 ID。')
      },
      ['kind', 'id']
    )
  },
  targetFolderId: str('目标目录 ID。空字符串表示目录移到根层，单条记录移到 Default。')
}
const filters = {
  folderId: str('要浏览的目录 ID，默认空字符串，列出根层子目录和 Default 中的记录。'),
  recursive: { type: 'boolean', description: '是否同时列出各级子目录中的内容，默认否。' },
  kind: { type: 'string', enum: kinds, description: '只列出这一类，省略时显示全部。' },
  languageId: str('按语言 ID 筛选记录，保留共享目录。'),
  query: str('在目录名、标签、文档标题、原文和译文中查找，不区分大小写。'),
  offset: { type: 'integer', minimum: 0, description: '跳过的条数，默认 0。' },
  limit: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数，默认 30，最多 100。' }
}

type Kind = ProjectClipboardRef['kind']
function kindOf(value: unknown): Kind {
  const kind = kinds.find((k) => k === value)
  if (!kind) throw Error('kind 应为 folder、sentence、phrase 或 doc。')
  return kind
}
function folderId(value: unknown): string {
  return value === '' ? '' : text(value, 'folderId')
}
function version(p: Project, ctx: McpContext): Obj {
  return { projectId: p.meta.id, revision: ctx.revision?.() ?? p.meta.updatedAt }
}
function draftOf(p: Project): Project {
  // 旧工程的目录投影会改 folderId。目录事务只改这些记录的顶层字段，深层数据只读。
  const draft = {
    ...p,
    folders: p.folders?.map((x) => ({ ...x })),
    sentences: p.sentences.map((x) => ({ ...x })),
    phrasebook: p.phrasebook.map((x) => ({ ...x })),
    docs: p.docs.map((x) => ({ ...x }))
  }
  ensureProjectFolders(draft)
  return draft
}

function browse(p: Project, ctx: McpContext, args: Obj): Obj {
  strictKeys(args, ['action', ...Object.keys(filters)])
  const id = folderId(args.folderId === undefined ? '' : args.folderId)
  const kind = args.kind === undefined ? undefined : kindOf(args.kind)
  const language = args.languageId === undefined ? undefined : text(args.languageId, 'languageId')
  if (language && !p.languages.some((x) => x.id === language)) throw Error('找不到指定语言。')
  if (args.recursive !== undefined && typeof args.recursive !== 'boolean')
    throw Error('recursive 应为布尔值。')
  const offset = integer(args.offset, 0, Number.MAX_SAFE_INTEGER)
  const limit = integer(args.limit, 30, 100, 1)
  const query = args.query === undefined ? '' : text(args.query, 'query').toLowerCase()
  const source = p.folders === undefined ? draftOf(p) : p
  const index = createFolderIndex(source.folders!)
  if (!index.has(id)) throw Error('没有这个目录。')
  const allowed = args.recursive ? index.normalizedDescendants(id) : new Set([id])
  const results: Obj[] = []
  let total = 0
  const add = (
    type: Kind,
    key: string,
    folder: string,
    name: string,
    tags: string[] = [],
    languageId?: string | null,
    translation?: Record<string, string>
  ): void => {
    if (
      !allowed.has(folder) ||
      (kind && type !== kind) ||
      (language && type !== 'folder' && languageId !== language)
    )
      return
    if (
      query &&
      ![name, ...tags, ...Object.values(translation ?? {})].some((x) =>
        x.toLowerCase().includes(query)
      )
    )
      return
    if (total++ < offset || results.length >= limit) return
    results.push({
      kind: type,
      id: key,
      folderId: folder,
      name: name.slice(0, 240),
      tags: tags.slice(0, 12).map((t) => t.slice(0, 80)),
      ...(type === 'folder' ? {} : { languageId })
    })
  }
  for (const f of index.nodes.values()) add('folder', f.id, index.parent(f.id), f.name, f.tags)
  for (const [type, rows] of [
    ['sentence', source.sentences],
    ['phrase', source.phrasebook],
    ['doc', source.docs]
  ] as const) {
    if (kind && type !== kind) continue
    for (const r of rows)
      add(
        type,
        r.id,
        r.folderId && index.has(r.folderId) ? r.folderId : '',
        'title' in r ? r.title : r.text,
        r.tags,
        r.languageId,
        'translation' in r ? r.translation : undefined
      )
  }
  const path = index.path(id)
  return {
    ...version(p, ctx),
    folderId: id,
    parentId: index.parent(id),
    depth: path.length,
    path: path.slice(-100).map((f) => ({ id: f.id, name: f.name.slice(0, 240) })),
    total,
    offset,
    nextOffset: offset + results.length < total ? offset + results.length : null,
    results
  }
}

// 只改副本中指向本批对象的链接。按原始位置替换，保留标签、选项、片段、代码示例和未选中的目标。
function relink(doc: DocPage, source: DocPage, p: Project, ids: Map<string, string>): number {
  let changed = 0
  function href(raw: string): string {
    const direct = /^qon-doc:([^#\s/?]+)(#.*)?$/i.exec(raw)
    if (direct) {
      try {
        const id = ids.get('doc\0' + decodeURIComponent(direct[1]))
        if (id) {
          changed++
          return 'qon-doc:' + encodeURIComponent(id) + (direct[2] ?? '')
        }
      } catch {
        /* 损坏的旧链接保持原文。 */
      }
    } else if (source.sourcePath && !/^(?:#|[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) {
      const hit = documentDestination(p.docs, source, raw)
      const id = hit && ids.get('doc\0' + hit.page.id)
      if (id) {
        changed++
        return (
          'qon-doc:' +
          encodeURIComponent(id) +
          (hit.anchor ? '#' + encodeURIComponent(hit.anchor) : '')
        )
      }
    }
    return raw
  }
  function token(inner: string): string {
    const target = parseDocEmbed(inner)
    if (target) {
      const id = ids.get(target.kind + '\0' + target.id)
      if (!id) return inner
      changed++
      return inner.replace(
        /^(qon:[^:]+:)[^:|]+/,
        (_, prefix: string) => prefix + encodeURIComponent(id)
      )
    }
    if (inner.startsWith('qon:')) return inner
    const { hit, ref } = docLink(p, inner, source.languageId)
    const id = hit && ids.get(hit.kind + '\0' + hit.id)
    if (!hit || !id) return inner
    changed++
    return (
      formatDocEmbed(hit.kind, id, { linkOnly: true }).slice(2, -2) + '|' + (ref.label || ref.name)
    )
  }
  function html(input: string): string {
    const root = parseFragment(input, { sourceCodeLocationInfo: true })
    const changes: { start: number; end: number; replacement: string }[] = []
    function walk(node: Tree.ChildNode, depth: number): void {
      const loc = node.sourceCodeLocation
      if (depth > 128 || !loc) return
      if ('tagName' in node) {
        if (
          ['code', 'pre', 'script', 'style', 'template', 'textarea', 'noscript'].includes(
            node.tagName
          )
        )
          return
        for (const attr of node.attrs) {
          const pos = node.sourceCodeLocation?.attrs?.[attr.name]
          if (!pos) continue
          const before = attr.value
          const after =
            attr.name === 'href' && node.tagName === 'a'
              ? href(before)
              : attr.name === 'data-qon-inline' || attr.name === 'data-qon-ref'
                ? token(before)
                : before
          if (after !== before)
            changes.push({
              start: pos.startOffset,
              end: pos.endOffset,
              replacement:
                attr.name +
                '="' +
                after.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') +
                '"'
            })
        }
        for (const child of node.childNodes) walk(child, depth + 1)
      } else if (node.nodeName === '#text') {
        const before = input.slice(loc.startOffset, loc.endOffset)
        const after = before.replace(
          /\[\[([^\]\n]+)\]\]/g,
          (_, inner: string) => '[[' + token(inner) + ']]'
        )
        if (after !== before)
          changes.push({ start: loc.startOffset, end: loc.endOffset, replacement: after })
      }
    }
    for (const child of root.childNodes) walk(child, 0)
    let at = 0,
      out = ''
    for (const edit of changes.sort((a, b) => a.start - b.start)) {
      out += input.slice(at, edit.start) + edit.replacement
      at = edit.end
    }
    return out + input.slice(at)
  }
  if (doc.format === 'latex') {
    for (const item of texCommands(doc.markdown, /^href$/).reverse()) {
      const arg = item.args[0],
        raw = untexText(arg.text)
      const replaced = raw.startsWith('qon:') ? token(raw) : href(raw)
      if (replaced !== raw)
        doc.markdown =
          doc.markdown.slice(0, arg.start + 1) + texText(replaced) + doc.markdown.slice(arg.end - 1)
    }
  } else if (doc.format === 'html') doc.markdown = html(doc.markdown)
  else {
    let fence: string | null = null
    doc.markdown = doc.markdown
      .split('\n')
      .map((line) => {
        if (fence) {
          if (closesMarkdownFence(line, fence)) fence = null
          return line
        }
        fence = markdownFence(line)
        if (fence) return line
        return line.replace(
          /\x60[^\x60]*\x60|\\.|\[\[([^\]\n]+)\]\]|!?\[(?:\\.|[^\]\\\n])+\]\(([^)\s]+)\)|<a\b[^>]*>.*?<\/a>/gi,
          (raw, inner: string | undefined, url: string | undefined) => {
            if (inner !== undefined) return '[[' + token(inner) + ']]'
            if (url !== undefined && !raw.startsWith('!'))
              return raw.slice(0, -url.length - 1) + href(url) + ')'
            return raw.startsWith('<') ? html(raw) : raw
          }
        )
      })
      .join('\n')
  }
  return changed
}

function transfer(p: Project, ctx: McpContext, args: Obj, commit: boolean): Obj {
  strictKeys(args, [
    'action',
    'items',
    'targetFolderId',
    ...(commit ? ['projectId', 'revision'] : [])
  ])
  if (args.action !== 'copy' && args.action !== 'move') throw Error('action 应为 copy 或 move。')
  if (commit) {
    if (typeof args.projectId !== 'string' || typeof args.revision !== 'string')
      throw Error('请先用 browse_directory 查看工程 ID 和版本。')
    checkVersion(args, p, ctx)
    if (p.meta.readOnly) throw Error('只读工程不能修改。')
  }
  const target = folderId(args.targetFolderId)
  if (!Array.isArray(args.items) || !args.items.length || args.items.length > 100)
    throw Error('请选择 1 到 100 项。')
  const items: ProjectClipboardRef[] = args.items.map((x) => {
    const row = object(x, 'items')
    strictKeys(row, ['kind', 'id'])
    return { kind: kindOf(row.kind), id: text(row.id, 'id') }
  })
  const draft = draftOf(p)
  const folders = draft.folders!
  if (target && !folders.some((x) => x.id === target)) throw Error('找不到目标目录。')
  // 旧工程若存在同类重复 ID，拒绝凭顺序猜测，以免复制或移动错误的记录。
  const sources = {
    folder: p.folders ?? folders,
    sentence: p.sentences,
    phrase: p.phrasebook,
    doc: p.docs
  }
  for (const kind of kinds) {
    const seen = new Set<string>()
    for (const x of sources[kind]) {
      if (seen.has(x.id)) throw Error('检测到重复 ID，请先整理该集合。')
      seen.add(x.id)
    }
  }
  // 预演在隔离的可写副本上做，允许只读工程查看预期结果。
  if (!commit) draft.meta = { ...p.meta, readOnly: false }
  const clip = createProjectClipboard(draft, items, args.action === 'copy' ? 'copy' : 'cut')
  if (!clip) throw Error('选择中有不存在的项目，请核对类型和 ID。')
  const pasted = pasteProjectClipboard(draft, clip, target)
  if (!pasted.ok)
    throw Error(
      pasted.reason === 'cycle'
        ? '目录不能放入自身或下级目录。'
        : '无法完成目录操作，请检查目标、权限和所选记录。'
    )
  const copying = args.action === 'copy'
  const byKind: Record<Kind, number> = {
    folder: clip.folders.length,
    sentence: 0,
    phrase: 0,
    doc: 0
  }
  const ids = new Map<string, string>()
  const folderMap = new Map<string, string>()
  const targetRows = new Map(draft.folders!.map((x) => [x.id, x]))
  const renamed: { id: string; name: string }[] = []
  for (const [i, f] of clip.folders.entries()) {
    const next = copying ? draft.folders![folders.length + i] : targetRows.get(f.id)!
    folderMap.set(f.id, next.id)
    if (next.name !== f.name) renamed.push({ id: f.id, name: next.name.slice(0, 240) })
  }
  for (const [i, ref] of clip.refs.entries()) {
    byKind[ref.kind]++
    ids.set(ref.kind + '\0' + ref.id, pasted.refs[i].id)
  }
  let linksUpdated = 0
  if (copying) {
    const groups = new Map<string, string>()
    const sourceDocs = new Map(p.docs.map((d) => [d.id, d]))
    const copiedDocs = new Map(draft.docs.slice(p.docs.length).map((d) => [d.id, d]))
    for (const ref of clip.refs) {
      if (ref.kind !== 'doc') continue
      const src = sourceDocs.get(ref.id)!
      const doc = copiedDocs.get(ids.get('doc\0' + ref.id)!)!
      if (src.importGroup || src.sourcePath) {
        const key = src.importGroup ?? ''
        if (!groups.has(key)) groups.set(key, newId())
        doc.importGroup = groups.get(key)
      }
      linksUpdated += relink(doc, src, p, ids)
    }
  }
  const moved =
    copying ||
    renamed.length > 0 ||
    clip.folders.some((f) => clip.folderIds.includes(f.id) && (f.parentId ?? '') !== target) ||
    clip.records.some(
      (r) => !folderMap.has(r.record.folderId ?? '') && (r.record.folderId ?? '') !== target
    )
  const applied = commit && moved
  if (applied)
    ctx.edit((live) => {
      if (live !== p) throw Error('工程已切换。')
      checkVersion(args, live, ctx)
      if (live.folders) syncDraft(live.folders, draft.folders)
      else live.folders = draft.folders
      syncDraft(live.sentences, draft.sentences)
      syncDraft(live.phrasebook, draft.phrasebook)
      syncDraft(live.docs, draft.docs)
    })
  return {
    ...version(p, ctx),
    action: args.action,
    targetFolderId: target,
    applied,
    changed: moved,
    count: pasted.count,
    byKind,
    renamed,
    linksUpdated,
    ...(applied
      ? {
          items: items.map((ref) => ({
            ...ref,
            resultId:
              ref.kind === 'folder' ? folderMap.get(ref.id) : ids.get(ref.kind + '\0' + ref.id)
          }))
        }
      : {})
  }
}

export function directoryTools(): McpToolDef[] {
  return [
    {
      name: 'browse_directory',
      description:
        '浏览共享目录或只读预览复制、移动。预览请提供 action、items、targetFolderId，返回整棵子树的数量、自动改名和项目版本。预览不会占用系统或工程剪贴板。',
      inputSchema: schema({
        ...filters,
        action: {
          ...action,
          enum: ['list', 'copy', 'move'],
          description: '默认 list 浏览。copy 或 move 在副本上预演相应操作。'
        },
        ...selection
      }),
      run: (args, ctx) => {
        const p = ctx.project()
        safeInput(args)
        return args.action === undefined || args.action === 'list'
          ? browse(p, ctx, args)
          : transfer(p, ctx, args, false)
      }
    },
    {
      name: 'manage_directory',
      write: true,
      description:
        '原子地复制或移动共享目录和记录。同名目录按界面规则加序号，不覆盖。同批副本中的文档链接随目标更新。传入与 browse_directory 预览相同的操作及其返回的 projectId、revision。',
      inputSchema: schema(
        {
          action,
          ...selection,
          projectId: str('上次浏览或预览返回的工程 ID。'),
          revision: str('上次浏览或预览返回的工程版本。')
        },
        ['action', 'items', 'targetFolderId', 'projectId', 'revision']
      ),
      run: (args, ctx) => {
        const p = ctx.project()
        safeInput(args)
        return transfer(p, ctx, args, true)
      }
    }
  ]
}
