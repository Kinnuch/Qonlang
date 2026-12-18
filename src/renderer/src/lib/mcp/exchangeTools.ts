/** MCP 仅交换调用方提供的文本。文件选择、路径、网络和项目设置均不在这里处理。 */
import type { McpToolDef } from './tools'
import {
  type Target,
  targetField,
  languageField,
  languageOf,
  targets,
  choice,
  integer,
  page,
  pageFields,
  schema
} from './exchangeCommon'
import { toCsv } from '$lib/core/csv'
import { dictionaryHtml, dictionaryMarkdown } from '$lib/export/dictionary'
import { lexemesToRows, morphemesToRows } from '$lib/importers/csvImport'
import {
  phrasesToJson,
  phrasesToRows,
  sentencesToJson,
  sentencesToRows,
  sentencesToText
} from '$lib/importers/corpusIO'
import { importTools } from './exchangeImport'
import { inspectionTools } from './exchangeInspect'

const formats = ['csv', 'tsv', 'lines', 'json', 'markdown', 'html', 'leipzig', 'latex'] as const
type Format = (typeof formats)[number]
const validFormats: Record<Target, readonly Format[]> = {
  lexemes: ['csv', 'tsv', 'lines', 'markdown', 'html'],
  morphemes: ['csv', 'tsv', 'lines'],
  sentences: formats,
  phrasebook: ['csv', 'tsv', 'lines', 'json'],
  docs: ['json']
}

function exportTool(): McpToolDef {
  return {
    name: 'export_data',
    description:
      '按语言分批导出文本，不写文件。每批是独立文件，先按 nextStart 拼好本批，再用 nextOffset 取下一批。记录顺序与工程一致，词典在每批内按字母表排序。',
    inputSchema: schema(
      {
        target: targetField,
        languageId: languageField,
        format: {
          type: 'string',
          enum: formats,
          description:
            '词条、语素、例句、短语均可用 csv、tsv、lines。词条和例句可用 markdown、html。例句还可用 latex、leipzig。例句、短语、文档可用 json，文档仅支持 json。'
        },
        ids: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 500,
          minItems: 1,
          description: '只导出指定的记录 id，最多 500 个，都须属于指定语言。'
        },
        offset: pageFields.offset,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: '每批记录数，默认 100，最多 500。'
        },
        start: {
          type: 'integer',
          minimum: 0,
          description: '本批文本中的 UTF-16 起点，默认 0。接续请用上次返回的 nextStart。'
        },
        length: {
          type: 'integer',
          minimum: 2,
          maximum: 64000,
          description: '本次返回的 UTF-16 长度上限，默认 24000，最多 64000。'
        }
      },
      ['target', 'format']
    ),
    run: (args, ctx) => {
      const p = ctx.project()
      const target = choice(args.target, targets, 'target')
      const format = choice(args.format, validFormats[target], 'format')
      const lang = languageOf(p, ctx, args)
      const langs = p.settings.glossLanguages
      const ids = args.ids
      if (
        ids !== undefined &&
        (!Array.isArray(ids) ||
          !ids.length ||
          ids.length > 500 ||
          ids.some((id) => typeof id !== 'string' || !id.trim()))
      )
        throw new Error('ids 应为 1 到 500 个记录 id。')
      const wanted = ids ? new Set<string>(ids) : null
      const selected = (p[target] as { id: string; languageId: string | null }[]).filter(
        (x) => x.languageId === lang.id && (!wanted || wanted.has(x.id))
      )
      if (wanted && selected.length !== wanted.size)
        throw new Error('部分记录不在指定语言中，请核对 ids。')
      const { items, total, offset, nextOffset } = page(selected, args, 500, 100)
      const batch = new Set(items.map((x) => x.id))
      const take = <T extends { id: string }>(rows: T[]): T[] =>
        rows.filter((row) => batch.has(row.id))
      const table = (rows: string[][]): string => toCsv(rows, format === 'tsv' ? '\t' : ',')
      let data: string
      switch (target) {
        case 'lexemes': {
          const lexemes = take(p.lexemes)
          if (format === 'lines') data = lexemes.map((x) => x.lemma).join('\n')
          else if (format === 'html' || format === 'markdown') {
            const render = format === 'html' ? dictionaryHtml : dictionaryMarkdown
            data = render({ ...p, lexemes }, lang, {
              title: lang.name,
              glossLangs: langs,
              includeForms: true,
              includeEtymology: false,
              includeScript: true,
              includeNotes: false,
              groupByInitial: true
            })
          } else data = table(lexemesToRows(p, lexemes, langs))
          break
        }
        case 'morphemes': {
          const rows = take(p.morphemes)
          data =
            format === 'lines'
              ? rows.map((x) => x.form).join('\n')
              : table(morphemesToRows(rows, langs, p.posList))
          break
        }
        case 'sentences': {
          const rows = take(p.sentences)
          if (format === 'json') data = sentencesToJson(rows)
          else if (format === 'lines') data = rows.map((x) => x.text).join('\n')
          else if (format === 'csv' || format === 'tsv')
            data = table(sentencesToRows(p, rows, langs))
          else data = sentencesToText(p, rows, format)
          break
        }
        case 'phrasebook': {
          const rows = take(p.phrasebook)
          data =
            format === 'json'
              ? phrasesToJson(rows)
              : format === 'lines'
                ? rows.map((x) => x.text).join('\n')
                : table(phrasesToRows(rows, langs))
          break
        }
        case 'docs':
          // 不带导入来源路径、字体或工程里的其它元数据。
          data = JSON.stringify(
            take(p.docs).map((doc, i) => ({
              name:
                offset +
                i +
                1 +
                '-' +
                (doc.title.replace(/[^\p{L}\p{N}_. -]/gu, '_').slice(0, 140) || 'document') +
                (doc.format === 'latex' ? '.tex' : doc.format === 'html' ? '.html' : '.md'),
              content: doc.markdown
            }))
          )
      }
      const start = integer(args.start, 0, 0, data.length, 'start')
      const length = integer(args.length, 24000, 2, 64000, 'length')
      const splitsPair = (at: number): boolean =>
        /[\uD800-\uDBFF]/.test(data.charAt(at - 1)) && /[\uDC00-\uDFFF]/.test(data.charAt(at))
      if (splitsPair(start)) throw new Error('起点位于一个字符的中间，请使用上次返回的 nextStart。')
      let end = Math.min(data.length, start + length)
      if (splitsPair(end)) end--
      return {
        target,
        format,
        languageId: lang.id,
        total,
        offset,
        count: items.length,
        nextOffset,
        start,
        totalLength: data.length,
        nextStart: end < data.length ? end : null,
        text: data.slice(start, end)
      }
    }
  }
}

export function exchangeTools(): McpToolDef[] {
  return [...importTools(), exportTool(), ...inspectionTools()]
}
