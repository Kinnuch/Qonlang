import { texHref, texText, texNote, texNotes } from '$lib/core/latexSyntax'
import type { DocPage, Project } from '$lib/core/model'
import type { MdLink } from '$lib/core/markdown'
import {
  type DocumentAnchor,
  anchorHref,
  documentAnchors,
  findDocumentAnchor,
  formatAnchorLink,
  formatBookmark
} from '$lib/core/documentAnchors'
import { docLink, parseDocLink } from '$lib/core/docLinks'
import {
  createDocEmbedResolver,
  EMBED_KINDS,
  embedCandidates,
  formatDocEmbed,
  parseDocEmbed
} from '$lib/core/docEmbeds'
import { documentExcerpts } from '$lib/core/documentExcerpts'
import { documentFormat, renderDocument } from '$lib/core/documentFormat'
import { htmlProjectLink } from '$lib/core/documentMarkdownSyntax'
import { appendDefinition, changeNote, htmlNote, newNote, notesIn } from '$lib/core/documentNotes'
import { sourceLinkAt } from '$lib/core/documentSourceLink'
import type { McpContext, McpToolDef } from './tools'
import { checkAnalysisBudget } from './recordChecks'
import {
  type Page,
  byId,
  choice,
  clip,
  fail,
  flag,
  integer,
  page,
  paging,
  str,
  tool
} from './workflowFields'

const docId = str('文档 ID。')
const revisionField = str('上一次 inspect_document 或编辑结果返回的 revision，用于防止错位修改。')
const position = integer('从 0 起算的源码 UTF-16 偏移，正文末尾可用 sourceLength。')
const edit = { docId, revision: revisionField }
const insert = { ...edit, position }
const chunkFields = {
  start: integer('起始 UTF-16 偏移，默认 0。'),
  maxChars: integer('每页字符数，默认 8000。', 1, 32000)
}
const targetKind = choice('项目引用的目标类型。', EMBED_KINDS)

function doc(p: Project, id: string): DocPage {
  return byId(p.docs, id, '文档')
}

// updatedAt 在连续编辑时可能相同。增补源码校验值，使旧位置在正文改变后立即失效。
function revision(d: DocPage): string {
  let hash = 2166136261
  for (let i = 0; i < d.markdown.length; i++)
    hash = Math.imul(hash ^ d.markdown.charCodeAt(i), 16777619)
  return [documentFormat(d), d.markdown.length, hash >>> 0].join('-')
}

interface DocInfo {
  docId: string
  format: 'html' | 'markdown' | 'latex'
  sourceLength: number
  revision: string
}

function info(d: DocPage): DocInfo {
  return {
    docId: d.id,
    format: documentFormat(d),
    sourceLength: d.markdown.length,
    revision: revision(d)
  }
}

function checkDoc(p: Project, a: { docId: string; revision: string }): DocPage {
  const d = doc(p, a.docId)
  if (revision(d) !== a.revision) fail('文档内容已改变，请重新调用 inspect_document 核对位置。')
  return d
}

function boundary(source: string, at: number): boolean {
  return !(
    at > 0 &&
    at < source.length &&
    /[\uD800-\uDBFF]/.test(source[at - 1]) &&
    /[\uDC00-\uDFFF]/.test(source[at])
  )
}

function range(source: string, start: number, end = start): void {
  if (start > end || end > source.length || !boundary(source, start) || !boundary(source, end))
    fail('源码范围无效，请检查偏移并确保没有拆开字符。')
}

function chunk(
  source: string,
  { start = 0, maxChars = 8000 }: { start?: number; maxChars?: number }
): { start: number; end: number; totalLength: number; nextStart: number | null; text: string } {
  range(source, start)
  let end = Math.min(source.length, start + maxChars)
  if (!boundary(source, end)) end += end - start === 1 ? 1 : -1
  return {
    start,
    end,
    totalLength: source.length,
    nextStart: end < source.length ? end : null,
    text: source.slice(start, end)
  }
}

