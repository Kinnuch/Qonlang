import { documentLatex, latexProjectZip } from '$lib/core/documentLatex'
/** 只调用应用原有的界面命令与文件选择器，不接收路径、命令行、脚本或任意偏好键。 */
import { projectState as state } from '$lib/state/project.svelte'
import { ui, type Section } from '$lib/state/ui.svelte'
import { studyExport } from '$lib/state/studyExport.svelte'
import { i18n } from '$lib/i18n/index.svelte'
import { platform, type RecentEntry } from '$lib/platform'
import { createDocEmbedResolver, parseDocEmbed } from '$lib/core/docEmbeds'
import { docLink, DOC_LINK_TARGET, type DocLinkKind } from '$lib/core/docLinks'
import { findDocumentAnchor } from '$lib/core/documentAnchors'
import { documentHtmlPage, documentMarkdown } from '$lib/core/documentFormat'
import { newId } from '$lib/core/factory'
import { projectToCsv } from '$lib/core/projectCsv'
import { projectToFolder, serializeForDisk } from '$lib/core/serialize'
import { newLesson, reconcileStudySettings, serializeStudyPack } from '$lib/core/studyPack'
import { SKIN_PRESETS, EMPTY_FONTS } from '$lib/skin/presets'
import { prefsFields } from './workspaceTools'
import { clone, text, mergeFields, object, shape, validateField, type Obj } from './recordSchema'
import { collection, locate } from './collections'
import { boundedRead } from './recordTools'

