import type { DocFont, DocPage, Phrase, Project, ProjectFolder, Sentence } from './model'
import { directorySnapshot, type ProjectClipboardRef } from './projectFolders'
import { createDocEmbedResolver, parseDocEmbed } from './docEmbeds'
import { docLink } from './docLinks'
import { documentFormat, documentHtmlPage } from './documentFormat'
import { usedDocumentFonts } from './documentStyles'
import { toCsv } from './csv'
import {
  phrasesToJson,
  phrasesToRows,
  sentencesToJson,
  sentencesToRows
} from '$lib/importers/corpusIO'

interface FolderContents {
  sentences: Sentence[]
  phrases: Phrase[]
  docs: DocPage[]
}
const empty = (): FolderContents => ({ sentences: [], phrases: [], docs: [] })

/** 只带所选内容。子目录去重，单独选择的记录不把它的其他同级条目带出工程。 */
export function collectDirectoryExport(
  project: Project,
  refs: readonly ProjectClipboardRef[]
): ExportSet | null {
  const snapshot = directorySnapshot(project, refs)
  if (!snapshot) return null
  const roots = new Set(snapshot.folderIds)
  const groups = new Map<string, FolderContents>([['', empty()]])
  for (const folder of snapshot.folders) {
    if (roots.has(folder.id)) delete folder.parentId
    groups.set(folder.id, empty())
  }
  const all = empty()
  for (const item of snapshot.records) {
    if (item.record.folderId && !groups.has(item.record.folderId)) delete item.record.folderId
    const group = groups.get(item.record.folderId ?? '')!
    if (item.kind === 'sentence') {
      group.sentences.push(item.record)
      all.sentences.push(item.record)
    } else if (item.kind === 'phrase') {
      group.phrases.push(item.record)
      all.phrases.push(item.record)
    } else {
      group.docs.push(item.record)
      all.docs.push(item.record)
    }
  }
  const documentFonts = usedDocumentFonts(all.docs, project.settings.documentFonts)
  return { folders: snapshot.folders, all, groups, documentFonts }
}

interface ExportSet {
  folders: ProjectFolder[]
  documentFonts: DocFont[]
  all: FolderContents
  groups: Map<string, FolderContents>
}
export function directoryJson({ folders, all, documentFonts }: ExportSet): string {
  if (!folders.length && !all.docs.length) {
    if (!all.phrases.length) return sentencesToJson(all.sentences)
    if (!all.sentences.length) return phrasesToJson(all.phrases)
  }
  return JSON.stringify(
    {
      format: 'qonlang-directory',
      version: 1,
      folders,
      ...all,
      ...(documentFonts.length ? { documentFonts } : {})
    },
    null,
    2
  )
}

// 前缀序号保证大小写、重名或设备名不会碰撞。目录层级单独写入索引，不把任意深树拼成磁盘路径。
function component(index: number, title: string): string {
  const clean = [
    ...title
      .normalize('NFC')
      .replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')
      .trim()
  ]
    .slice(0, 40)
    .join('')
    .replace(/[. ]+$/g, '')
  return String(index + 1).padStart(3, '0') + '-' + (clean || 'untitled')
}
function csv(rows: string[][]): string {
  // 表格软件不应把用户正文解释成公式。无损原文另存于同目录的 JSON。
  return (
    '\ufeff' +
    toCsv(
      rows.map((row) => row.map((cell) => (/^[\s\p{Cc}]*[=@+-]/u.test(cell) ? "'" + cell : cell)))
    )
  )
}

export function directoryFiles(
  project: Project,
  selection: ExportSet,
  root: string,
  missing: string,
  languageId?: string | null
): Record<string, string> {
  if (!/^Qonlang-[a-z0-9-]+$/i.test(root)) throw Error('Invalid export root')
  const files: Record<string, string> = {}
  const directories = selection.folders.map((folder, i) => ({
    ...folder,
    path: component(i, folder.name)
  }))
  const paths = new Map(directories.map((folder) => [folder.id, folder.path + '/']))
  const index: { kind: string; id: string; path: string }[] = []
  for (const [id, { sentences, phrases, docs }] of selection.groups) {
    const dir = paths.get(id) ?? ''
    const prefix = root + '/' + dir
    const langs = project.settings.glossLanguages
    if (sentences.length) {
      files[prefix + 'corpus.json'] = sentencesToJson(sentences)
      files[prefix + 'corpus.csv'] = csv(sentencesToRows(project, sentences, langs))
      index.push(
        ...sentences.map((row) => ({ kind: 'sentence', id: row.id, path: dir + 'corpus.json' }))
      )
    }
    if (phrases.length) {
      files[prefix + 'phrasebook.json'] = phrasesToJson(phrases)
      files[prefix + 'phrasebook.csv'] = csv(phrasesToRows(phrases, langs))
      index.push(
        ...phrases.map((row) => ({ kind: 'phrase', id: row.id, path: dir + 'phrasebook.json' }))
      )
    }
    for (const [i, doc] of docs.entries()) {
      const embed = createDocEmbedResolver(project, doc.languageId ?? languageId)
      const base = component(i, doc.title)
      files[prefix + base + '.html'] = documentHtmlPage(
        doc,
        {
          scripts: { project, languageId: doc.languageId ?? languageId ?? null },
          resolve: (inner, existingBody) => {
            const token = parseDocEmbed(inner)
            if (token) return embed(token, existingBody) ?? { text: missing }
            const { ref, hit } = docLink(project, inner, doc.languageId ?? languageId)
            return {
              text: ref.name + (ref.sub ? ' › ' + ref.sub : ''),
              target: hit ? { kind: hit.kind, id: hit.id, sub: hit.sub } : undefined
            }
          }
        },
        project.settings.readingLineHeight,
        project.settings.documentFonts
      )
      if (doc.format === 'latex') files[prefix + base + '.tex'] = doc.markdown
      if (documentFormat(doc) === 'markdown') {
        files[prefix + base + '.md'] = doc.markdown
        if (doc.css?.trim()) files[prefix + base + '.css'] = doc.css
      }
      index.push({ kind: 'doc', id: doc.id, path: dir + base + '.html' })
    }
  }
  files[root + '/index.json'] = JSON.stringify(
    { format: 'qonlang-directory-files', version: 1, folders: directories, records: index },
    null,
    2
  )
  return files
}
