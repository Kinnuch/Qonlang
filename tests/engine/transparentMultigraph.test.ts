import { describe, expect, it } from 'vitest'
import {
  parseRuleText,
  runRules,
  runSingleRule,
  changedRuleResult,
  parseReplacementLine
} from '$lib/engine/sca'
import { sampleProgramForRule } from '$lib/engine/sca/lexiconSample'

describe('多合字母空写法', () => {
  it('protects the sequence while individual sounds can still change outside it', () => {
    const program = parseRuleText('|ts\ns > z\nt > d')
    expect(parseReplacementLine(' | ts ; note')).toEqual({ from: '', to: 'ts' })
    expect(program.diagnostics).toEqual([])
    expect(runRules(program, 'atstsat').output).toBe('atstsad')
    expect(runRules(program, 'asat').output).toBe('azad')
    expect(runRules(program, 'at.s').output).toBe('adz')
    expect(runRules(program, 'tsta').trace[0]).toMatchObject({ before: 'tsta', after: 'tsda' })
  })
  it('matches as a whole in classes, contexts, replacements and overlapping declarations', () => {
    const program = parseRuleText(
      '|ts\n|tsh\nC=ts sh\n[+unit] = ts\na > e / ts_\ntsh > y\nC[+unit] > x'
    )
    expect(runRules(program, 'tsatsha').output).toBe('xeya')
    expect(runRules(parseRuleText('|ts\na > ts\ns > x'), 'as').output).toBe('tsx')
    expect(runRules(parseRuleText('th|θ\n|ts\nθ > d\ns > x'), 'thtss').output).toBe('dtsx')
  })
  it('preserves user private-use characters even when they match the generated marker', () => {
    const program = parseRuleText('|ts\n\uE000 > f\nts > k')
    const marker = program.atoms!.pairs[0][1]
    const rule = program.steps.find((s) => s.kind === 'rule' && s.line === 3)!
    if (rule.kind !== 'rule') throw Error()
    const sample = structuredClone(sampleProgramForRule(program, rule))
    expect(marker).not.toBe('\uE000')
    expect(runRules(program, marker + 'ts\uE000').output).toBe(marker + 'kf')
    expect(runSingleRule(program, rule, marker + 'ts')).toBe(marker + 'k')
    expect(changedRuleResult(sample, rule, marker + 'ts')).toBe(marker + 'k')
  })
  it('protects a language-level unit through simultaneous and included rules', () => {
    const options: Parameters<typeof parseRuleText>[1] = {
      replacements: [['', 't͡s']],
      resolveInclude: () => ({ text: '|t͡s\ns > z' })
    }
    const program = parseRuleText('-@ sub\n-(\nt > d\ns > z\n-)', options)
    expect(runRules(program, 't͡sts').output).toBe('t͡sdz')
  })
  it('restores a literal private-use character produced inside an included program', () => {
    const program = parseRuleText('|ts\n-@ inner\ns > x', {
      resolveInclude: () => ({ text: 'a > \uE000' })
    })
    expect(runRules(program, 'atsa').output).toBe('\uE000ts\uE000')
  })
})
