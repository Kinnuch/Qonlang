import { describe, expect, it } from 'vitest'
import { createLanguage, createScript } from '$lib/core/factory'
import { parseFont } from '$lib/script/fontParse'
import { glyphCategorizer } from '$lib/script/categorize'
import { applyFontImportMerges, planFontImport, resolveFontGlyphId } from '$lib/script/fontImport'
import { glyphValues } from '$lib/script/glyphValues'
import { renderScript } from '$lib/script/render'
import { writeTtf } from '$lib/script/fontWriter'
import { layoutFont } from './fixtures/layoutFont'

function legacy() {
  const font = layoutFont(),
    parsed = parseFont(font),
    script = createScript('Old imported font'),
    language = createLanguage({ name: 'Public' })
  const category = glyphCategorizer(language, script)
  script.glyphs = parsed.glyphs
    .filter((g) => g.codepoint > 32 && !(g.codepoint >= 127 && g.codepoint <= 160))
    .map((g, i) => {
      const value = /^[A-Za-z0-9]$/.test(g.char) ? g.char : ''
      return {
        id: 'old-' + i,
        char: g.char,
        name: g.name,
        value,
        category: category({ char: g.char, value }),
        notes: ''
      }
    })
  const options = { sameSourceBytes: true, category }
  return {
    font,
    parsed,
    script,
    language,
    options,
    plan: () => planFontImport(parsed, script, 'same-font', [], options)
  }
}
describe('明确重导时安全清理旧默认 Unicode 别名卡', () => {
  it.each(['', ' \n  ', '; old comment\n ; another comment', '; comment\n@glyphs\n; after'])(
    '空串/纯注释规则 %j 与默认自动映射等价',
    (rules) => {
      const { script, language, parsed, plan } = legacy()
      script.rules = rules
      const gid = new Map(parsed.glyphs.map((g) => [g.char, g.glyphIndex]))
      const before = [...renderScript(language, script, 'A a f i b')].map((char) => gid.get(char))
      const preview = plan()
      expect(preview.mergeCount).toBe(1)
      applyFontImportMerges(script, preview)
      expect([...renderScript(language, script, 'A a f i b')].map((char) => gid.get(char))).toEqual(
        before
      )
    }
  )
  it('不在打开项目时自动变化；确认前只预览，保留代表对象ID并合并读音/别名', () => {
    const { script, plan } = legacy(),
      before = JSON.stringify(script),
      a = script.glyphs.find((g) => g.char === 'A')!,
      lower = script.glyphs.find((g) => g.char === 'a')!
    const preview = plan()
    expect(preview.mergeCount).toBe(1)
    expect(JSON.stringify(script)).toBe(before)
    const remap = applyFontImportMerges(script, preview)!
    expect(remap.get(lower.id)).toBe(a.id)
    expect(script.glyphs.find((g) => g.id === a.id)).toBe(a)
    expect(glyphValues(a)).toEqual(['A', 'a'])
    expect(a.fontSource).toMatchObject({
      glyphIndex: 3,
      codepoints: [65, 97],
      legacyIds: [lower.id]
    })
    expect(resolveFontGlyphId(script, lower.id)).toBe(a.id)
    expect(script.glyphs.find((g) => g.char === 'b')).toBeDefined()
  })
  it('恰一条改名或带额外元数据时优先保留，原对象及元数据不重建', () => {
    const { script, plan } = legacy(),
      custom = script.glyphs.find((g) => g.char === 'a')!
    custom.name = 'User name'
    const metadata = { keep: 'custom data' }
    Object.assign(custom, { userMetadata: metadata })
    const preview = plan()
    expect(preview.merges[0].keepId).toBe(custom.id)
    applyFontImportMerges(script, preview)
    expect(script.glyphs.find((g) => g.id === custom.id)).toBe(custom)
    expect((custom as unknown as { userMetadata: unknown }).userMetadata).toBe(metadata)
    expect(custom.name).toBe('User name')
  })
  it('单条自定义读音保留原字符串，只迁移删除行原本已有的读音', () => {
    const { script, plan } = legacy(),
      custom = script.glyphs.find((g) => g.char === 'a')!
    custom.value = 'custom/second'
    applyFontImportMerges(script, plan())
    expect(custom.value).toBe('custom/second, A')
    expect(glyphValues(custom)).not.toContain('a')
  })
  it('手绘或两个用户编辑、来源不同、同字符人工复制等情况保持原行', () => {
    for (const change of ['drawing', 'two-edits', 'same-char'] as const) {
      const { script, plan } = legacy(),
        a = script.glyphs.find((g) => g.char === 'A')!,
        lower = script.glyphs.find((g) => g.char === 'a')!
      if (change === 'drawing')
        a.drawing = {
          strokes: [
            {
              points: [
                [0, 0],
                [100, 100]
              ],
              width: 20
            }
          ],
          advance: 500
        }
      else if (change === 'two-edits') {
        a.name = 'custom'
        lower.value = 'edited'
      } else lower.char = 'A'
      const before = JSON.stringify(script)
      expect(plan().mergeCount).toBe(0)
      applyFontImportMerges(script, plan())
      expect(JSON.stringify(script)).toBe(before)
    }
    const { script, parsed, options } = legacy()
    expect(
      planFontImport(parsed, script, 'different', [], { ...options, sameSourceBytes: false })
        .mergeCount
    ).toBe(0)
  })
  it('有其他映射抢用读音，或有自定义后续规则/音节拼合，不能证明等价便不合并', () => {
    const conflict = legacy()
    conflict.script.glyphs.find((g) => g.char === 'b')!.value = 'a'
    expect(conflict.plan().mergeCount).toBe(0)
    const rules = legacy()
    rules.script.rules = '@glyphs\na > b'
    expect(rules.plan().mergeCount).toBe(0)
    const packed = legacy()
    packed.script.packing = { enabled: true } as NonNullable<typeof packed.script.packing>
    expect(packed.plan().mergeCount).toBe(0)
  })
  it('原本空读音的PUA重复不参与任何映射，复杂规则下也可安全清理', () => {
    const font = writeTtf({
        familyName: 'Blank aliases',
        ascender: 800,
        descender: -200,
        glyphs: [{ codepoints: [0xe001, 0xe002], advance: 600, contours: [] }]
      }),
      script = createScript('Old PUA aliases'),
      language = createLanguage({ name: 'Public' })
    script.rules = 'q > z\n@glyphs'
    script.glyphs = ['\ue001', '\ue002'].map((char, i) => ({
      id: 'pua-' + i,
      char,
      value: '',
      name: '',
      category: 'glyph',
      notes: ''
    }))
    const before = renderScript(language, script, 'q'),
      preview = planFontImport(parseFont(font), script, 'same', [], {
        sameSourceBytes: true,
        category: () => 'glyph'
      })
    expect(preview.mergeCount).toBe(1)
    applyFontImportMerges(script, preview)
    expect(renderScript(language, script, 'q')).toBe(before)
  })
  it('引用的ID得到保护；额外元数据指向另一行时不猜测改写', () => {
    const { script, parsed, options } = legacy(),
      a = script.glyphs.find((g) => g.char === 'A')!,
      lower = script.glyphs.find((g) => g.char === 'a')!
    const preview = planFontImport(parsed, script, 'same', [], {
      ...options,
      protectedIds: new Set([lower.id])
    })
    expect(preview.merges[0].keepId).toBe(lower.id)
    applyFontImportMerges(script, preview)
    expect(resolveFontGlyphId(script, a.id)).toBe(lower.id)
    const other = legacy(),
      ref = other.script.glyphs.find((g) => g.char === 'a')!,
      target = other.script.glyphs.find((g) => g.char === 'A')!
    Object.assign(ref, { userMetadata: { targetGlyphId: target.id } })
    expect(other.plan().mergeCount).toBe(0)
  })
  it('预览后任一行被编辑则整批拒绝，不部分清理', () => {
    const { script, plan } = legacy(),
      preview = plan()
    script.glyphs.find((g) => g.char === 'a')!.name = 'Changed after preview'
    const before = JSON.stringify(script)
    expect(applyFontImportMerges(script, preview)).toBeNull()
    expect(JSON.stringify(script)).toBe(before)
  })
})