function splice(d: DocPage, position: number, fragment: string, end = position): string {
  range(d.markdown, position, end)
  return d.markdown.slice(0, position) + fragment + d.markdown.slice(end)
}

// 注释编辑器按 LF 识别定义。临时统一换行后再逐行恢复，避免在 CRLF 文档中只删掉引用符号。
function editNoteLines(source: string, edit: (body: string) => string): string {
  if (!source.includes('\r\n')) return edit(source)
  const endings = source.match(/\r?\n/g) ?? []
  let index = 0
  return edit(source.replaceAll('\r\n', '\n')).replaceAll(
    '\n',
    () => endings[index++] ?? endings[0] ?? '\n'
  )
}

function save(ctx: McpContext, d: DocPage, markdown: string): DocInfo & { changed: boolean } {
  const before = info(d)
  if (markdown === d.markdown) return { ...before, changed: false }
  ctx.edit((owner) => {
    const target = checkDoc(owner, before)
    target.markdown = markdown
    target.updatedAt = new Date().toISOString()
  })
  return { ...info({ ...d, markdown }), changed: true }
}

interface Reference {
  raw: string
  target?: MdLink['target']
  text: string
  missing: boolean
  ambiguous: boolean
}
function render(p: Project, d: DocPage, collect?: (r: Reference) => void): string {
  const resolve = createDocEmbedResolver(p, d.languageId)
  let checked = false
  return renderDocument(d, {
    addressable: true,
    resolve: (inner, existingBody) => {
      const ref = parseDocEmbed(inner)
      if (!checked) {
        const target = ref ?? parseDocLink(inner)
        if (target.kind === 'paradigm' && target.sub) {
          checkAnalysisBudget(p)
          checked = true
        }
      }
      if (ref) {
        const hit = resolve(ref, existingBody)
        collect?.({
          raw: inner,
          target: hit?.target,
          text: hit?.text ?? '',
          missing: !hit,
          ambiguous: false
        })
        return hit ?? { text: '找不到引用目标' }
      }
      const { ref: legacy, hit, ambiguous } = docLink(p, inner, d.languageId)
      const text = legacy.name + (legacy.sub ? ' › ' + legacy.sub : '')
      const target = hit ? { kind: hit.kind, id: hit.id, sub: hit.sub } : undefined
      collect?.({ raw: inner, target, text, missing: !hit || hit.subMissing, ambiguous })
      return { text, target, title: hit?.name }
    }
  })
}

function matches(
  source: string,
  needle: string,
  offset = 0,
  limit = 20
): Page<{ start: number; end: number }> {
  let at = 0,
    total = 0
  const items: { start: number; end: number }[] = []
  while ((at = source.indexOf(needle, at)) !== -1) {
    if (total >= offset && items.length < limit) items.push({ start: at, end: at + needle.length })
    total++
    at += needle.length
  }
  return { items, total, offset, nextOffset: offset + limit < total ? offset + limit : null }
}

