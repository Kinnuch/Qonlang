import { describe, expect, it } from 'vitest'
import { parse } from 'opentype.js'
import { parseFont } from '$lib/script/fontParse'
import { aliasFontGlyphs, fontFingerprint, planFontImport } from '$lib/script/fontImport'
import { buildScriptFontFull, drawingFromFont } from '$lib/script/fontBuild'
import { sfntTables } from '$lib/script/fontPatch'
import { createLanguage, createProject, createScript } from '$lib/core/factory'
import { parseProject, serializeProject } from '$lib/core/serialize'
import type { Glyph } from '$lib/core/model'
import { layoutFont } from './fixtures/layoutFont'
import { assembleSfnt, Bytes, writeTtf } from '$lib/script/fontWriter'

const imported = (plan: ReturnType<typeof planFontImport>): Glyph[] =>
  plan.glyphs.map((g, i) => ({ ...g, id: 'import-' + i, category: 'glyph', notes: '' }))

describe('按字体 GID 导入', () => {
  it('全未编码的字体也能分配可寻址字符；不认识的 cmap 原子拒绝而非丢映射', () => {
    const blank = writeTtf({
      familyName: 'Unencoded',
      ascender: 800,
      descender: -200,
      glyphs: [{ codepoints: [], advance: 600, contours: [] }]
    })
    const plan = planFontImport(parseFont(blank), { glyphs: [] }, 'empty')
    expect(plan.glyphs).toHaveLength(1)
    expect(parse(aliasFontGlyphs(blank, plan.aliases)).charToGlyphIndex(plan.glyphs[0].char)).toBe(
      1
    )
    const tables = sfntTables(layoutFont())!
    tables.set(
      'cmap',
      new Bytes()
        .u16(0)
        .u16(1)
        .u16(3)
        .u16(1)
        .u32(12)
        .u16(6)
        .u16(12)
        .u16(0)
        .u16(65)
        .u16(1)
        .u16(3)
        .out()
    )
    const unsupported = assembleSfnt(0x00010000, [...tables]),
      before = new Uint8Array(unsupported).slice()
    expect(() => aliasFontGlyphs(unsupported, [[0xe000, 4]])).toThrow('Unsupported Unicode cmap')
    expect(new Uint8Array(unsupported)).toEqual(before)
  })
  it('合并 Unicode 别名但保留同轮廓的不同 GID，并列出无编码 liga / alternate', () => {
    const parsed = parseFont(layoutFont())
    expect(parsed.glyphs.filter((g) => g.glyphIndex === 3).map((g) => g.char)).toEqual(['A', 'a'])
    expect(parsed.entries.find((g) => g.glyphIndex === 3)?.codepoints).toEqual([65, 97])
    const plan = planFontImport(parsed, { glyphs: [] }, 'source')
    expect(plan.glyphs).toHaveLength(6)
    expect(plan.aliasCount).toBe(1)
    expect(plan.unencodedCount).toBe(2)
    expect(plan.glyphs.find((g) => g.fontSource.glyphIndex === 3)?.value).toBe('A, a')
    expect(plan.glyphs.filter((g) => [3, 6].includes(g.fontSource.glyphIndex))).toHaveLength(2)
    expect(
      plan.glyphs.filter((g) => g.fontSource.codepoints.length === 0).map((g) => g.name)
    ).toEqual(['f_i', 'a.alt'])
  })
  it('仅补 cmap，保留真实 GSUB 及原 GID，未编码字形可读取、合字仍可触发', () => {
    const original = layoutFont(),
      plan = planFontImport(parseFont(original), { glyphs: [] }, 'source', ['\uf8fe'])
    const aliased = aliasFontGlyphs(original, plan.aliases)
    const font = parse(aliased)
    expect(plan.aliases[0][0]).toBe(0xf8fd)
    for (const [cp, gid] of plan.aliases) {
      expect(font.charToGlyphIndex(String.fromCodePoint(cp))).toBe(gid)
      expect(drawingFromFont(aliased, String.fromCodePoint(cp))?.contours?.length).toBeGreaterThan(
        0
      )
    }
    expect(font.charToGlyphIndex('a')).toBe(font.charToGlyphIndex('A'))
    expect(sfntTables(aliased)?.get('GSUB')).toEqual(sfntTables(original)?.get('GSUB'))
    expect(font.glyphs.length).toBe(parse(original).glyphs.length)
    const shaped = font as unknown as { stringToGlyphs: (text: string) => { index: number }[] }
    expect(shaped.stringToGlyphs('fi').map((g) => g.index)).toEqual([4])
  })
  it('重复导入复用旧字符和 ID，不覆盖名称、转写、笔画或其他记录', () => {
    const original = layoutFont(),
      script = createScript('Fixture')
    const first = planFontImport(parseFont(original), script, 'source')
    script.glyphs = imported(first)
    script.glyphs[0].value = 'custom reading'
    const before = JSON.stringify(script)
    const again = planFontImport(
      parseFont(original),
      script,
      'source',
      script.glyphs.map((g) => g.char)
    )
    expect(again.glyphs.every((g) => g.skip)).toBe(true)
    expect(again.aliases).toEqual(first.aliases)
    expect(JSON.stringify(script)).toBe(before)
    const legacy = {
      glyphs: [
        {
          ...script.glyphs.find((g) => g.fontSource?.glyphIndex === 3)!,
          char: 'a',
          fontSource: undefined
        }
      ]
    }
    expect(
      planFontImport(parseFont(original), legacy, 'source').glyphs.find(
        (g) => g.fontSource.glyphIndex === 3
      )
    ).toMatchObject({ char: 'a', skip: true })
  })
  it('保存重开与 TTF 导出保留私用映射、Unicode 别名、GSUB 和自定义 GID', async () => {
    const original = layoutFont(),
      fingerprint = await fontFingerprint(original)
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/)
    const script = createScript('Fixture'),
      language = createLanguage({ name: 'Fixture' }),
      project = createProject({
        name: 'Public fixture',
        template: 'blank',
        appVersion: '1.1.6-test',
        uiLocale: 'en'
      })
    const plan = planFontImport(parseFont(original), script, fingerprint)
    const aliased = aliasFontGlyphs(original, plan.aliases)
    script.glyphs = imported(plan)
    script.font = {
      family: '',
      fileName: 'public.ttf',
      dataUrl: 'data:font/ttf;base64,' + Buffer.from(aliased).toString('base64')
    }
    language.scripts.push(script)
    project.languages.push(language)
    const restored = parseProject(serializeProject(project)).languages.find(
      (l) => l.id === language.id
    )!.scripts[0]
    expect(restored.glyphs).toEqual(script.glyphs)
    const rebuilt = buildScriptFontFull(restored)
    expect(rebuilt.mode).toBe('patch')
    expect(sfntTables(rebuilt.data)?.get('GSUB')).toEqual(sfntTables(original)?.get('GSUB'))
    for (const [cp, gid] of plan.aliases)
      expect(parse(rebuilt.data).charToGlyphIndex(String.fromCodePoint(cp))).toBe(gid)
    const legacy = createScript('Old project')
    expect(
      parseProject(
        serializeProject({ ...project, languages: [{ ...language, scripts: [legacy] }] })
      ).languages[0].scripts[0].glyphs
    ).toEqual([])
  })
  it('拒绝覆盖已有 cmap 和无效 GID，失败不改原字体', () => {
    const original = layoutFont(),
      before = new Uint8Array(original).slice()
    expect(() => aliasFontGlyphs(original, [[65, 5]])).toThrow()
    expect(() => aliasFontGlyphs(original, [[0xe000, 0]])).toThrow()
    expect(() => aliasFontGlyphs(original, [[0xe000, 99]])).toThrow()
    expect(new Uint8Array(original)).toEqual(before)
  })
})
