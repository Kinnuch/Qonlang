import type { Project } from '../src/renderer/src/lib/core/model'

/** Aelith 的试写样张沿用已有基字；箭头只是排版练习的输入标记。 */
export function addTypographyExample(project: Project): void {
  if (project.meta.name !== 'Aelith') return
  const language = project.languages.find((item) => item.name === 'Aelith')!
  const script = language.scripts.find((item) => item.name === 'Aelith 刻文')!
  script.letterSpacing = 0.04
  script.kerningPairs = [{ left: 'ᚲ', right: 'ᚨ', adjustment: -0.12 }]
  for (const [id, char, value, position, name] of [
    ['sample-mark-above', '˙', '↑', 'above', '排版练习：上点'],
    ['sample-mark-below', 'ˍ', '↓', 'below', '排版练习：下线']
  ] as const) {
    if (!script.glyphs.some((glyph) => glyph.id === id))
      script.glyphs.push({ id, char, value, name, category: 'mark', notes: '', mark: { position } })
  }
  const about = project.docs.find((doc) => doc.title === '关于这个示例')!
  const note =
    '在「文字」的「Aelith 刻文」中试写 ka↑↓。箭头分别映射为上点和下线，附在同一个基字上。调整 ᚲ、ᚨ 的字偶距可与整套文字的字间距比较。在文档的编辑或预览区选中 ilen，即可查看词卡。打开「主题 → 字体」，还可以对照同一句语料的自动加粗、自定义粗体和常规字重。'
  if (!about.markdown.includes(note)) about.markdown += '\n\n' + note
}
