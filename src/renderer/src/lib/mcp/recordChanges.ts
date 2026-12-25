import { etymologyPaths } from '$lib/core/etymologyPaths'
import type { Project, Lexeme, Sentence } from '$lib/core/model'
import { isLexemeAudioSource, isLexemeRecording } from '$lib/core/lexemeAudio'
import { createSense, now } from '$lib/core/factory'
import { removeProjectFolder, ensureProjectFolders } from '$lib/core/projectFolders'
import { isReciprocal, syncReciprocalRelations } from '$lib/core/lexemeRelations'
import { analyzeSentence, clearGlossCaches } from '$lib/engine/gloss'
import type { McpContext } from './tools'
import { collection, groups, labelOf, locate, ownerFor, type Collection } from './collections'
import {
  clone,
  integer,
  isObj,
  mergeFields,
  object,
  safeInput,
  safeKey,
  shape,
  strictKeys,
  text,
  validateField,
  type Obj
} from './recordSchema'
import { projectIssues, validateRecord, checkAnalysisBudget } from './recordChecks'

const systemFields = ['id', 'createdAt', 'updatedAt']
function fields(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every((x) => typeof x === 'string' && x.length))
    throw Error('字段列表需要是字符串数组')
  value.forEach(safeKey)
  return value as string[]
}

// 通过记录字段精准合并，保留没有改动的对象及编辑器持有的引用，不把工程根替换成另一个会话。
export function syncDraft(live: unknown, draft: unknown): void {
  if (Array.isArray(live) && Array.isArray(draft)) {
    const keyed =
      live.length > 0 &&
      live.every((x) => isObj(x) && typeof x.id === 'string') &&
      draft.every((x) => isObj(x) && typeof x.id === 'string')
    if (
      keyed &&
      new Set(live.map((x) => x.id)).size === live.length &&
      new Set(draft.map((x) => x.id)).size === draft.length
    ) {
      const byId = new Map(live.map((r) => [r.id, r]))
      const next = draft.map((row) => byId.get(row.id) ?? row)
      // 一次调整受影响的中段，避免移动一项把整个大型词库都重写。
      let start = 0,
        end = 0
      while (start < live.length && start < next.length && live[start] === next[start]) start++
      while (
        end < live.length - start &&
        end < next.length - start &&
        live[live.length - end - 1] === next[next.length - end - 1]
      )
        end++
      if (start + end !== live.length || live.length !== next.length) {
        live.splice(start, live.length - start - end)
        for (let i = start; i < next.length - end; i += 2048)
          live.splice(i, 0, ...next.slice(i, Math.min(next.length - end, i + 2048)))
      }
    } else if (live.length !== draft.length) {
      if (live.length > draft.length) live.splice(draft.length)
      for (let i = live.length; i < draft.length; i++) live.push(draft[i])
    }
    for (let i = 0; i < draft.length; i++) {
      if (live[i] === draft[i]) continue
      if (
        (isObj(live[i]) && isObj(draft[i])) ||
        (Array.isArray(live[i]) && Array.isArray(draft[i]))
      )
        syncDraft(live[i], draft[i])
      else live[i] = draft[i]
    }
  } else if (isObj(live) && isObj(draft)) {
    for (const key of Object.keys(live))
      if (!Object.hasOwn(draft, key) && live[key] !== undefined) delete live[key]
    for (const [key, v] of Object.entries(draft)) {
      if (live[key] === v) continue
      if ((isObj(live[key]) && isObj(v)) || (Array.isArray(live[key]) && Array.isArray(v)))
        syncDraft(live[key], v)
      else live[key] = v
    }
  }
}

