import type { Project } from '../src/renderer/src/lib/core/model'

/** 两个公开示例沿用已有的词条、构形和例句，读者可以就地试用。 */
const instructions: Record<string, string> = {
  Aelith:
    '在「语料」打开已有例句的译文工作台。改好译文后点击「更新语料」，然后切到词库再点工具栏的撤销，即可回到刚才的语料位置。比较同一条例句的「添加到语料」和「更新语料」，可以看到另建记录与原位修改的区别。已有的动词变位法可以用来试验多个默认构形、调整显示顺序和查看变体表头。试验批量推导前，可先复制本示例。',
  Tsahun:
    '在「语料」打开一条带自造文字的例句，将检视器导出格式设为「莱比锡纯文本」。预览的文字行使用相应字体，分词和 gloss 行按等宽文字阅读。从这条例句打开译文工作台后，点击「更新语料」可以在原位置保存编辑。'
}
export function addEditingHints(project: Project): void {
  const note = instructions[project.meta.name]
  const about = project.docs.find((doc) => doc.title === '关于这个示例')
  if (note && about && !about.markdown.includes(note)) about.markdown += '\n\n' + note
}
