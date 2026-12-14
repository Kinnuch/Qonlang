import { parseQuery, type QueryTerm, type SearchField } from './query'
import { SEARCH_FIELDS } from './searchFields'

export interface VisibleSearch {
  data: string
  headings: QueryTerm[]
  headers: QueryTerm[]
}

/** 界面标题和表头是单独的高亮范围，不参与词条、文档等数据的筛选。 */
export function visibleSearch(raw: string, section: string): VisibleSearch {
  const result: VisibleSearch = { data: raw, headings: [], headers: [] }
  if (!/[=＝]/.test(raw)) return result
  const headingAliases = ['界面标题', '介面標題', 'heading']
  // 文档的 title= / 标题= 始终用于检索文档自身。
  if (section !== 'docs') headingAliases.push('标题', '標題', 'title')
  const scopes: SearchField[] = [
    { key: 'ui-title', aliases: headingAliases },
    { key: 'header', aliases: ['表头', '表頭', 'column-header'] }
  ]
  const terms = parseQuery(raw, [...(SEARCH_FIELDS[section] ?? []), ...scopes]).terms
  const records: string[] = []
  for (const term of terms) {
    if (term.field === 'ui-title') result.headings.push(term)
    else if (term.field === 'header') result.headers.push(term)
    else records.push(term.raw)
  }
  if (result.headings.length || result.headers.length) result.data = records.join(' ')
  return result
}
