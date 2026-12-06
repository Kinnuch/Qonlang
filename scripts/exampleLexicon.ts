import type { Project } from '../src/renderer/src/lib/core/model'
import { syncReciprocalRelations } from '../src/renderer/src/lib/core/lexemeRelations'

/** 复用示例中已有的祖语词根、反义词、量词与构形，只增加可直接查看的演示。 */
export function addLexiconExamples(project: Project): void {
  const name = project.meta.name
  if (name !== 'Aelith' && name !== 'Tsahun') return
  const language = project.languages.find((l) => l.name === name)!
  const paradigm = project.paradigms.find(
    (p) => p.name.zh === (name === 'Aelith' ? '名词' : '名词（重叠复数）')
  )!
  paradigm.languageId = language.id
  if (name === 'Aelith') {
    const child = project.lexemes.find((l) => l.languageId === language.id && l.lemma === 'ilen')!
    child.etymology.type = 'inherited'
  } else {
    const classifier = project.morphemes.find(
      (m) => m.languageId === language.id && m.gloss === 'CLF'
    )!
    classifier.type = 'other'
  }
  syncReciprocalRelations(project)
  const about = project.docs.find((d) => d.title === '关于这个示例')!
  const note =
    name === 'Aelith'
      ? '在词库打开 kel-「来」或 git-「去」，两边的「关系」都能找到对方。打开 Aelith 的 ilen「孩子」，它的「继承」来源指向祖语的同形词根；编辑来源时可从 Proto-Aelith 中选择。打开「构形」中的「名词」，可以查看其适用语言 Aelith。'
      : '在「语素」按「其他」筛选，可找到表示人的量词 lun35。在「词库」对照 pak51「大」和 sin35「小」的双向反义关系。在「构形」查看「名词（重叠复数）」的适用语言 Tsahun。'
  if (!about.markdown.includes(note)) about.markdown += '\n\n' + note
}