const recent = new Map<string, RecentEntry>()
export function recentProjectName(id: unknown): string | undefined {
  return typeof id === 'string' ? recent.get(id)?.name : undefined
}
function status(): Obj {
  const p = state.project
  return {
    version: __APP_VERSION__,
    project: p
      ? {
          id: p.meta.id,
          name: p.meta.name,
          revision: state.calculationRevision,
          example: state.example,
          readOnly: state.readOnly,
          dirty: state.dirty,
          canUndo: state.canUndo,
          canRedo: state.canRedo,
          saving: state.saving
        }
      : null,
    section: p ? ui.section : 'welcome',
    currentLanguageId: state.currentLanguageId,
    search: p ? ui.search : '',
    inspector: ui.inspectorOpen,
    canBack: ui.canBack
  }
}
function preferences(): Obj {
  const prefs = ui.prefs as unknown as Obj
  return {
    values: Object.fromEntries(
      Object.keys(prefsFields).map((k) => [
        k,
        k === 'skinPreset' ? ui.prefs.skin?.preset : prefs[k]
      ])
    ),
    presets: SKIN_PRESETS.map((s) => ({ id: s.id, name: s.name }))
  }
}
function navigate(args: Obj): Obj {
  const p = state.project!
  if (args.back) {
    if (Object.keys(args).length > 1) throw Error('back 不能与其他导航参数同时使用')
    if (!ui.canBack) throw Error('没有可返回的位置')
    ui.back()
    return status()
  }
  if (args.languageId && !p.languages.some((l) => l.id === args.languageId))
    throw Error('不存在此语言')
  if (args.id !== undefined || args.kind !== undefined) {
    if (args.section !== undefined) throw Error('按记录定位时不要同时指定 section')
    const kind = text(args.kind, 'kind'),
      id = text(args.id, 'id')
    const names: Record<string, string> = {
      language: 'languages',
      phoneme: 'phonemes',
      orthography: 'orthographies',
      script: 'scripts',
      ruleSet: 'ruleSets',
      morpheme: 'morphemes',
      lexeme: 'lexemes',
      paradigm: 'paradigms',
      sentence: 'sentences',
      phrase: 'phrasebook',
      doc: 'docs'
    }
    const hit = locate(p, collection(names[kind]), id)
    const lang =
      kind === 'language'
        ? id
        : typeof hit.row.languageId === 'string'
          ? hit.row.languageId
          : (hit.languageId ?? (args.languageId as string | undefined))
    let sub = args.sub as string | undefined
    if (sub && kind === 'doc') {
      const doc = p.docs.find((d) => d.id === id)!
      const anchor = findDocumentAnchor(doc, sub.replace(/^#/, ''))
      if (!anchor) throw Error('文档中找不到唯一的标题或标记')
      sub = 'anchor:' + anchor.key
    }
    const to =
      kind === 'phoneme' || kind === 'orthography'
        ? { section: 'phonology', pending: kind }
        : DOC_LINK_TARGET[kind as DocLinkKind]
    ui.jump(to.section as Section, to.pending, id, lang, sub)
  } else {
    if (args.sub !== undefined) throw Error('sub 需要目标记录')
    if (args.languageId !== undefined) state.currentLanguageId = (args.languageId as string) || null
    if (args.section && args.section !== ui.section) ui.go(args.section as Section)
  }
  if (typeof args.search === 'string') ui.search = args.search
  if (typeof args.inspector === 'boolean') ui.inspectorOpen = args.inspector
  return { ...status(), target: args.id }
}
async function study(name: string, args: Obj): Promise<unknown> {
  const p = state.project!
  await studyExport.open(p)
  if (state.project !== p || !studyExport.settings || studyExport.settings.projectId !== p.meta.id)
    throw Error('学习包所属工程已变化')
  const next = clone(studyExport.settings)
  const item = next.languages.find((l) => l.languageId === args.languageId)
  if (args.languageId && !item) throw Error('请提供当前工程的语言 ID')
  if (name === 'get_study_settings') {
    if (!item)
      return {
        author: next.author,
        languages: next.languages.map((l) => ({
          languageId: l.languageId,
          title: l.title,
          lessons: l.lessons.length,
          include: l.include
        }))
      }
    const { audio, ...content } = item
    return {
      author: next.author,
      ...boundedRead(
        {
          ...content,
          recordings: Object.entries(audio).map(([key, a]) => ({ key, name: a.name }))
        },
        args.offset,
        args.limit
      )
    }
  }
  if (!item) throw Error('必须指定语言')
  const { languageId, author, lessons, levels, ...rest } = args
  if (typeof author === 'string') next.author = author
  if (Array.isArray(lessons)) {
    item.lessons = lessons.map((l) => ({ ...newLesson(), ...object(l, 'lesson') }))
    if (new Set(item.lessons.map((l) => text(l.id, 'lesson.id'))).size !== item.lessons.length)
      throw Error('课程 ID 不能重复')
  }
  if (levels) item.levels = levels as Record<string, number>
  Object.assign(item, mergeFields(item as unknown as Obj, rest))
  validateField(shape('StudySettings'), next, 'study')
  const checked = reconcileStudySettings(next, p)
  const normalized = checked.languages.find((l) => l.languageId === languageId)!
  for (const key of ['lessons', 'levels', 'hidden', 'display'] as const)
    if (JSON.stringify(item[key]) !== JSON.stringify(normalized[key]))
      throw Error('学习设置包含无效 ID 或级别：' + key)
  for (const lesson of item.lessons) {
    if (
      lesson.docId &&
      !p.docs.some((d) => d.id === lesson.docId && (!d.languageId || d.languageId === languageId))
    )
      throw Error('课文与课程语言不一致')
    for (const [keys, records] of [
      [lesson.lexemeIds, p.lexemes],
      [lesson.sentenceIds, p.sentences],
      [lesson.phraseIds, p.phrasebook]
    ] as const) {
      if (keys.some((id) => !records.some((r) => r.id === id && r.languageId === languageId)))
        throw Error('课程记录与语言不一致')
    }
  }
  if (state.readOnly) throw Error('只读工程不能修改')
  studyExport.settings = checked
  studyExport.touch()
  studyExport.flush()
  return { projectId: p.meta.id, languageId, lessons: item.lessons.length, updated: true }
}
async function exportProject(args: Obj): Promise<Obj> {
  const p = state.project!,
    format = args.format
  const name = (p.meta.name || 'Qonlang').replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').slice(0, 100)
  let saved = false
  if (format === 'folder') saved = await platform.exportFolder(projectToFolder(clone(p)), name)
  else if (format === 'csv')
    saved = await platform.saveTextFile(name + '.csv', projectToCsv(clone(p)))
  else if (format === 'readOnly') {
    const copy = clone(p)
    copy.meta.readOnly = true
    saved = await platform.saveTextFile(name + '-readonly.laim.json', await serializeForDisk(copy))
  } else if (format === 'study') {
    await studyExport.open(p)
    if (
      state.project !== p ||
      !studyExport.settings ||
      studyExport.settings.projectId !== p.meta.id
    )
      throw Error('工程已切换')
    saved = await platform.saveTextFile(
      name + '.qstudy.json',
      serializeStudyPack(clone(p), clone(studyExport.settings), __APP_VERSION__)
    )
  } else {
    const doc = p.docs.find((d) => d.id === args.id)
    if (!doc) throw Error('请选择需要导出的文档 ID')
    const title = (doc.title || 'doc').replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').slice(0, 100)
    if (format === 'latex') {
      const embed = createDocEmbedResolver(p, doc.languageId ?? state.currentLanguageId)
      const data = documentLatex(doc, {
        resolve: (inner) => {
          const token = parseDocEmbed(inner)
          return (token && embed(token)) || { text: inner }
        }
      })
      saved = Object.keys(data.images).length
        ? await platform.saveBinaryFile(title + '.zip', latexProjectZip(data))
        : await platform.saveTextFile(title + '.tex', data.source)
    } else if (format === 'markdown')
      saved = await platform.saveTextFile(title + '.md', documentMarkdown(doc))
    else {
      const languageId = doc.languageId ?? state.currentLanguageId
      const embed = createDocEmbedResolver(p, languageId)
      const html = documentHtmlPage(
        doc,
        {
          scripts: { project: p, languageId, overrides: ui.prefs.skin?.scriptFonts },
          resolve: (inner, existing) => {
            const token = parseDocEmbed(inner)
            if (token) return embed(token, existing) ?? { text: inner }
            const { ref, hit } = docLink(p, inner, languageId)
            return {
              text: ref.label || ref.name,
              target: hit ? { kind: hit.kind, id: hit.id, sub: hit.sub } : undefined
            }
          }
        },
        p.settings.readingLineHeight,
        p.settings.documentFonts
      )
      saved =
        format === 'pdf'
          ? await platform.exportPdf(html, title + '.pdf')
          : await platform.saveTextFile(title + '.html', html)
    }
  }
  return { saved, format }
}

export async function desktopCommand(name: string, args: Obj): Promise<unknown> {
  const p = state.project
  if (name === 'workspace_status') return status()
  if (name === 'get_preferences') return preferences()
  if (name === 'update_preferences') {
    const { skinPreset, documentToolbar, ...rest } = args
    if (skinPreset !== undefined) {
      const preset = SKIN_PRESETS.find((s) => s.id === skinPreset)!
      ui.prefs.skin = {
        ...ui.prefs.skin,
        preset: preset.id,
        light: { ...preset.light },
        dark: { ...preset.dark },
        fonts: { ...EMPTY_FONTS, ...preset.fonts }
      }
    }
    if (documentToolbar)
      ui.prefs.documentToolbar = {
        order: [],
        hidden: [],
        ...ui.prefs.documentToolbar,
        ...object(documentToolbar, 'documentToolbar')
      }
    Object.assign(ui.prefs, rest)
    if (typeof args.locale === 'string') i18n.locale = args.locale
    ui.applyTheme()
    await ui.savePrefs()
    return preferences()
  }
  if (name === 'list_recent_projects') {
    recent.clear()
    const entries = (await platform.getRecent()).slice(0, 50).map((item) => {
      const recentId = newId()
      recent.set(recentId, item)
      return { recentId, name: item.name, openedAt: item.openedAt }
    })
    return { entries }
  }
  if (name === 'create_project' || name === 'open_project') {
    if (p) throw Error('请先保存并关闭当前工程')
    if (name === 'create_project') {
      const title = text(args.name, 'name')
      if ((args.proto !== undefined) !== (args.daughters !== undefined))
        throw Error('语系工程需同时指定 proto 和 daughters')
      const familyNames =
        args.proto === undefined
          ? undefined
          : {
              proto: text(args.proto, 'proto'),
              daughters: (args.daughters as string[]).map((s) => text(s, 'daughters'))
            }
      state.create({
        name: title,
        template: familyNames ? 'family' : 'blank',
        familyNames,
        appVersion: __APP_VERSION__,
        uiLocale: i18n.locale
      })
    } else if (args.recentId !== undefined) {
      const item = recent.get(text(args.recentId, 'recentId'))
      if (!item) throw Error('请重新查询最近工程列表')
      const list = await platform.getRecent()
      if (
        state.project ||
        !list.some(
          (x) => x.path === item.path && x.handleKey === item.handleKey && x.name === item.name
        )
      )
        throw Error('最近工程已变化')
      if (!(await state.openRecent(item))) throw Error('工程打开失败')
    } else if (!(await state.open())) return { opened: false }
    return status()
  }
  if (!p) throw Error('没有打开的项目')
  if (name === 'navigate') return navigate(args)
  if (name === 'close_project') {
    if (state.dirty || state.saving || (state.example && state.canUndo))
      throw Error('请先保存工程，不能丢弃未保存的内容。')
    state.close()
    return status()
  }
  if (name === 'save_project') return { saved: await state.save(args.saveAs === true), ...status() }
  if (name === 'snapshot_project') {
    if (!state.dirty) throw Error('当前没有未保存修改')
    await state.snapshot()
    return { created: true }
  }
  if (name === 'undo' || name === 'redo') {
    if (name === 'undo' ? !state.canUndo : !state.canRedo) throw Error('没有可执行的历史操作')
    if (name === 'undo') state.undo()
    else state.redo()
    return status()
  }
  if (name === 'get_study_settings' || name === 'update_study_settings') return study(name, args)
  if (name === 'export_project') return exportProject(args)
  throw Error('未知工作区命令')
}
