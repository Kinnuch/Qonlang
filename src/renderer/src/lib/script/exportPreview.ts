import type { Interlinear } from '$lib/engine/gloss'

/** 只划分已有文本，不重排、转换或重新生成导出的字符与换行。 */
export function scriptPreviewParts(
  text: string,
  rows: Interlinear['scripts']
): {
  scripts: Interlinear['scripts']
  tail: string
} {
  const prefix = rows.map((row) => row.text).join('\n')
  return rows.length && prefix && text.startsWith(prefix + '\n')
    ? { scripts: rows, tail: text.slice(prefix.length + 1) }
    : { scripts: [], tail: text }
}
