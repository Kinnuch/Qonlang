import { describe, expect, it } from 'vitest'
import { createProject } from '$lib/core/factory'
import {
  displayStressSymbols,
  recognizeStressSymbols,
  stressSymbols,
  validStressSymbol
} from '$lib/core/stressSymbols'
import { analyzeWord, languageParseOptions } from '$lib/engine/phon'
import {
  parseRuleText,
  runRules,
  runSingleRule,
  changedRuleResult,
  runRulesOnText
} from '$lib/engine/sca'
import { sampleProgramForRule } from '$lib/engine/sca/lexiconSample'
import { spellToIpa, stressWord } from '$lib/core/pronounce'
import { parseProject, serializeProject } from '$lib/core/serialize'

function fixture() {
  const project = createProject({
    name: 'Prosody QA',
    template: 'blank',
    appVersion: '1.1.3-local',
    uiLocale: 'en'
  })
  const lang = project.languages[0]
  lang.syllable.enabled = true
  return { project, lang }
}
describe('custom stress display and explicit IPA input', () => {
  it('rejects control and unpaired surrogate marks but keeps complete supplementary emoji', () => {
    for (const symbol of ['\0', '\u001b', '\ud800', '\udfff', '\uFE0F', '\u200d'])
      expect(validStressSymbol(symbol)).toBe(false)
    for (const symbol of ['🔹', '👩‍🔬', '👨‍👩‍👧‍👦', '♥️']) expect(validStressSymbol(symbol)).toBe(true)
  })
  it('existing custom stress is preserved before a custom automatic stress rule', () => {
    const { project, lang } = fixture()
    project.settings.stressSymbols = { primary: '^^', secondary: '^' }
    lang.prosody = { ...lang.prosody, type: 'stress', stressPosition: 'custom', stressRule: '-1' }
    expect(stressWord(lang, '^^pata', undefined, project)).toBe('ˈpata')
    expect(stressWord(lang, 'ˈpata', undefined, project)).toBe('ˈpata')
    expect(stressWord(lang, 'pata', undefined, project)).toBe('paˈta')
  })
  it('a selected quote-like marker is recognized before batch punctuation splitting', () => {
    const { project, lang } = fixture()
    project.settings.stressSymbols = { primary: '“', secondary: '^' }
    const p = parseRuleText('a > e / ˈp_', languageParseOptions(lang, project))
    expect(runRulesOnText(p, '“pata “pata')).toBe('ˈpeta ˈpeta')
  })
  it.each(['ˈ', 'ˌ', 'ˊ', 'ˋ', '´', '`', "'", '’', 'ʹ', '^^', 'ˊ!'])(
    'accepts independent symbol %s',
    (s) => expect(validStressSymbol(s)).toBe(true)
  )
  it.each(['', 'a', 'é', 'á', '́', '1', ' ', '-', '·', 'longer'])(
    'does not strip letters, combining marks or boundaries %s',
    (s) => expect(validStressSymbol(s)).toBe(false)
  )
  it('inherits project default, allows language override and does not mutate either', () => {
    const { project, lang } = fixture()
    project.settings.stressSymbols = { primary: 'ˊ', secondary: 'ˋ' }
    expect(stressSymbols(lang, project).primary).toBe('ˊ')
    lang.prosody.stressSymbols = { primary: '^^', secondary: '’' }
    expect(stressSymbols(lang, project).primary).toBe('^^')
    expect(project.settings.stressSymbols.primary).toBe('ˊ')
    expect(stressSymbols().primary).toBe('ˈ')
    expect(stressSymbols().secondary).toBe('ˌ')
  })
  it('longest symbol wins, canonical IPA remains accepted and spelling bytes are untouched', () => {
    const symbols = { primary: '^^', secondary: '^' },
      raw = '^^pa^ta'
    expect(recognizeStressSymbols(raw, symbols)).toBe('ˈpaˌta')
    expect(displayStressSymbols('ˈpaˌta', symbols)).toBe(raw)
    expect(recognizeStressSymbols('ˈpaˌta', symbols)).toBe('ˈpaˌta')
    expect(raw).toBe('^^pa^ta')
  })
  it('IPA analysis and SCA recognize the configured mark without changing rule syntax', () => {
    const { project, lang } = fixture()
    project.settings.stressSymbols = { primary: 'ˊ', secondary: 'ˋ' }
    expect(analyzeWord(lang, 'ˊpuma', project).text).toBe('ˈpu.ma')
    const program = parseRuleText('a > e / ˈp_', languageParseOptions(lang, project))
    const result = runRules(program, 'ˊpata')
    expect(result.input).toBe('ˊpata')
    expect(result.output).toBe('ˈpeta')
    const rule = program.steps.find((s) => s.kind === 'rule')!
    if (rule.kind !== 'rule') throw Error('missing rule')
    expect(runSingleRule(program, rule, 'ˊpata')).toBe('ˈpeta')
    expect(changedRuleResult(program, rule, 'ˊpuma')).toBeNull()
    expect(runSingleRule(sampleProgramForRule(program, rule), rule, 'ˊpata')).toBe('ˈpeta')
  })
  it('to-IPA spelling input preserves apostrophes and acute letters even with same chosen marker', () => {
    const { lang } = fixture(),
      o = lang.orthographies[0]
    lang.prosody.stressSymbols = { primary: "'", secondary: 'ˋ' }
    o.rulesToIpa = 'd > t'
    expect(spellToIpa(lang, o, "sed śed sed'sed")).toBe("set śet set'set")
  })
  it('reserved standard IPA roles cannot silently swap primary and secondary meaning', () => {
    const { lang } = fixture()
    lang.prosody.stressSymbols = { primary: 'ˌ', secondary: 'ˈ' }
    expect(stressSymbols(lang)).toMatchObject({ primary: 'ˈ', secondary: 'ˌ' })
  })
  it('stores optional settings with stable IDs and canonical IPA through project roundtrip', () => {
    const { project, lang } = fixture()
    project.settings.stressSymbols = {
      primary: 'ˊ',
      secondary: 'ˋ',
      additional: [{ symbol: '^^', name: 'Strong' }]
    }
    lang.prosody.pitchPatterns = [
      { id: 'pattern', name: 'Own', kind: 'custom', unit: 'mora', levels: ['L', 'H'], after: 'L' }
    ]
    lang.prosody.defaultPitchPatternId = 'pattern'
    const result = parseProject(serializeProject(project))
    expect(result.settings.stressSymbols).toEqual(project.settings.stressSymbols)
    expect(result.languages[0].prosody).toEqual(lang.prosody)
  })
})
