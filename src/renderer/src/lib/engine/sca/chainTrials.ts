import { runRules } from './apply'
import type { ParsedRule, RuleProgram } from './parse'
import { sampleForRule } from './sample'
import type { SoundChainSample } from './soundChain'

export const MAX_CHAIN_TRIALS = 32
const MAX_RULES = 96
const MAX_STEPS = 512

function ruleKey(ref: string, rule: ParsedRule): string {
  return JSON.stringify([ref, rule.line, rule.raw])
}

/** 以完整程序记录实际改写的音段。只有本条（及具体引用路径）确实改动输入时才采用这个试算词。 */
function changingRules(program: RuleProgram, word: string): Set<string> {
  const changed = new Set<string>()
  let current: ParsedRule | undefined,
    ref = ''
  runRules(program, word, {
    trace: false,
    observeExecution(point) {
      current = point.phase === 'enter' && point.step?.kind === 'rule' ? point.step : undefined
      ref = point.ref ?? ''
    },
    observeEdits(before, edits) {
      for (const edit of edits) {
        const rule = edit.rule ?? current
        if (rule && before.slice(edit.start, edit.end) !== edit.out) changed.add(ruleKey(ref, rule))
      }
    }
  })
  return changed
}

/** 每次试算均让出一次迭代，供无 Worker 的界面分片执行。输入只取自本规则和已登记音类。 */
export function* ruleTrialSteps(program: RuleProgram): Generator<SoundChainSample | null> {
  const rules: { local: RuleProgram; rule: ParsedRule; ref: string }[] = []
  let inspected = 0
  function visit(local: RuleProgram, ref: string, depth: number): void {
    if (depth > 6) return
    for (const step of local.steps) {
      if (++inspected > MAX_STEPS || rules.length >= MAX_RULES) return
      if (step.kind === 'rule' && (!step.simultaneous || step.simultaneous.valid))
        rules.push({ local, rule: step, ref })
      if (step.kind === 'include' && step.program)
        visit(step.program, ref ? ref + ' → ' + step.ref : step.ref, depth + 1)
    }
  }
  visit(program, '', 0)
  const verified = new Map<string, Set<string>>(),
    used = new Set<string>()
  for (const choice of [0, 0.65]) {
    for (const { local, rule, ref } of rules) {
      if (used.size >= MAX_CHAIN_TRIALS) return
      let sample: SoundChainSample | null = null
      const word = sampleForRule(local, rule, { maxAttempts: 6, random: () => choice })
      if (word && word.length <= 256 && !used.has(word)) {
        let hits = verified.get(word)
        if (!hits) verified.set(word, (hits = changingRules(program, word)))
        if (hits.has(ruleKey(ref, rule))) {
          used.add(word)
          sample = { id: 'trial:' + word, word }
        }
      }
      yield sample
    }
  }
}

export type ChainTrialReply = { kind: 'sample'; sample: SoundChainSample } | { kind: 'done' }
