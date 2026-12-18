import { describe, it, expect } from 'vitest'
import { createProject, createLanguage } from '$lib/core/factory'
import { createEmbeddedRecord, type EmbedDraft } from '$lib/core/docEmbedCreation'
import { createDocEmbedResolver, parseDocEmbed, EMBED_KINDS } from '$lib/core/docEmbeds'
import { serializeProject, parseProject } from '$lib/core/serialize'
import type { Project } from '$lib/core/model'

function fixture() {
  const p = createProject({ name: 'embed', template: 'blank', uiLocale: 'zh', appVersion: '1.4.0' })
  p.languages = [
    createLanguage({ name: 'One', id: 'one' }),
    createLanguage({ name: 'Two', id: 'two' })
  ]
  p.folders = [{ id: 'notes', name: 'Notes' }]
  return p
}
function put(project: Project, options: EmbedDraft) {
  const result = createEmbeddedRecord(project, options)
  if (!('token' in result)) throw Error(result.error)
  const ref = parseDocEmbed(result.token.slice(2, -2))
  if (!ref) throw Error('missing reference')
  return ref
}
describe('从嵌入内容搜索中新建', () => {
  it.each(EMBED_KINDS)('%s 创建后立刻可解析，重开仍指向同一 ID', (kind) => {
    const p = fixture(),
      label = 'unique-' + kind
    const ref = put(p, {
      kind,
      text: label,
      languageId: 'two',
      localized: { en: 'sample' },
      rules: 'a > b',
      format: 'latex'
    })
    expect(ref.kind).toBe(kind)
    expect(ref.id).not.toBe(label)
    for (const project of [p, parseProject(serializeProject(p))]) {
      const link = createDocEmbedResolver(project, 'two')(ref)
      expect(link?.target).toMatchObject({ id: ref.id, kind })
      expect(link?.text).toBe(label)
    }
    if (kind === 'doc') expect(p.docs[0].format).toBe('latex')
    if (kind === 'script') expect(p.languages[1].scripts[0].id).toBe(ref.id)
    if (kind === 'orthography') expect(p.languages[1].orthographies[1].isPrimary).toBe(false)
  })
  it('保留词类、多语释义和手填 IPA，同形词不用名字来定位', () => {
    const p = fixture()
    const pos = 'test-pos'
    p.posList.push({ id: pos, name: { en: 'Test' }, abbr: 'n', paradigmId: null })
    const a = put(p, { kind: 'lexeme', languageId: 'one', text: 'ab' })
    const b = put(p, {
      kind: 'lexeme',
      languageId: 'two',
      text: ' ab ',
      posId: pos,
      localized: { zh: '释义', en: 'meaning', fr: ' ' },
      ipa: 'ə'
    })
    const item = p.lexemes.find((x) => x.id === b.id)!
    expect(item.languageId).toBe('two')
    expect(item.senses[0].definition).toEqual({ zh: '释义', en: 'meaning' })
    expect(item.posId).toBe(pos)
    expect(item.pronunciations[p.languages[1].orthographies[0].id]).toEqual({
      ipa: 'ə',
      irregular: true
    })
    item.lemma = 'changed'
    const resolve = createDocEmbedResolver(p, 'one')
    expect(resolve(a)?.text).toBe('ab')
    expect(resolve(b)?.text).toBe('changed')
  })
  it.each(['sentence', 'phrase'] as const)('%s 在所选目录和语言内创建并进行分词', (kind) => {
    const p = fixture()
    const ref = put(p, {
      kind,
      languageId: 'two',
      folderId: 'notes',
      text: 'a b',
      localized: { zh: 'demo' },
      source: 's',
      category: 'c'
    })
    const item = kind === 'sentence' ? p.sentences[0] : p.phrasebook[0]
    expect(item).toMatchObject({
      id: ref.id,
      languageId: 'two',
      folderId: 'notes',
      translation: { zh: 'demo' }
    })
    expect(item.tokens?.length).toBeGreaterThan(0)
    if (kind === 'sentence') expect(p.sentences[0].source).toBe('s')
    else expect(p.phrasebook[0].category).toBe('c')
  })
  it('音位推断特征且拒绝同形重复，语素保留双段与缩写', () => {
    const p = fixture()
    put(p, { kind: 'phoneme', languageId: 'one', text: 'dʱ', customName: 'test' })
    expect(p.languages[0].phonemes[0]).toMatchObject({
      features: { aspirated: 'yes' },
      customName: 'test'
    })
    put(p, { kind: 'phoneme', languageId: 'one', text: 'g' })
    expect(createEmbeddedRecord(p, { kind: 'phoneme', languageId: 'one', text: 'ɡ' })).toEqual({
      error: 'duplicate'
    })
    expect(p.languages[0].phonemes).toHaveLength(2)
    put(p, {
      kind: 'morpheme',
      languageId: 'one',
      text: 'x',
      morphType: 'circumfix',
      form2: 'y',
      gloss: 'TEST',
      localized: { en: 'example' }
    })
    expect(p.morphemes[0]).toMatchObject({
      form: 'x',
      form2: 'y',
      type: 'circumfix',
      gloss: 'TEST',
      meaning: { en: 'example' }
    })
  })
  it('只读、空值与过期引用均不产生记录', () => {
    const p = fixture()
    for (const extra of [
      { text: ' ' },
      { posId: 'x' },
      { languageId: 'stale' },
      { folderId: 'stale' }
    ]) {
      const before = serializeProject(p)
      expect(
        createEmbeddedRecord(p, { kind: 'lexeme', languageId: 'one', text: 'demo', ...extra })
      ).toEqual({ error: 'stale' })
      expect(serializeProject(p)).toBe(before)
    }
    p.meta.readOnly = true
    const before = serializeProject(p)
    for (const kind of EMBED_KINDS)
      expect(createEmbeddedRecord(p, { kind, languageId: 'one', text: 'demo' })).toEqual({
        error: 'stale'
      })
    expect(serializeProject(p)).toBe(before)
  })
  it('试算失败的规则不会遗留空规则集', () => {
    const p = fixture(),
      n = p.ruleSets.length
    expect(
      createEmbeddedRecord(p, {
        kind: 'ruleSet',
        text: 'rules',
        languageId: 'one',
        rules: 'a > b',
        word: 'a'.repeat(257)
      })
    ).toEqual({ error: 'noEffect' })
    expect(p.ruleSets).toHaveLength(n)
    const ref = put(p, {
      kind: 'ruleSet',
      text: 'rules',
      languageId: 'one',
      rules: 'a > b',
      word: 'a'
    })
    expect(createDocEmbedResolver(p, 'one')(ref)?.text).toContain('b')
  })
})
