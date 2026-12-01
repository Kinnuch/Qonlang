/** 复合词连接处的临时流水线。只处理草稿字串，不回写来源，也不作IPA往返转换。 */
import type { Language, Project } from './model'
import { canonicalG } from '$lib/ipa/equivalence'
import { segment, spellingUnits, languageParseOptions } from '$lib/engine/phon'
import { applyAdjust, makeContext, type AdjustIssue } from '$lib/engine/morph'
import { parseRuleText, runRules, type RuleProgram } from '$lib/engine/sca'

export type CompoundJoinStep =
  | { id: string; kind: 'none' }
  | { id: string; kind: 'drop-left' | 'drop-right'; count: number; times: number }
  | { id: string; kind: 'insert' | 'adjust'; side: 'left' | 'right'; text: string }
  | { id: string; kind: 'separator'; text: string }
  | { id: string; kind: 'sca'; ruleSetId: string | null }
export type CompoundJoinIssue =
  | 'invalidCount'
  | 'invalidText'
  | 'invalidStep'
  | 'invalidAdjust'
  | 'tooMany'
  | 'missingRuleSet'
  | 'invalidSoundChange'
  | 'wholeBeforeBoundary'
export interface CompoundJoinState {
  left: string
  right: string
  separator: string
  surface: string
  /** 已完成拼接并执行整体音变，不再猜测变音后的左右边界。 */
  whole?: boolean
}
export interface CompoundJoinTrace {
  id: string
  kind: CompoundJoinStep['kind']
  before: CompoundJoinState
  after: CompoundJoinState
  removed: string[]
  adjustments?: string[]
  diagnostics?: AdjustIssue[]
  issue?: CompoundJoinIssue
}
export interface CompoundJoinResult extends CompoundJoinState {
  initialUnits: { left: string[]; right: string[] }
  trace: CompoundJoinTrace[]
  valid: boolean
  issue?: CompoundJoinIssue
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** 可视编辑器自动把新的连接调整放在整体阶段前；保留每个步骤的ID与各阶段内顺序。 */
export function orderCompoundJoinSteps(steps: readonly CompoundJoinStep[]): CompoundJoinStep[] {
  return [
    ...steps.filter((step) => step.kind !== 'sca'),
    ...steps.filter((step) => step.kind === 'sca')
  ]
}

/** 沿用构形的拼写单位，另用完整字素边界兜底未知组合，保留原始大小写和Unicode写法。 */
export function prepareCompoundJoin(
  project: Project,
  language: Language
): (left: string, right: string, steps: readonly CompoundJoinStep[]) => CompoundJoinResult {
  const primary =
      language.orthographies.find((ortho) => ortho.isPrimary) ?? language.orthographies[0],
    ignoreCase = primary?.caseInsensitive !== false
  const normalized = (text: string): string =>
    canonicalG((ignoreCase ? text.toLowerCase() : text).normalize('NFC'))
  const inventory = [
      ...new Set(
        [...spellingUnits(language).units, ...language.alphabet].filter(Boolean).map(normalized)
      )
    ],
    known = new Set(inventory)
  const context = makeContext(project, language)
  const programs = new Map<string, { text: string; options: string; program: RuleProgram }>()
  const wholeProgram = (id: string): RuleProgram | null => {
    const ruleSet = project.ruleSets.find((ruleSet) => ruleSet.id === id)
    if (!ruleSet) return null
    const options = languageParseOptions(language, project),
      key = JSON.stringify(options),
      hit = programs.get(id)
    if (hit?.text === ruleSet.text && hit.options === key) return hit.program
    const program = parseRuleText(ruleSet.text, options)
    programs.set(id, { text: ruleSet.text, options: key, program })
    return program
  }
  function split(text: string): string[] {
    const boundaries = new Map<number, number>([[0, 0]])
    let folded = '',
      rawOffset = 0
    for (const part of graphemes.segment(text)) {
      folded += normalized(part.segment)
      rawOffset += part.segment.length
      boundaries.set(folded.length, rawOffset)
    }
    const chunks: string[] = []
    let at = 0,
      rawStart = 0
    for (const unit of segment(folded, inventory)) {
      at += unit.length
      const rawEnd = boundaries.get(at)
      if (rawEnd !== undefined) {
        chunks.push(text.slice(rawStart, rawEnd))
        rawStart = rawEnd
      }
    }
    if (rawStart < text.length) chunks.push(text.slice(rawStart))
    const safe: string[] = []
    for (const chunk of chunks) {
      const previous = safe[safe.length - 1]
      // 未单独定义的长度/送气等修饰符、明确的连音附标不能被留成半截。
      if (
        previous &&
        (/[\u035c\u0361]\p{M}*$/u.test(previous) ||
          (/^[\p{M}\p{Lm}]+$/u.test(chunk) && !known.has(normalized(chunk))))
      )
        safe[safe.length - 1] += chunk
      else safe.push(chunk)
    }
    return safe
  }
  function boundary(
    text: string,
    side: 'left' | 'right'
  ): { text: string; marker: string; units: string[] } {
    const units = split(text)
    let start = 0,
      end = units.length
    const notation = (unit: string): boolean => /^-+$/u.test(unit) && !known.has(normalized(unit))
    if (side === 'left') while (end > start && notation(units[end - 1])) end--
    else while (start < end && notation(units[start])) start++
    // 整个来源就是符号时，没有可识别的词缀词干，不能擅自丢掉这个来源字形。
    if (start === end) return { text, marker: '', units }
    return {
      text: units.slice(start, end).join(''),
      marker: side === 'left' ? units.slice(end).join('') : units.slice(0, start).join(''),
      units: units.slice(start, end)
    }
  }
  return (left, right, steps) => {
    const leftBoundary = boundary(left, 'left'),
      rightBoundary = boundary(right, 'right')
    const initialUnits = { left: leftBoundary.units, right: rightBoundary.units },
      trace: CompoundJoinTrace[] = []
    let state: CompoundJoinState = { left, right, separator: '', surface: left + right },
      issue: CompoundJoinIssue | undefined
    let opened = false
    const openJunction = (): void => {
      if (opened) return
      opened = true
      state.left = leftBoundary.text
      state.right = rightBoundary.text
      state.separator = leftBoundary.marker + rightBoundary.marker
    }
    for (const step of steps.slice(0, 100)) {
      const before = { ...state }
      let removed: string[] = []
      const adjustments: string[] = [],
        diagnostics: AdjustIssue[] = []
      let local: CompoundJoinIssue | undefined
      if (state.whole && step.kind !== 'none' && step.kind !== 'sca') {
        local = 'wholeBeforeBoundary'
      } else if (step.kind === 'none') {
        // 刚添加但尚未选类型的步骤不改变来源，也不打开词缀边界。
      } else if (step.kind === 'drop-left' || step.kind === 'drop-right') {
        if (
          !Number.isSafeInteger(step.count) ||
          step.count < 1 ||
          !Number.isSafeInteger(step.times) ||
          step.times < 1
        )
          local = 'invalidCount'
        else {
          openJunction()
          const side = step.kind === 'drop-left' ? 'left' : 'right',
            units = split(state[side]),
            amount =
              step.count >= units.length || step.times >= Math.ceil(units.length / step.count)
                ? units.length
                : step.count * step.times
          if (side === 'left') {
            removed = units.slice(units.length - amount)
            state.left = units.slice(0, units.length - amount).join('')
          } else {
            removed = units.slice(0, amount)
            state.right = units.slice(amount).join('')
          }
        }
      } else if (step.kind === 'insert') {
        if (typeof step.text !== 'string' || !['left', 'right'].includes(step.side))
          local = 'invalidText'
        else {
          openJunction()
          if (step.side === 'left') state.left += step.text
          else state.right = step.text + state.right
        }
      } else if (step.kind === 'separator') {
        if (typeof step.text !== 'string') local = 'invalidText'
        else {
          openJunction()
          state.separator = step.text
        }
      } else if (step.kind === 'adjust') {
        if (typeof step.text !== 'string' || !['left', 'right'].includes(step.side))
          local = 'invalidText'
        else if (step.text.trim()) {
          const wasOpened = opened
          openJunction()
          const adjusted = applyAdjust(
            context,
            state[step.side],
            step.text,
            adjustments,
            '微调',
            diagnostics
          )
          if (diagnostics.length) {
            // 一条微调是一次提交单位，不能把报错前的半条结果当成可创建的词形。
            local = 'invalidAdjust'
            state = { ...before }
            opened = wasOpened
          } else state[step.side] = adjusted
        }
      } else if (step.kind === 'sca') {
        if (step.ruleSetId) {
          const program = wholeProgram(step.ruleSetId)
          if (!program) local = 'missingRuleSet'
          else if (program.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
            local = 'invalidSoundChange'
            for (const diagnostic of program.diagnostics.filter(
              (diagnostic) => diagnostic.severity === 'error'
            ))
              diagnostics.push({
                kind: 'rule',
                line: 'L' + diagnostic.line,
                message: diagnostic.message
              })
          } else {
            try {
              state = {
                ...state,
                surface: runRules(program, state.surface, { trace: false }).output,
                whole: true
              }
            } catch {
              local = 'invalidSoundChange'
            }
          }
        }
      } else local = 'invalidStep'
      state = {
        ...state,
        surface: state.whole ? state.surface : state.left + state.separator + state.right
      }
      if (local) issue ??= local
      trace.push({
        id: step.id,
        kind: step.kind,
        before,
        after: { ...state },
        removed,
        ...(adjustments.length ? { adjustments } : {}),
        ...(diagnostics.length ? { diagnostics } : {}),
        ...(local ? { issue: local } : {})
      })
    }
    if (steps.length > 100) issue = 'tooMany'
    return { ...state, initialUnits, trace, valid: !issue, ...(issue ? { issue } : {}) }
  }
}