function cleanMedia(value: unknown, recording?: Obj): void {
  if (Array.isArray(value)) {
    value.forEach((item) => cleanMedia(item, recording))
    return
  }
  if (!isObj(value)) return
  for (const [k, v] of Object.entries(value)) {
    if (k === 'dataUrl' && typeof v === 'string' && v.length > 3500000)
      throw Error('单项内嵌媒体过大，请通过桌面版导入')
    if (k === 'dataUrl' && value === recording) {
      if (!isLexemeAudioSource(v)) throw Error('词条录音需要内嵌的音频文件')
      continue
    }
    if (
      k === 'dataUrl' &&
      typeof v === 'string' &&
      v &&
      !/^data:(?:image\/(?:webp|gif|png|jpeg)|font\/(?:ttf|otf|woff2?));base64,[a-z0-9+/]+=*$/i.test(
        v
      )
    )
      throw Error('仅支持内嵌的图片或字体数据')
    cleanMedia(v, recording)
  }
}
export function checkVersion(args: Obj, p: Project, ctx: McpContext): void {
  if (args.projectId !== undefined && args.projectId !== p.meta.id)
    throw Error('工程已切换，取消本次写入。')
  if (args.revision !== undefined && args.revision !== (ctx.revision?.() ?? p.meta.updatedAt))
    throw Error('工程版本已变化，请重新读取后再提交。')
}
function referenceLocations(p: Project, id: string): string[] {
  const result: string[] = []
  const encoded = encodeURIComponent(id)
  const scan = (v: unknown, path: string): void => {
    if (typeof v === 'string') {
      if (
        v === id ||
        v.includes('qon-doc:' + encoded + '#') ||
        (v.length < 500 && v.split(/[|.#]/).includes(id)) ||
        (v.includes('qon:') &&
          [...v.matchAll(/qon:[a-zA-Z]+:([^\s:|"'<>\]]+)/g)].some((m) => m[1] === encoded))
      )
        result.push(path)
    } else if (Array.isArray(v)) v.forEach((x, i) => scan(x, path + '[' + i + ']'))
    else if (isObj(v))
      for (const [k, x] of Object.entries(v)) {
        if (k === id || k.split(/[|.#]/).includes(id)) result.push(path + '.' + k)
        if (k !== 'id' || v.kind === 'lexeme' || v.kind === 'morpheme') scan(x, path + '.' + k)
      }
  }
  scan(p, 'project')
  return result
}
export function references(p: Project, c: Collection, id: string, ownerId?: string): Obj {
  const { row } = locate(p, c, id, ownerId)
  const hits = c.identity === 'id' ? referenceLocations(p, id) : []
  return {
    id,
    name: labelOf(row),
    count: hits.length,
    paths: hits.slice(0, 100),
    truncated: hits.length > 100
  }
}
function detach(p: Project, c: Collection, id: string): void {
  if (c.name === 'sentences') {
    for (const word of p.lexemes)
      for (const sense of word.senses) sense.examples = sense.examples.filter((x) => x !== id)
  } else if (c.name === 'lexemes' || c.name === 'morphemes') {
    const word = c.name === 'lexemes'
    for (const entry of [...p.lexemes, ...p.morphemes]) {
      for (const path of etymologyPaths(entry))
        path.sources = path.sources.filter(
          (x) => !(x.kind === (word ? 'lexeme' : 'morpheme') && x.id === id)
        )
      if ('relations' in entry)
        entry.relations = entry.relations.filter((x) => x.lexemeId !== id || !word)
      if (!word && 'wordTone' in entry && entry.wordTone?.morphemes)
        entry.wordTone.morphemes = entry.wordTone.morphemes.filter((x) => x.morphemeId !== id)
      if (!word && 'morphemeBindings' in entry)
        for (const [k, x] of Object.entries(entry.morphemeBindings ?? {}))
          if (x === id) delete entry.morphemeBindings![k]
    }
    for (const sentence of [...p.sentences, ...p.phrasebook])
      for (const token of sentence.tokens ?? []) {
        const chosen = token.analyses[token.chosen]
        token.analyses = token.analyses.filter(
          (a) =>
            !(word && a.lexemeId === id) &&
            !a.morphs.some((m) => (word ? m.lexemeId : m.morphemeId) === id)
        )
        if (!chosen || !token.analyses.includes(chosen)) {
          token.confirmed = false
          token.chosen = 0
        } else token.chosen = token.analyses.indexOf(chosen)
      }
  }
}
function updateData(old: Obj, data: Obj, op: Obj, c: Collection): Obj {
  const immutable = [
    ...systemFields,
    ...(c.identity !== 'id' && op.action === 'update' ? [c.identity] : [])
  ]
  const patch = clone(data)
  const replace = fields(op.replaceFields),
    unset = fields(op.unset)
  const properties = shape(c.model).properties!
  for (const key of [...Object.keys(patch), ...replace, ...unset]) {
    if (immutable.includes(key) || !Object.hasOwn(properties, key))
      throw Error(c.label + ' 不可写字段 ' + key)
  }
  const row = mergeFields(old, patch)
  for (const k of replace) {
    if (!Object.hasOwn(patch, k)) throw Error('replaceFields 需要同时提供 ' + k)
    row[k] = patch[k]
  }
  for (const k of unset) {
    if (shape(c.model).required?.includes(k) || Object.hasOwn(patch, k))
      throw Error('不可移除 ' + k)
    delete row[k]
  }
  if (c.name === 'lexemes' && Array.isArray(patch.senses))
    row.senses = patch.senses.map((s) => {
      const v = object(s, 'sense')
      return { ...createSense(), ...v }
    })
  if (c.name === 'folders' && typeof row.name === 'string') row.name = row.name.trim()
  if ('updatedAt' in row) row.updatedAt = now()
  if (op.action === 'create') validateField(shape(c.model), row, c.name, true)
  else
    for (const key of Object.keys(patch))
      validateField(properties[key], row[key], c.name + '.' + key, true)
  return row
}
function operation(p: Project, op: Obj, ctx: McpContext): Obj {
  const c = collection(op.collection),
    ownerId = ownerFor(c, op.ownerId)
  const action = op.action
  if (typeof action !== 'string' || !['create', 'update', 'delete', 'reorder'].includes(action))
    throw Error('未知操作')
  strictKeys(op, [
    'collection',
    'ownerId',
    'action',
    ...(action === 'create'
      ? ['data', 'as', 'index']
      : action === 'update'
        ? ['id', 'data', 'replaceFields', 'unset']
        : action === 'delete'
          ? ['id', 'onReferences']
          : ['id', 'index'])
  ])
  if (c.name === 'folders') ensureProjectFolders(p)
  const found = action === 'create' ? undefined : locate(p, c, text(op.id, 'id'), ownerId, true)
  if (found && (action === 'reorder' || action === 'delete')) {
    const id = String(found.row[c.identity])
    if (action === 'reorder') {
      if (op.index === undefined) throw Error('请提供目标下标 index')
      const index = integer(op.index, 0, found.rows.length - 1)
      found.rows.splice(found.index, 1)
      found.rows.splice(index, 0, found.row)
      return { action, collection: c.name, id, index }
    }
    if (
      op.onReferences !== undefined &&
      op.onReferences !== 'reject' &&
      op.onReferences !== 'detach'
    )
      throw Error('无效的关联处理方式')
    const refs = c.identity === 'id' ? referenceLocations(p, id) : []
    if (c.name === 'folders') {
      if (!removeProjectFolder(p, id)) throw Error('无法删除文件夹')
    } else {
      if (refs.length && op.onReferences !== 'detach')
        throw Error(
          '该记录仍被引用。请先用 record_references 检查，解除关联或明确选择 detach。' +
            refs.slice(0, 3).join('、')
        )
      if (op.onReferences === 'detach') detach(p, c, id)
      found.rows.splice(found.index, 1)
      if (c.name === 'orthographies' && found.row.isPrimary && found.rows.length)
        found.rows[0].isPrimary = true
    }
    return {
      action,
      collection: c.name,
      id,
      name: labelOf(found.row),
      referenceCount: refs.length,
      retainedDocumentLinks: refs.filter((x) => x.includes('.docs[')).length
    }
  }
  const data = object(op.data === undefined ? {} : op.data, 'data')
  if (!Object.keys(data).length && !fields(op.unset).length)
    throw Error('请提供需要修改的 data 字段')
  if (!found && c.owner && !ownerId)
    throw Error('创建' + c.label + '需要 ' + c.owner + ' 的 ownerId')
  const group = found ?? groups(p, c, ownerId, true)[0]
  const languageId =
    ctx.currentLanguageId() ?? p.settings.defaultLanguageId ?? p.languages[0]?.id ?? ''
  const old = found?.row ?? c.create(languageId)
  const recording = c.name === 'lexemes' && isObj(data.recording) ? data.recording : undefined
  cleanMedia(data, recording)
  const row = updateData(old, data, op, c)
  if (recording && !isLexemeRecording(row.recording)) throw Error('词条录音需要文件名和内嵌音频')
  if (c.name === 'orthographies') {
    if (row.isPrimary) for (const other of group.rows) other.isPrimary = false
    if (!group.rows.length) row.isPrimary = true
  }
  if (c.name === 'folders') {
    if (row.parentId === row.id) throw Error('不能移动到自身')
    if (row.parentId && !p.folders?.some((f) => f.id === row.parentId)) throw Error('父目录不存在')
    if (
      p.folders?.some(
        (f) => f.id !== row.id && f.name === row.name && (f.parentId ?? '') === (row.parentId ?? '')
      )
    )
      throw Error('同一目录下不能重名')
    const parents = new Map(p.folders?.map((f) => [f.id, f.parentId]))
    for (let parent = row.parentId; parent; parent = parents.get(String(parent)))
      if (parent === row.id) throw Error('目录不能循环嵌套')
  }
  const id = String(row[c.identity])
  if (c.name === 'lexemes' && found && 'relations' in data) {
    for (const rel of (found.row as unknown as Lexeme).relations)
      if (isReciprocal(rel.kind)) {
        const peer = p.lexemes.find((x) => x.id === rel.lexemeId)
        if (peer)
          peer.relations = peer.relations.filter((r) => r.lexemeId !== id || r.kind !== rel.kind)
      }
  }
  const index = found?.index ?? integer(op.index, group.rows.length, group.rows.length)
  group.rows.splice(index, found ? 1 : 0, row)
  if (c.name === 'lexemes') syncReciprocalRelations(p, [row as unknown as Lexeme])
  if (
    (c.name === 'sentences' || c.name === 'phrasebook') &&
    (!found || old.text !== row.text || old.languageId !== row.languageId) &&
    !('tokens' in data)
  ) {
    if (c.name === 'sentences') {
      if (String(row.text).length > 20000) throw Error('单条例句超过 20000 字符，请分段')
      row.tokens = []
      checkAnalysisBudget(p)
      analyzeSentence(p, row as unknown as Sentence)
    } else delete row.tokens
  }
  validateRecord(p, c, row)
  if (group.owner && 'updatedAt' in group.owner) group.owner.updatedAt = now()
  return {
    action,
    collection: c.name,
    id,
    name: labelOf(row),
    ownerId: group.owner?.id,
    index,
    changed: [...Object.keys(data), ...fields(op.unset)]
  }
}

function expandRefs(v: unknown, aliases: Map<string, string>): unknown {
  if (Array.isArray(v)) return v.map((x) => expandRefs(x, aliases))
  if (!isObj(v)) return v
  if (Object.hasOwn(v, '$ref') && Object.keys(v).length === 1) {
    const name = text(v.$ref, '$ref'),
      id = aliases.get(name)
    if (!id) throw Error('未定义的批次别名 ' + name)
    return id
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expandRefs(x, aliases)]))
}
export function applyChanges(ctx: McpContext, args: Obj, commit: boolean): Obj {
  const p = ctx.project()
  safeInput(args)
  strictKeys(args, ['projectId', 'revision', 'operations'])
  checkVersion(args, p, ctx)
  if (commit && p.meta.readOnly) throw Error('只读工程不能修改')
  const ops = args.operations
  if (!Array.isArray(ops) || !ops.length || ops.length > 100)
    throw Error('每次需要 1 到 100 条操作')
  const draft = clone(p),
    aliases = new Map<string, string>()
  const changes = ops.map((raw, i) => {
    try {
      const op = object(expandRefs(raw, aliases), '操作')
      const result = operation(draft, op, ctx)
      // 批次草稿没有逐步 touch，同一词条的中间态或词形可能在下一步分析前刚刚写入。
      if (op.collection !== 'sentences' && op.collection !== 'phrasebook') clearGlossCaches(draft)
      if (op.as !== undefined) {
        const name = text(op.as, 'as')
        if (aliases.has(name)) throw Error('批次别名重复 ' + name)
        aliases.set(name, String(result.id))
      }
      return result
    } catch (e) {
      throw Error('第 ' + (i + 1) + ' 项：' + (e as Error).message)
    }
  })
  const before = projectIssues(p),
    newly = [...projectIssues(draft)].filter((x) => !before.has(x))
  if (newly.length) throw Error('修改会产生无效关联：' + newly.slice(0, 5).join('；'))
  if (commit)
    ctx.edit((live) => {
      if (live !== p) throw Error('工程已切换')
      syncDraft(live, draft)
    })
  return {
    applied: commit,
    projectId: p.meta.id,
    revision: ctx.revision?.() ?? p.meta.updatedAt,
    changes
  }
}
