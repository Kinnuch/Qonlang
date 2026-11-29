import type { Project } from '../src/renderer/src/lib/core/model'
import { createToneSystem } from '../src/renderer/src/lib/core/toneFlow'

export const MERUN_SPLIT_HEADING = '## 模板辅音串：默认分配与例外'
export const MERUN_SPLIT_ZH = [
  MERUN_SPLIT_HEADING,
  '',
  '选择 [[language:Merun]]，在「音系 → 音节与韵律」查看模板 `(C)(C)V(C)(C)` 和「元音间辅音串切分」中的 `str`。模板法默认把两个辅音分作尾音一个、起首一个；更长的辅音串尽量均分，奇数时右侧多一个，单个辅音仍归后一个音节。',
  '',
  '在音系测试中输入原有重音练习的 `hasta`，点号位置是默认的 `has.ta`，本例不为 `st` 设置例外。Merun 保存的是 `str` 左侧 2 个单位的例外：另用不代表词条的测试串 `astra` 可见 `ast.ra`；暂时删除这条例外可对照默认的 `as.tra`，再添加 `str`、左侧 2 个单位恢复。重音仍按 Merun 原有的自定义重音规则显示。这里调整的是完整音位单位的分配，不是删音或换字；最大起首策略不使用这张例外表。',
  '',
  '分音节与转写分开看：在没有 `eo` 合并声明、`e` 和 `o` 独立作核且模板允许两个起首/尾音的条件下，`qeostist` 分为 `qe.os.tist`。若先用正字法或多合声明把 `eo → ê`，实际待分节的词已是 `qêstist`，结果才是 `qês.tist`。请勿将后者写成未转写的 `qeostist` 的默认划分。'
].join('\n')
export const MERUN_SPLIT_EN = [
  '## Template clusters: default allocation and exceptions',
  '',
  'Select [[language:Merun]] and open Phonology → Syllables & prosody. The template is `(C)(C)V(C)(C)`, and Intervocalic consonant clusters contains `str`. Template syllabification divides two consonants as one coda plus one onset. Longer clusters are split as evenly as possible, with the extra consonant on the right for odd lengths. A single consonant still starts the following syllable.',
  '',
  'Enter `hasta`, the existing stress-test input, in the phonology test: its default boundary is `has.ta`. This example has no exception for `st`. The saved exception assigns 2 units of `str` to the left. Enter the test string `astra` (not a lexicon entry) to see `ast.ra`; temporarily remove this exception to compare the default `as.tra`, then restore `str` with 2 units on the left. Merun’s existing custom stress rule still supplies the stress mark. This allocates complete phoneme units; it does not delete or rewrite them. Maximal onset does not use this exception table.',
  '',
  'Keep transcription separate from division. With no `eo` merger, independent `e` and `o` nuclei, and a template allowing two onset/coda units, `qeostist` divides as `qe.os.tist`. If orthography or a multigraph first converts `eo → ê`, the word being divided is already `qêstist`, which gives `qês.tist`. The latter is not the default division of untranscribed `qeostist`.'
].join('\n')
export const TSAHUN_BARS_HEADING = '## 词库显示：音高横线'
export const TSAHUN_BARS_ZH = [
  TSAHUN_BARS_HEADING,
  '',
  '选择 Tsahun，在「音系 → 音节与韵律 → 韵律」查看「词库显示方式 → 音高横线」，切换显示无需展开或启用声调流程。本例另已启用声调流程，只读取原有五声调，不新增词调或变调规则：按音节承调，并打开「从词条已有的调号或调值数字读取声调」。',
  '',
  '在词库打开 [[wa55]] 和 [[kwe51]]。前者为高平 H，音标对应单位上方显示高横线；后者为单位内 HL，高横段后有下降短竖线。旁边的 H／HL 声层文字仍保留。长单位的音标不截断，也不会被误拆成固定等宽字母。',
  '',
  '切换「音高横线」「行内折线」「IPA 后附调符」可以比较同一份声调数据的呈现方式；这不是转写规则，不会改词头或已存读音。纯音高模式中的词后位置仍用于区分末尾下降与平板，本例的五声调练习不额外制造这样的词调。'
].join('\n')
export const TSAHUN_BARS_EN = [
  '## Lexicon display: pitch bars',
  '',
  'Select Tsahun and open Phonology → Syllables & prosody → Prosody → Lexicon display style → Pitch overbars. Changing display does not require opening or enabling Tone flow. Separately, this example enables the workflow to read its existing five tones, without adding word-tone patterns or sandhi rules. Timing units are syllables, and Read tones from the entry’s tone marks or digits is enabled.',
  '',
  'Open [[wa55]] and [[kwe51]] in the lexicon. The former is high level H and has a high bar over its corresponding IPA unit. The latter is HL within one unit, with a high segment and a short downward line. The H／HL tier text remains beside it. Long IPA units are not truncated or treated as equally wide letters.',
  '',
  'Switch between Pitch overbars, Inline contour and Appended IPA tone letters to compare views of the same tone data. This display choice does not transcribe or rewrite a headword or stored pronunciation. In pitch-accent mode the following position still distinguishes a final fall from a flat ending; this five-tone exercise does not invent such word patterns.'
].join('\n')

/** 本轮只改指定示例字段；公共JSON另以同一函数窄更新，不重造旧对象或ID。 */
export function addSyllablePitchExamples(project: Project): void {
  const about = project.docs.find((doc) => doc.title === '关于这个示例')
  const merun = project.languages.find((language) => language.name === 'Merun')
  if (merun) {
    merun.syllable = {
      ...merun.syllable,
      enabled: true,
      strategy: 'template',
      template: '(C)(C)V(C)(C)',
      clusterSplits: [{ id: 'example-merun-str-coda', cluster: 'str', after: 2 }]
    }
    if (about && !about.markdown.includes(MERUN_SPLIT_HEADING))
      about.markdown += '\n\n' + MERUN_SPLIT_ZH
  }
  const tsahun = project.languages.find((language) => language.name === 'Tsahun')
  if (tsahun) {
    tsahun.prosody.pitchDisplay = 'bars'
    tsahun.prosody.toneSystem = { ...createToneSystem(tsahun), readWrittenTones: true }
    if (about && !about.markdown.includes(TSAHUN_BARS_HEADING))
      about.markdown += '\n\n' + TSAHUN_BARS_ZH
  }
}
