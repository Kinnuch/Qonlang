import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseProject } from '$lib/core/serialize'
import { WordResolver } from '$lib/engine/gloss/resolve'
import { localizeExampleDocs, type ExampleDocsEn } from '$lib/core/exampleDocs'
import { HOVER_HEADING_ZH, HOVER_HEADING_EN } from '../../scripts/exampleHoverHints'
const dir = join(__dirname, '../../examples')
const load = (name: string) => parseProject(readFileSync(join(dir, name + '.laim.json'), 'utf8'))
describe('public component hover walkthrough', () => {
  it('points at two actual resolvable components in the existing Aelith sentence', () => {
    const p = load('Aelith'),
      s = p.sentences.find((s) => s.text === 'ilenkasoda jatdu')!,
      token = s.tokens.find((t) => t.surface === 'ilenkasoda')!
    expect(s.id).toBe('9bf7eae4-62bb-4a52-bcc5-c92f74ca0158')
    expect(s.folderId ?? '').toBe('')
    const parts = new WordResolver(p, s.languageId).hoverParts(token)
    expect(parts.map((part) => part.label)).toEqual(['ilen', 'kasoda'])
    expect(parts.every((part) => part.lexemeId && !part.missing)).toBe(true)
    expect(s.notes).toContain('悬浮成分练习')
    expect(s.notes).toContain('两秒')
  })
  it('uses the existing Tsahun word card without inventing a segmented analysis', () => {
    const p = load('Tsahun'),
      s = p.sentences.find((s) => s.text === 'ngo21 kwe51 ta33 sip51')!,
      tk = s.tokens.find((t) => t.surface === 'kwe51')!
    const resolver = new WordResolver(p, s.languageId)
    expect(s.folderId).toBe('example-excerpts')
    expect(resolver.candidatesOf(tk, s)).toHaveLength(1)
    expect(resolver.hoverParts(tk)).toEqual([])
    expect(s.notes).toContain('固定整张词卡')
    expect(s.notes).toContain('Aelith')
  })
  it.each([
    ['Aelith', 'aelith'],
    ['Tsahun', 'tsahun']
  ])('%s retains its About ID when opening the English walkthrough', (name, key) => {
    const p = load(name),
      about = p.docs.find((d) => d.title === '关于这个示例')!,
      id = about.id
    expect(about.markdown).toContain(HOVER_HEADING_ZH)
    const english = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
    localizeExampleDocs(p, key, english, 'en')
    expect(p.docs.find((d) => d.id === id)?.markdown).toContain(HOVER_HEADING_EN)
    expect(p.docs.find((d) => d.id === id)?.markdown).toContain('ilenkasoda jatdu')
  })
})
