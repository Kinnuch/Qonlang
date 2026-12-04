import type { Project } from '../src/renderer/src/lib/core/model'

export const CLASS_TEMPLATE_HEADING_ZH = '## 音类模板：按完整声母和韵部试分'
export const CLASS_TEMPLATE_HEADING_EN = '## Class templates: whole initials and rimes'
export const CLASS_TEMPLATE_ZH = [
  CLASS_TEMPLATE_HEADING_ZH,
  '',
  '请在工程副本中试用，先记下当前语言的模板和策略。在「音系 → 通用音类」临时创建 `I`，成员为 `k tʰ`；再创建 `F`，成员为 `ai aŋ`。这些仅为功能测试单位，不是新增词条。到「音节与韵律」启用划分、选模板法，填 `{I}{F}`，输入按 IPA，测试串 `kaitʰaŋ` 的边界为 `kai.tʰaŋ`，重音按当前语言的设置另显示。`tʰ` 与 `aŋ` 都按整个成员匹配，不会被模板拆开。',
  '',
  '改用 `(I)F` 可以省略声母，`aikai` 的边界为 `ai.kai`；`{I}{F}` 中两个音类都必需，所以单独的 `ai` 不符合它。花括号包住完整音类名，本身不表示可选；长类名可以写 `({Initial}){Final}`，外层圆括号才使整个声母组可选。没有必需的 V/N 时，最后一个必需音类充当韵部。连读优先使用能让余部也匹配完整模板的较长成员；如果长成员会使后半段无法匹配，仍会尝试有效的短成员路径。存在歧义时可用 `·` 等分隔符指定边界。',
  '',
  '如果未创建 I 或 F，模板下方会提示「未定义音类」并指出名称；空音类、括号不完整和只含可选项也会提示。先修复提示再造词。测试串未匹配时，结果行会提醒并保留全部音段，按默认方式划分。原有 C/V 模板与最大起首策略保持原用法；切回 C/V 模板仍可使用原辅音串例外。试完请恢复原策略/模板并删除临时音类，默认示例没有启用这些测试设置。',
  '',
  '在原有「配列与造词」入口，有效音类模板也可直接从完整成员取样；未填配列表时不必另复制一张声韵表，已填的当前模式配列表仍作为硬限制。请核对所选的是「拼写」还是「IPA」，两种模式的配列表分别保存。若要用本练习试造词，先记下并在副本中临时清空当前模式的合法起首、核、尾音，取消「参考词库」后生成；禁止序列仍有效，试完请恢复原表和选项。不要把原语言的配列限制误当成新模板没有生效。',
  '',
  '### 拼写与 IPA 分开核对',
  '',
  '正字法高级规则里的局部 `ai|â` 是匹配占位：若 â 没有登记为音位，也不是语言全局多合的目标，IPA 输出会还原为 `ai`。若要真正改变读音，请写替换规则（如 `ai > â`）或明确登记目标音位；语言全局多合沿用原有语义。造词的可见拼写仍可折合显示为 â，这不代表 IPA 也变成了 â。请查看造词结果旁的 IPA，或在「音节与韵律 → 测试」将「输入按」切到 IPA 后直接填音标，绕过拼写转写；也可去「词库」查看已有词条的发音行。已标为不规则的读音仍按手填值显示。'
].join('\n')
export const CLASS_TEMPLATE_EN = [
  CLASS_TEMPLATE_HEADING_EN,
  '',
  'Try this in a project copy and note the current language’s template and strategy first. In Phonology → General classes, temporarily create `I` with members `k tʰ` and `F` with members `ai aŋ`. These are functional test units, not new lexicon entries. Enable syllabification, choose Template, enter `{I}{F}` and select IPA input. The test string `kaitʰaŋ` has boundaries `kai.tʰaŋ`; the language’s existing stress setting may add a stress mark. Both `tʰ` and `aŋ` match as whole members.',
  '',
  'With `(I)F`, the initial is optional and `aikai` divides as `ai.kai`. Both classes are required in `{I}{F}`, so `ai` alone does not match it. Braces enclose the complete class name; they do not make it optional. For longer names, `({Initial}){Final}` makes the initial optional through the outer parentheses. Without a required V/N, the last required class is the rime. Connected input prefers the longer whole member that lets the remainder match the complete template; it can try a shorter valid path when a long member would block the rest. Use separators such as `·` to resolve ambiguity.',
  '',
  'If I or F is missing, the template shows an undefined-class warning naming it. Empty classes, incomplete brackets and optional-only templates also have diagnostics. Resolve these before generating words. Unmatched input retains every segment, uses the default division and shows a warning on its test row. Existing C/V templates and Maximal onset keep their behavior; returning to a C/V template also restores its cluster exceptions. Restore the original strategy/template and remove the temporary classes after the exercise. The default examples do not enable these test settings.',
  '',
  'The existing Phonotactics & generator entry can sample whole members from a valid class template without duplicating an empty phonotactics table. Explicit lists in the current mode remain hard restrictions. Check whether Spelling or IPA is selected; their lists are stored separately. To generate from this exercise, record and temporarily empty the current mode’s allowed onset, nucleus and coda lists in the copy, then untick Learn from lexicon. Illegal sequences still apply. Restore the original lists and options afterward. Old phonotactic restrictions can reject a word even when its new template matches.',
  '',
  '### Check spelling and IPA separately',
  '',
  'An orthography-local declaration such as `ai|â` is a matching placeholder. IPA returns to `ai` when â is neither a declared phoneme nor a global multigraph target. For a real change in pronunciation, use an explicit replacement such as `ai > â` or declare the target phoneme. Global multigraphs retain their existing semantics. Generated spelling can still display the folded â without changing IPA to â. Check the IPA beside a generated result, or select IPA under Syllables & prosody → Test → Input as and enter the pronunciation directly, bypassing spelling conversion. You can also inspect an existing entry’s pronunciation in Lexicon. Irregular pronunciations keep their stored manual value.'
].join('\n')

/** 仅追加操作说明，绝不向既有语言增加类、音位、词条或更改默认切分。 */
export function addClassSyllableHints(project: Project): void {
  const about = project.docs.find((doc) => doc.title === '关于这个示例')
  if (about && !about.markdown.includes(CLASS_TEMPLATE_HEADING_ZH))
    about.markdown += '\n\n' + CLASS_TEMPLATE_ZH
}
