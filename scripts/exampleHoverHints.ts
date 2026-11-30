import type { Project } from '../src/renderer/src/lib/core/model'

export const HOVER_HEADING_ZH = '## 悬浮成分：固定后再改'
export const HOVER_HEADING_EN = '## Hover components: pin before editing'
export const AELITH_HOVER_NOTE =
  '悬浮成分练习：鼠标移到 ilenkasoda 上，在卡片里悬停 ilen 或 kasoda 两秒，或直接点击成分，即可固定。X 左侧的进度圈完成后显示图钉；点击图钉可解锁。固定后掠过邻成分不会换内容，点击或停满两秒才切换。先固定所需成分再点击「改」，搜索框只对应那一段。'
export const TSAHUN_HOVER_NOTE =
  '悬浮词卡练习：鼠标移到 kwe51 上，点击 X 左侧图钉固定整张词卡；滑过 ta33 时内容保持不变。再次点击图钉可解锁，X 或 Esc 关闭。多成分的固定与点改练习见 Aelith 现有例句 ilenkasoda jatdu。'
export const AELITH_HOVER_ZH = [
  HOVER_HEADING_ZH,
  '',
  '在「语料 → Default」搜索已有例句 `ilenkasoda jatdu`。它保留了 `ilen` 与 `kasoda` 两段分析；悬浮 `ilenkasoda` 即可看到两个成分按钮。',
  '',
  AELITH_HOVER_NOTE,
  '',
  '在语料卡的文字行上逐字移动鼠标，可以查看每个字形所用的原文。把鼠标移回原文词上，弹出的词卡会将图钉、关闭和「查看」「改」放在靠近该词的一侧。',
  '',
  '编辑时鼠标划过其它成分不会抢走搜索。需要换改另一段时，点击那一段，再点击「改」；即使两段写法相同，也按各自位置处理。此练习在你选择搜索结果前不会改写分析。X、Esc 或点击卡片外可关闭并取消尚未完成的悬停计时；减少动画时仍按两秒固定。只读工程可查看和固定，不提供写入指派。'
].join('\n')
export const AELITH_HOVER_EN = [
  HOVER_HEADING_EN,
  '',
  'In Corpus → Default, search for the existing sentence `ilenkasoda jatdu`. Its analysis already contains the two components `ilen` and `kasoda`. Hover over `ilenkasoda` to reveal their buttons.',
  '',
  'Hover over either component for two seconds, or click it, to pin it. The progress ring to the left of X finishes with a highlight and a pin. Passing over the neighboring component keeps the pinned content; click the neighbor or hover for a full two seconds to switch the pin. Click the pin to unlock.',
  '',
  'Move along the script line in a corpus card to see which part of the original produced each glyph. Hover over a word in the original to open its word card. The pin, close, View and Fix controls appear on the edge nearest that word.',
  '',
  'Pin the intended component before choosing Fix. The search applies only to that position. Hovering another component cannot take over a search in progress; to edit a different one, click it and choose Fix again. Identical forms retain separate positions. The exercise does not write an assignment until you select a search result. X, Escape or an outside click closes the card and cancels a pending hold. Reduced motion keeps the same two-second delay. Read-only projects allow viewing and pinning, without assignment controls.'
].join('\n')
export const TSAHUN_HOVER_ZH = [
  HOVER_HEADING_ZH,
  '',
  '在「语料」返回根目录，打开「练习 · Practice → 摘录 · Excerpts」，找到已有例句 `ngo21 kwe51 ta33 sip51`，悬浮 `kwe51` 查看词卡。' +
    TSAHUN_HOVER_NOTE,
  '',
  '在语料卡的文字行上逐字移动鼠标，可以查看每个字形所用的原文。把鼠标移回原文词上，弹出的词卡会将图钉、关闭和「查看」「改」放在靠近该词的一侧。',
  '',
  '在可写的项目中，固定词卡后点击「改」，搜索框对应当前词；点击结果才写入分析。同形词 `hok33` 的候选仍使用原有的逐项选择。成分与词源搜索结果里的前缀、后缀等徽章整枚换行，长释义可省略显示，悬停结果可查看完整提示。'
].join('\n')
export const TSAHUN_HOVER_EN = [
  HOVER_HEADING_EN,
  '',
  'In Corpus, return to Root and open Practice → Excerpts. Find the existing sentence `ngo21 kwe51 ta33 sip51` and hover over `kwe51`. Click the pin to the left of X to hold the whole card. Passing over `ta33` then leaves its content unchanged. Click the pin again to unlock; X or Escape closes it. For the two-component hold-and-Fix exercise, open Aelith and its existing sentence `ilenkasoda jatdu` in Default.',
  '',
  'Move along the script line in a corpus card to see which part of the original produced each glyph. Hover over a word in the original to open its word card. The pin, close, View and Fix controls appear on the edge nearest that word.',
  '',
  'In a writable project, pin the word card and choose Fix to search for the intended entry. Only selecting a result writes the assignment. The existing homograph choices for `hok33` still work individually. Prefix/suffix badges in component and etymology search results stay whole when moving to a new line. Long definitions may be abbreviated; hover a result for its full tooltip.'
].join('\n')

/** 仅追加现有例句的操作说明，不生成记录或更换公开示例的ID。 */
export function addHoverHints(project: Project): void {
  const aelith = project.languages.some((language) => language.name === 'Aelith')
  if (!aelith && !project.languages.some((language) => language.name === 'Tsahun')) return
  const about = project.docs.find((doc) => doc.title === '关于这个示例')
  if (about && !about.markdown.includes(HOVER_HEADING_ZH))
    about.markdown += '\n\n' + (aelith ? AELITH_HOVER_ZH : TSAHUN_HOVER_ZH)
  const text = aelith ? 'ilenkasoda jatdu' : 'ngo21 kwe51 ta33 sip51'
  const sentence = project.sentences.find((item) => item.text === text)
  const note = aelith ? AELITH_HOVER_NOTE : TSAHUN_HOVER_NOTE
  if (sentence && !sentence.notes.includes(note))
    sentence.notes += (sentence.notes ? '\n\n' : '') + note
}
