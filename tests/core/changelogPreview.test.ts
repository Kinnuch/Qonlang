import { describe, expect, it } from 'vitest'
import { recentChangelog, fullChangelogUrl } from '$lib/core/changelogPreview'
const text = (n: number) =>
  '# Changelog\n\n' +
  Array.from({ length: n }, (_, i) => `## 1.${n - i}.0 · date\n\n- note ${i}\n\n`).join('')
describe('首页更新日志长度', () => {
  it.each([0, 10, 11])('%i版只展示最多10个真实版本', (n) => {
    const result = recentChangelog(text(n))
    expect(result.total).toBe(n)
    expect(result.hidden).toBe(Math.max(0, n - 10))
    expect((result.markdown.match(/^## /gm) ?? []).length).toBe(Math.min(n, 10))
  })
  it('beta/rc/构建后缀各按实际段计数，不把子标题或正文版本号当新版本', () => {
    const value =
      '# Log\n## 1.2.0-beta.3 · unreleased\n### details 1.0.0\n## 1.1.3-rc.1 · date\n## 1.1.2+build.7 · date\n## Notes\n'
    expect(recentChangelog(value, 2)).toEqual({
      markdown: value.slice(0, value.indexOf('## 1.1.2+')),
      total: 3,
      hidden: 1
    })
  })
  it('中英文完整日志链接对应真实文件', () => {
    expect(fullChangelogUrl('zh-Hant')).toMatch(/\/CHANGELOG.md$/)
    expect(fullChangelogUrl('ar')).toMatch(/\/CHANGELOG.en.md$/)
  })
})
