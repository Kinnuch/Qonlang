import { mdToHtml } from './markdown'

/** 同一套标题锚点和文本渲染同时用于应用手册与网页文案台。 */
export function ruleGuideHtml(source: string): string {
  return mdToHtml(source, { headingPrefix: 'syntax-' })
}