export function documentWorkflowTools(): McpToolDef[] {
  return [
    tool(
      'inspect_document',
      '分段查看文档源码、可见段落、标题锚点、脚注旁注及项目引用，或按原文定位编辑范围。所有源码偏移从 0 起，按 UTF-16 计算。',
      {
        docId,
        section: choice('默认 source。matches 查询源码的精确位置，其余列表使用 offset 和 limit。', [
          'source',
          'matches',
          'paragraphs',
          'anchors',
          'notes',
          'references'
        ]),
        query: str('matches 必填。按原样在源码中查找，不把内容当作正则表达式。', 32000, true),
        ...chunkFields,
        ...paging
      },
      ['docId'],
      (a, p) => {
        const d = doc(p, a.docId)
        const base = {
          ...info(d),
          title: clip(d.title),
          languageId: d.languageId,
          section: a.section ?? 'source'
        }
        switch (a.section) {
          case 'matches': {
            if (!a.query) fail('请提供非空的 query。')
            return { ...base, ...matches(d.markdown, a.query, a.offset, a.limit) }
          }
          case 'anchors':
            return { ...base, ...page(documentAnchors(d), a) }
          case 'notes':
            return { ...base, ...page([...notesIn(d).values()], a) }
          case 'paragraphs': {
            const resolve = createDocEmbedResolver(p, d.languageId)
            const blocks = documentExcerpts(d, (inner) => {
              const ref = parseDocEmbed(inner)
              if (ref?.kind === 'paradigm' && ref.sub) checkAnalysisBudget(p)
              return ref ? (resolve(ref, true)?.text ?? '') : ''
            })
            const result = page(blocks, a)
            return {
              ...base,
              ...result,
              items: result.items.map((b, i) => ({
                index: result.offset + i,
                text: clip(b.text, 3000),
                truncated: b.text.length > 3000,
                location: b.location,
                table: b.table
              }))
            }
          }
          case 'references': {
            const refs: Reference[] = []
            render(p, d, (r) => refs.push(r))
            return { ...base, ...page(refs, a) }
          }
          default:
            return { ...base, ...chunk(d.markdown, a) }
        }
      }
    ),
    tool(
      'preview_document',
      '在文档所属语言中解析项目引用、锚点和注释，分段返回经应用净化的 HTML。可传临时源码预览，不会修改文档。',
      {
        docId,
        source: str('可选的临时正文，省略时预览当前文档。', 100000, true),
        format: choice('临时源码格式，默认沿用文档格式。', ['markdown', 'html', 'latex']),
        ...chunkFields
      },
      ['docId'],
      (a, p) => {
        const d = doc(p, a.docId)
        const preview = { ...d, format: a.format ?? d.format, markdown: a.source ?? d.markdown }
        let missing = 0,
          references = 0
        const html = render(p, preview, (r) => {
          references++
          if (r.missing) missing++
        })
        return {
          ...info(d),
          previewFormat: documentFormat(preview),
          references,
          missing,
          html: chunk(html, a)
        }
      }
    ),
    tool(
      'list_document_targets',
      '查找文档可链接或嵌入的项目对象，返回稳定 ID、构形槽位、音变阶段或单条规则的定位参数。',
      {
        docId,
        kind: targetKind,
        query: str('按名称、子项或说明筛选。', 512),
        ...paging
      },
      ['docId', 'kind'],
      (a, p) => {
        const d = doc(p, a.docId)
        const q = a.query?.toLowerCase()
        if (a.kind === 'paradigm') checkAnalysisBudget(p)
        const rows = embedCandidates(p, a.kind, d.languageId).filter(
          (r) => !q || [r.name, r.sub, r.detail].some((v) => v.toLowerCase().includes(q))
        )
        const result = page(rows, a)
        return {
          ...result,
          items: result.items.map((r) => ({ ...r, name: clip(r.name), detail: clip(r.detail) }))
        }
      }
    ),
    tool(
      'edit_document_range',
      '按源码范围替换段落或任意片段。范围为 [start,end)，插入时 start 与 end 相同，删除时 replacement 为空。',
      {
        ...edit,
        start: position,
        end: integer('不包含此位置，按 UTF-16 源码偏移计算。'),
        expectedText: str('可再核对被替换的完整源码。', 100000, true),
        replacement: str('写入的原格式源码，HTML 和 Markdown 均须按各自格式填写。', 100000, true)
      },
      ['docId', 'revision', 'start', 'end', 'replacement'],
      (a, p, ctx) => {
        const d = checkDoc(p, a)
        const next = splice(d, a.start, a.replacement, a.end)
        if (a.expectedText !== undefined && d.markdown.slice(a.start, a.end) !== a.expectedText)
          fail('所选内容与 expectedText 不一致。')
        return { ...save(ctx, d, next), start: a.start, end: a.start + a.replacement.length }
      },
      true
    ),
    tool(
      'insert_document_reference',
      '用稳定 ID 插入项目引用。支持构形槽位、音变阶段、单条规则和可供试算的输入词。先用 list_document_targets 取目标及定位参数。',
      {
        ...insert,
        kind: targetKind,
        targetId: str('目标对象 ID。'),
        linkOnly: flag('只插入可点击文字，不展开语料或短语，默认 false。'),
        sub: str('构形槽位键或音变阶段名。', 4096),
        rule: str('指定单条音变规则的原文。', 4096),
        occurrence: integer('同名规则中选哪次出现，从 0 开始。'),
        copies: integer('这条同名规则的总次数。', 1),
        word: str('应用音变时的试算词。')
      },
      ['docId', 'revision', 'position', 'kind', 'targetId'],
      (a, p, ctx) => {
        const d = checkDoc(p, a)
        if (
          (a.sub && a.kind !== 'paradigm' && a.kind !== 'ruleSet') ||
          ((a.rule || a.word) && a.kind !== 'ruleSet') ||
          (a.sub && a.rule) ||
          ((a.occurrence !== undefined || a.copies !== undefined) && !a.rule)
        )
          fail('引用子项与目标类型不匹配。')
        const option = {
          linkOnly: a.linkOnly,
          sub: a.sub,
          rule: a.rule,
          occurrence: a.occurrence,
          copies: a.copies,
          word: a.word
        }
        if (a.kind === 'paradigm' && a.sub) checkAnalysisBudget(p)
        const hit = createDocEmbedResolver(
          p,
          d.languageId
        )({ kind: a.kind, id: a.targetId, ...option })
        if (!hit) fail('找不到目标或子项，或所选规则无法试算。')
        const token = formatDocEmbed(a.kind, a.targetId, option)
        const fragment =
          d.format === 'latex'
            ? texHref(token.slice(2, -2), hit.text)
            : d.format === 'html'
              ? htmlProjectLink(token, hit.text)
              : token
        const next = splice(d, a.position, fragment)
        const end = a.position + fragment.length
        if (sourceLinkAt({ ...d, markdown: next }, a.position, end) !== fragment)
          fail('此位置无法识别项目引用，请选择正文中的位置。')
        return { ...save(ctx, d, next), start: a.position, end, kind: a.kind, targetId: a.targetId }
      },
      true
    ),
    tool(
      'insert_document_anchor',
      '在正文中添加命名书签，或插入指向本页或其他文档已有标题、书签的链接。',
      {
        ...insert,
        action: choice('bookmark 添加书签，link 添加链接。', ['bookmark', 'link']),
        key: str('书签名或目标页已有的锚点键。', 1024),
        targetDocId: str('链接的目标文档 ID，默认本页。'),
        label: str('链接显示文字，默认锚点标题。', 1024)
      },
      ['docId', 'revision', 'position', 'action', 'key'],
      (a, p, ctx) => {
        const d = checkDoc(p, a)
        const html = d.format === 'html'
        let fragment: string
        let localTarget: DocumentAnchor | undefined
        if (a.action === 'bookmark') {
          if (a.targetDocId || a.label) fail('新建书签时不能指定链接目标或显示文字。')
          if (documentAnchors(d).some((anchor) => anchor.key === a.key)) fail('已经存在同名锚点。')
          fragment = formatBookmark(a.key, html)
          if (fragment && d.format === 'latex') fragment = '\\hypertarget{' + texText(a.key) + '}{}'
          if (!fragment) fail('书签名应为 1 至 96 个字母、数字或 _ . : -。')
        } else {
          const target = a.targetDocId ? doc(p, a.targetDocId) : d
          const anchor = findDocumentAnchor(target, a.key)
          if (!anchor || anchor.key !== a.key) fail('目标锚点不存在或有重名，请核对锚点键。')
          if (target.id === d.id) localTarget = anchor
          fragment =
            d.format === 'latex'
              ? target.id === d.id
                ? '\\hyperlink{' +
                  texText(anchor.key) +
                  '}{' +
                  texText(a.label ?? anchor.title) +
                  '}'
                : texHref(anchorHref(d.id, target.id, anchor.key), a.label ?? anchor.title)
              : formatAnchorLink(
                  anchorHref(d.id, target.id, anchor.key),
                  a.label ?? anchor.title,
                  html
                )
        }
        const next = splice(d, a.position, fragment)
        const draft = { ...d, markdown: next },
          end = a.position + fragment.length
        if (
          a.action === 'bookmark'
            ? findDocumentAnchor(draft, a.key)?.kind !== 'bookmark'
            : sourceLinkAt(draft, a.position, end) !== fragment
        )
          fail('此处不能插入书签或链接，请选择正文中的位置。')
        if (localTarget) {
          const after = findDocumentAnchor(draft, a.key)
          if (
            after?.key !== localTarget.key ||
            after.kind !== localTarget.kind ||
            after.ordinal !== localTarget.ordinal
          )
            fail('插入链接会改变目标标题的地址，请改用正文中的位置或命名书签。')
        }
        return { ...save(ctx, d, next), start: a.position, end, key: a.key }
      },
      true
    ),
    tool(
      'edit_document_note',
      '在指定源码位置插入脚注或旁注，或按注释 ID 编辑和删除。删除操作同时清除该注释的引用和定义。',
      {
        ...edit,
        action: choice('add 新建，update 修改，remove 删除。', ['add', 'update', 'remove']),
        position,
        kind: choice('新建时使用，默认 footnote 脚注，sidenote 为旁注。', ['footnote', 'sidenote']),
        noteId: str('修改或删除时填写现有注释 ID。', 96),
        text: str('新增或修改时填写注释正文，换行会转换为空格。', 8000)
      },
      ['docId', 'revision', 'action'],
      (a, p, ctx) => {
        const d = checkDoc(p, a)
        if (a.action === 'add') {
          if (a.position === undefined || !a.text || a.noteId)
            fail('新增注释请给出 position、text，ID 由应用分配。')
          const note = newNote(d, a.kind ?? 'footnote', a.text)
          const html = d.format === 'html'
          const fragment =
            d.format === 'latex'
              ? texNote(note.kind, note.text)
              : html
                ? htmlNote(note)
                : '[^' + note.id + ']'
          const inserted = splice(d, a.position, fragment)
          const next =
            html || d.format === 'latex'
              ? inserted
              : editNoteLines(inserted, (body) => appendDefinition(body, note))
          const draft = { ...d, markdown: next }
          if (d.format === 'latex') {
            const created = texNotes(next).find((n) => n.start === a.position)
            if (!created) fail('注释只能插入正文。')
            note.id = created.id
          }
          if (
            !notesIn(draft).has(note.id) ||
            !renderDocument(draft, { exportLinks: true }).includes('data-note-id="' + note.id + '"')
          )
            fail('此位置无法显示注释，请选择正文中的位置。')
          return {
            ...save(ctx, d, next),
            noteId: note.id,
            kind: note.kind,
            start: a.position,
            end: a.position + fragment.length
          }
        }
        if (!a.noteId || a.position !== undefined || a.kind || !notesIn(d).has(a.noteId))
          fail('请指定当前文档已有的 noteId，修改或删除时不填 position、kind。')
        if (a.action === 'update' ? !a.text : !!a.text)
          fail('修改注释需要填写 text，删除时请省略。')
        const id = a.noteId
        const next =
          d.format === 'html' || d.format === 'latex'
            ? changeNote(d, id, a.text ?? null)
            : editNoteLines(d.markdown, (markdown) => changeNote({ markdown }, id, a.text ?? null))
        const saved = notesIn({ ...d, markdown: next }).get(a.noteId)
        if (
          a.action === 'remove'
            ? d.format === 'latex'
              ? texNotes(next).length >= texNotes(d.markdown).length
              : !!saved
            : saved?.text !== a.text!.trim().replace(/[\r\n]+/g, ' ')
        )
          fail('注释格式异常，请先核对源码及注释定义。')
        return { ...save(ctx, d, next), noteId: a.noteId, removed: a.action === 'remove' }
      },
      true
    )
  ]
}
