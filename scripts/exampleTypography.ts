import type { Project } from '../src/renderer/src/lib/core/model'

/** Aelith 的试写样张沿用已有基字；箭头只是排版练习的输入标记。 */
export function addTypographyExample(project: Project): void {
  if (project.meta.name !== 'Aelith') return
  const language = project.languages.find((item) => item.name === 'Aelith')!
  const script = language.scripts.find((item) => item.name === 'Aelith 刻文')!
  script.letterSpacing = 0.04
  const group = 'sample-rune-vowels'
  script.kerningGroups = [{ id: group, name: '元音标记 · Vowels' }]
  for (const glyph of script.glyphs)
    if (['ᚨ', 'ᛖ', 'ᛁ'].includes(glyph.char)) glyph.kerningGroups = { first: group, second: group }
  script.kerningPairs = [
    { left: 'ᚲ', right: group, rightGroup: true, adjustment: -0.06 },
    { left: 'ᚲ', right: 'ᚨ', adjustment: -0.12 }
  ]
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
  const groupsNote =
    '试写 ke、ki、ka：ᚲ 后的 ᛖ、ᛁ 共用元音字偶群组的间距；ᚨ 有单独的字对设置，优先使用它。可在项目设置中更换义项序号后的符号，在语料原词上停留两秒观察进度环和固定词卡。在手写板导入临摹底图后，可切换到底图层调整位置、大小和角度；切回笔迹层描线，隐藏底图即可检查轮廓。'
  if (!about.markdown.includes(groupsNote)) about.markdown += '\n\n' + groupsNote
}
