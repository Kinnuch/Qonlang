/** 仅按真正的二级版本标题截取，版本号后缀和原有顺序原样保留。 */
export function recentChangelog(
  text: string,
  limit = 10
): { markdown: string; total: number; hidden: number } {
  const matches: { index: number }[] = []
  let offset = 0,
    fence = ''
  for (const line of text.split(/(?<=\n)/)) {
    const plain = line.replace(/[\r\n]+$/, ''),
      marker = /^\s*(`{3,}|~{3,})/.exec(plain)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = ''
    } else if (!fence && /^##[ \t]+v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?(?:[ \t].*)?$/.test(plain))
      matches.push({ index: offset })
    offset += line.length
  }
  const count = Math.max(0, Math.floor(Number.isFinite(limit) ? limit : 10))
  const end = matches[count]?.index ?? text.length
  return {
    markdown: matches.length ? text.slice(0, count ? end : matches[0].index) : text,
    total: matches.length,
    hidden: Math.max(0, matches.length - count)
  }
}

export function fullChangelogUrl(locale: string): string {
  return (
    'https://github.com/Kinnuch/Qonlang/blob/main/' +
    (locale.startsWith('zh') ? 'CHANGELOG.md' : 'CHANGELOG.en.md')
  )
}
