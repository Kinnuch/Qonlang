import { createSentence } from '../src/renderer/src/lib/core/factory'
import type { Project } from '../src/renderer/src/lib/core/model'

const notes: Record<string, string> = {
  Aelith:
    '在「音系 → 通用音类」查看 Aelith 的 V 和 [+back]，后者的成员与 Back 相同。在「音变」选择「音类交集 · Class intersection」。V[+back] 只选中同时属于两者的音，测试台显示 kaso → kusu，ilen 保留原形。在这份规则的首行添加 [+back] = o，结果变为 kaso → kasu；删除该行即可恢复。还可拖动同时组及行间注释，或打开 kaso 的关系图查看它与 kasolu 的连线。右键「文档」并在新窗口打开可与词库对照，点击「回嵌」直接回到主窗口的文档模块。语料中的「ilen ve dovar goelde」使用学术转写，分析时按基准拼写 gölde 查找。',
  Tsahun:
    '打开现有文档，把光标放在正文中，再到词库查词。返回文档后可接着编辑。开启「启动时打开上次的项目」后，可在下次启动时继续之前的位置。选中多个词条后按住 Ctrl 滚动，可以向上下方查找更多记录。 在「设置 → 分析设置」查看本机的推荐值。若查词时滚动不顺畅，可调低「词库检索批次」并再次搜索相同的词，最后返回的结果数相同。'
}

export function addWorkspaceExamples(project: Project): void {
  const name = project.meta.name
  const about = project.docs.find((doc) => doc.title === '关于这个示例')
  if (about && notes[name] && !about.markdown.includes(notes[name]))
    about.markdown += '\n\n' + notes[name]
  if (name !== 'Aelith') return
  const language = project.languages.find((item) => item.name === 'Aelith')
  const back = language?.classes.find((item) => item.name === 'Back')
  if (!language || !back) return
  const source = project.sentences.find(
    (s) => s.languageId === language.id && s.text === 'ilen ve dovar gölde'
  )
  const transcription = language.orthographies.find((o) => !o.isPrimary && source?.orthoTexts[o.id])
  if (
    source &&
    transcription &&
    !project.sentences.some((s) => s.id === 'example-alternate-spelling')
  ) {
    const alternate = createSentence(language.id)
    alternate.id = 'example-alternate-spelling'
    alternate.sourceOrthographyId = transcription.id
    alternate.text = source.orthoTexts[transcription.id]
    alternate.translation = { ...source.translation }
    alternate.source = transcription.name
    alternate.folderId = source.folderId
    project.sentences.push(alternate)
  }
  language.features ??= []
  if (!language.features.some((item) => item.id === 'example-feature-back')) {
    language.features.push({
      id: 'example-feature-back',
      name: 'back',
      sign: '+',
      members: [...back.members]
    })
  }
  if (project.ruleSets.some((set) => set.id === 'example-sound-class-intersection')) return
  project.ruleSets.push({
    id: 'example-sound-class-intersection',
    name: '音类交集 · Class intersection',
    notes: '规则测试练习',
    text: '; V 和 [+back] 取自 Aelith 的通用定义。\n; 先同时处理两个环境，再筛选元音。\n-( 同时音变\nt > p / _p\np > b / _d\n-)\nV[+back] > u',
    stageLanguages: {},
    testWords: 'kaso\nilen\ntp\npt\npd',
    updatedAt: project.meta.updatedAt
  })
}
