import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createScript, createProject } from '$lib/core/factory'
import { parseProject, serializeProject } from '$lib/core/serialize'
import { planFontImport } from '$lib/script/fontImport'
import { parseFont } from '$lib/script/fontParse'
import {
  readFontKerning,
  applyFontKerning,
  fontWithRemainingKerning
} from '$lib/script/fontKerning'
import {
  addKerningGroup,
  setGlyphKerningGroup,
  scriptClusterGap,
  writeKerningRule
} from '$lib/script/spacing'
import { scriptTextHtml } from '$lib/script/glyphMarks'
import { unpackWoff, validateWoff2 } from '$lib/script/woff'
import { sfntTables } from '$lib/script/fontPatch'
import { assembleSfnt, Bytes } from '$lib/script/fontWriter'
function fixture(extension = 'ttf'): ArrayBuffer {
  return Uint8Array.from(
    readFileSync(new URL('./fixtures/kerning-groups.' + extension, import.meta.url))
  ).buffer
}
function prepare(data: ArrayBuffer) {
  const parsed = parseFont(data),
    script = createScript('Kern QA')
  const plan = planFontImport(parsed, script, 'synthetic')
  script.glyphs = plan.glyphs.map((g) => ({
    id: g.char,
    char: g.char,
    value: g.value,
    name: g.name,
    notes: '',
    category: 'glyph',
    fontSource: g.fontSource
  }))
  return { plan: readFontKerning(data, plan.glyphs, 'synthetic'), script }
}
describe('字偶群组和离线字体导入', () => {
  it('读取真实 GPOS 的类、方向与显式字对例外，相同字体重复导入保留本地调整', () => {
    const { plan, script } = prepare(fixture())
    expect(plan.status).toBe('ready')
    applyFontKerning(script, plan)
    const g = (c: string) => script.glyphs.find((g) => g.char === c)!
    expect(g('A').kerningGroups?.first).toBeTruthy()
    expect(g('A').kerningGroups?.first).toBe(g('Á').kerningGroups?.first)
    expect(g('A').kerningGroups?.first).not.toBe(g('A').kerningGroups?.second)
    expect(scriptClusterGap(script, 'Á', 'V')).toBeCloseTo(-0.1)
    expect(scriptClusterGap(script, 'A', 'W')).toBeCloseTo(-0.1)
    expect(scriptClusterGap(script, 'A', 'V')).toBeCloseTo(-0.15)
    expect(scriptClusterGap(script, 'V', 'A')).toBeCloseTo(-0.05)
    writeKerningRule(script, { left: 'A', right: 'V', adjustment: 0 })
    applyFontKerning(script, plan)
    expect(scriptClusterGap(script, 'A', 'V')).toBe(0)
    expect(scriptTextHtml(script, 'AVA')).toContain('font-kerning:none')
    const project = createProject({
      name: 'QA',
      template: 'blank',
      appVersion: '1.2.3',
      uiLocale: 'en'
    })
    project.languages[0].scripts = [script]
    const reopened = parseProject(serializeProject(project)).languages[0].scripts[0]
    expect(scriptClusterGap(reopened, 'Á', 'V')).toBeCloseTo(-0.1)
    expect(scriptClusterGap(reopened, 'A', 'V')).toBe(0)
  })
  it('同一群组可一次赋给双方，字符规则、混合规则和移除按层级回退', () => {
    const { script } = prepare(fixture())
    const group = addKerningGroup(script, 'Tall')!,
      right = addKerningGroup(script, 'Round')!
    for (const g of script.glyphs)
      setGlyphKerningGroup(script, g, 'both', ['A', 'Á'].includes(g.char) ? group : right)
    expect(script.glyphs.find((g) => g.char === 'A')?.kerningGroups).toEqual({
      first: group,
      second: group
    })
    writeKerningRule(script, {
      left: group,
      right,
      leftGroup: true,
      rightGroup: true,
      adjustment: -0.1
    })
    writeKerningRule(script, { left: 'A', right, rightGroup: true, adjustment: -0.08 })
    writeKerningRule(script, { left: group, right: 'V', leftGroup: true, adjustment: -0.06 })
    expect(scriptClusterGap(script, 'A', 'V')).toBe(-0.08)
    expect(scriptClusterGap(script, 'Á', 'V')).toBe(-0.06)
    expect(scriptClusterGap(script, 'Á', 'W')).toBe(-0.1)
    const rule = { left: 'A', right: 'V', adjustment: 0 }
    writeKerningRule(script, rule)
    expect(scriptClusterGap(script, 'A', 'V')).toBe(0)
    writeKerningRule(script, rule, true)
    expect(scriptClusterGap(script, 'A', 'V')).toBe(-0.08)
  })
  it('WOFF1解码相同类；WOFF2格式按解压前上限拒绝无效字体', async () => {
    const { script, plan } = prepare(await unpackWoff(fixture('woff')))
    expect(plan.status).toBe('ready')
    applyFontKerning(script, plan)
    expect(scriptClusterGap(script, 'Á', 'V')).toBeCloseTo(-0.1)
    expect(() => validateWoff2(fixture('woff2'))).not.toThrow()
    const bad = fixture('woff2')
    new DataView(bad).setUint32(16, 0xffffffff)
    expect(() => validateWoff2(bad)).toThrow()
  })
  it('混合 GPOS 只移除可编辑的 kern 引用，复杂定位及原始字体完整保留', () => {
    const data = Uint8Array.from(
      readFileSync(new URL('./fixtures/kerning-mixed.ttf', import.meta.url))
    ).buffer
    const original = Uint8Array.from(new Uint8Array(data))
    const { plan, script } = prepare(data)
    expect(plan.status).toBe('ready')
    expect(plan.convertedLookups).toEqual([0])
    applyFontKerning(script, plan)
    expect(scriptClusterGap(script, 'A', 'V')).toBe(-0.1)
    expect(scriptTextHtml(script, 'AV')).not.toContain('font-kerning:none')
    const display = fontWithRemainingKerning(data, plan.convertedLookups!)
    expect(new Uint8Array(data)).toEqual(original)
    const before = sfntTables(data)!.get('GPOS')!,
      after = sfntTables(display)!.get('GPOS')!
    const table = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
    // 两个 lookup 的内容（包括第二个调整 X 位置的 lookup）没有被改写。
    const featureList = table(before).getUint16(6)
    const feature = featureList + table(before).getUint16(featureList + 6)
    expect(after.slice(0, feature + 2)).toEqual(before.slice(0, feature + 2))
    expect(after.slice(feature + 6)).toEqual(before.slice(feature + 6))
    expect(table(before).getUint16(feature + 2)).toBe(2)
    expect(table(after).getUint16(feature + 2)).toBe(1)
    expect(table(after).getUint16(feature + 4)).toBe(1)
  })
  it('无法表示的字体保留原生行为；替换字体时已有手工群组和群组覆盖值不被重置', () => {
    const { script, plan } = prepare(fixture())
    applyFontKerning(script, plan)
    writeKerningRule(script, { left: 'A', right: 'V', adjustment: -0.02 })
    const personal = addKerningGroup(script, 'My group')!
    setGlyphKerningGroup(
      script,
      script.glyphs.find((g) => g.char === 'T')!,
      'both',
      personal
    )
    const file = planFontImport(parseFont(fixture()), script, 'another')
    const another = readFontKerning(fixture(), file.glyphs, 'another')
    applyFontKerning(script, another)
    expect(scriptClusterGap(script, 'A', 'V')).toBe(-0.02)
    expect(script.glyphs.find((g) => g.char === 'T')!.kerningGroups?.first).toBe(personal)
    applyFontKerning(script, { ...another, status: 'unsupported' })
    expect(script.importedKerning).toBeUndefined()
    expect(script.projectKerningLookups).toBeUndefined()
  })
  it('只有显式 kern 字对的字体不虚构群组；未提供字距表时返回空结果', () => {
    const tables = sfntTables(fixture())!
    tables.delete('GPOS')
    expect(prepare(assembleSfnt(0x10000, [...tables])).plan.status).toBe('none')
    const kern = new Bytes()
      .u16(0)
      .u16(1)
      .u16(0)
      .u16(20)
      .u16(1)
      .u16(1)
      .u16(6)
      .u16(0)
      .u16(0)
      .u16(1)
      .u16(3)
      .i16(-75)
      .out()
    tables.set('kern', kern)
    const { script, plan } = prepare(assembleSfnt(0x10000, [...tables]))
    expect(plan.groups).toEqual([])
    applyFontKerning(script, plan)
    expect(scriptClusterGap(script, 'A', 'V')).toBeCloseTo(-0.075)
  })
})
