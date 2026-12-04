import { describe, expect, it } from 'vitest'
import { parseRuleText, runRules, sampleForRule } from '$lib/engine/sca'
import { createProject, createScript } from '$lib/core/factory'
import { transcribe } from '$lib/core/pronounce'
import { applyAdjust, makeContext } from '$lib/engine/morph'
import { textScript } from '$lib/script/lexiconScript'

const run = (text: string, input: string) => runRules(parseRuleText(text), input).output
const definitions = 'V=a e i o u\n[+back]=a o u\n[-back]=e i'

describe('named sound class and feature intersections', () => {
  it('filters one whole member in targets, environments and exclusions', () => {
    expect(run(definitions + '\nV[+back]>x', 'aeiou')).toBe('xeixx')
    expect(run(definitions + '\np>b / V[+back]_', 'apepipopupa')).toBe('abepipobuba')
    expect(run(definitions + '\np>b / V_ - V[+back]_', 'apepipopupa')).toBe('apebibopupa')
  })
  it('supports long named and complete multiletter members with compact positional mapping', () => {
    const text = '{Long}=aa ae ai oo\n[+back]=aa oo\n{Front}=ee ii\n{Long}[+back]>{Front}'
    expect(run(text, 'aaaeaioo')).toBe('eeaeaiii')
    expect(run(definitions + '\nV[+back]>V', 'aeiou')).toBe('aeiou')
    expect(run(definitions + '\nV[+back]>V[+back]', 'aeiou')).toBe('aeiou')
    expect(run(definitions + '\nV[+back]>V[-back]', 'aou')).toBe('ei')
  })
  it('bounds negative features by the class and keeps empty or missing intersections unmatchable', () => {
    expect(run('V=aeiou\n[+back]=a o u\nV[-back]>x', 'aeioup')).toBe('axxoup')
    expect(run('V=aeiou\n[+back]=p t\nV[+back]>x', 'aeiou')).toBe('aeiou')
    const program = parseRuleText('V=aeiou\nV[+absent]>x')
    expect(program.diagnostics.some((d) => d.message.includes('未定义的特征'))).toBe(true)
    expect(runRules(program, 'aeiou').output).toBe('aeiou')
  })
  it('intersects several features, follows redefinitions and retains old class-plus-class sequences', () => {
    expect(run(definitions + '\n[+round]=o u\nV[+back][+round]>x', 'aeiou')).toBe('aeixx')
    expect(run('V=aeiou\n[+back]=a\nV[+back]>x\n[+back]=o\nV[+back]>y', 'aeiou')).toBe('xeiyu')
    expect(run('V=aeiou\nV[pt]>x', 'apetia')).toBe('xxia')
    expect(run('V=aeiou\n\\V[pt]>x', 'Vpap')).toBe('xap')
    expect(run(definitions + '\nV.[+back]>x', 'aoua')).toBe('xx')
    expect(run('{Long}=aa ee\n[+back]=oo uu\n{Long}.[+back]>x', 'aaooeeuu')).toBe('xx')
    expect(run(definitions + '\np>x / V.[+back]_', 'aopap')).toBe('aoxap')
  })
  it('retains numbered actual captures, including feature constraints on later references', () => {
    expect(run(definitions + '\nV1[+back]V1>V1', 'aaeeoouu')).toBe('aeeou')
    expect(run(definitions + '\nV1V1[+back]>V1', 'aaeeoouu')).toBe('aeeou')
    expect(run(definitions + '\np>V1 / V1[+back]_', 'apepop')).toBe('aaepoo')
    expect(run('V=a aa\n[+long]=aa\nV1V1[+long]>x', 'aa')).toBe('aa')
    expect(run('V=a aa\n[+long]=aa\nV1V1[+long]>x', 'aaaa')).toBe('x')
  })
  it('preserves g aliases, multigraph matching and verified random examples', () => {
    expect(run('C=g k\n[+voice]=ɡ\nC[+voice]>x', 'gɡk')).toBe('xxk')
    const program = parseRuleText('ng|ŋ\n{N}=ng m\n[+velar]=ng\n{N}[+velar]>x')
    expect(runRules(program, 'ngm').output).toBe('xm')
    const rule = program.steps.find((step) => step.kind === 'rule')!
    if (rule.kind !== 'rule') throw new Error('Missing rule')
    const sample = sampleForRule(program, rule, { random: () => 0 })
    expect(sample).toBe('ng')
    expect(runRules(program, sample).output).toBe('x')
  })
  it('uses the same syntax through real orthography, script and paradigm-adjustment callers', () => {
    const project = createProject({
        name: 'Shared rules QA',
        template: 'blank',
        appVersion: '1.2.0',
        uiLocale: 'en'
      }),
      language = project.languages[0],
      ortho = language.orthographies[0],
      script = createScript('Intersection QA')
    language.classes = [
      { id: 'v', name: 'V', members: ['a', 'e', 'i', 'o', 'u'], featureQuery: null }
    ]
    ortho.rulesToIpa = '[+back]=a o u\nV[+back]>ə'
    expect(transcribe(language, ortho, 'aeiou')).toBe('əeiəə')
    script.rules = '[+back]=a o u\nV[+back]>木'
    language.scripts.push(script)
    expect(textScript(project, language, script, 'aeiou')).toBe('木ei木木')
    expect(
      applyAdjust(makeContext(project, language), 'aeiou', '[+back]=a o u\nV[+back]>ə', [], '微调')
    ).toBe('əeiəə')
  })
})
