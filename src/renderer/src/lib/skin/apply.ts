import { corpusBoldSettings, FONT_VARS, SKIN_EXTRA_VARS, SKIN_VARS, type Skin } from './presets'
import { scriptFontVar } from '$lib/script/fonts'
import {
  FONT_SCALE_VARS,
  FONT_SIZE_SLOTS,
  fontSize,
  fontSizeMap,
  scriptFontScaleVar
} from './fontSizes'

/** 上一次写上去的按文字字体变量，换皮肤时先清掉 */
let scriptVars: string[] = []
const quoteFamily = (v: string): string => (/[,'"]/.test(v) ? v : `"${v.replace(/"/g, '')}"`)

/** 把皮肤写到 <html> 的内联样式上（内联优先级高于主题选择器） */
export function applySkin(skin: Skin, theme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return
  const st = document.documentElement.style
  for (const v of SKIN_VARS) st.removeProperty(v.name)
  for (const name of SKIN_EXTRA_VARS) st.removeProperty(name)
  for (const name of Object.values(FONT_VARS)) st.removeProperty(name)
  const vars = theme === 'dark' ? skin.dark : skin.light
  for (const [k, v] of Object.entries(vars ?? {})) if (v) st.setProperty(k, v)
  for (const [slot, name] of Object.entries(FONT_VARS) as [keyof Skin['fonts'], string][]) {
    const v = skin.fonts?.[slot]
    if (v && v.trim()) st.setProperty(name, `var(--font-modifier-capitals), ${v}`)
  }
  const bold = corpusBoldSettings(skin.corpusBold)
  const custom = bold.enabled && bold.mode === 'custom' && bold.font
  st.setProperty('--corpus-source-weight', bold.enabled ? '600' : '400')
  if (custom) {
    st.setProperty('--corpus-source-font', `${quoteFamily(bold.font)}, var(--font-corpus-text)`)
    // 专门的粗体文件可能只登记了一个字面，保留它的笔画，避免浏览器再合成一层粗体。
    st.setProperty('--corpus-source-synthesis', 'none')
  } else {
    st.removeProperty('--corpus-source-font')
    st.removeProperty('--corpus-source-synthesis')
  }
  for (const slot of FONT_SIZE_SLOTS)
    st.setProperty(FONT_SCALE_VARS[slot], String(fontSize(skin, slot) / 100))
  for (const name of scriptVars) st.removeProperty(name)
  scriptVars = []
  for (const [id, value] of Object.entries(fontSizeMap(skin.scriptFontSizes))) {
    const name = scriptFontScaleVar(id)
    st.setProperty(name, String(value / 100))
    scriptVars.push(name)
  }
  for (const [id, v] of Object.entries(skin.scriptFonts ?? {})) {
    if (!v || !v.trim()) continue
    const name = scriptFontVar(id)
    st.setProperty(name, quoteFamily(v.trim()))
    scriptVars.push(name)
  }
}
