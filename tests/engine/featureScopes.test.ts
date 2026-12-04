import { describe, expect, it } from 'vitest'
import {
  createLanguage,
  createMorpheme,
  createProject,
  createRuleSet,
  createScript
} from '$lib/core/factory'
import {
  parseProject,
  serializeProject,
  projectToFolder,
  projectFromFolder
} from '$lib/core/serialize'
import { transcribe } from '$lib/core/pronounce'
import { generationInput } from '$lib/core/wordGeneration'
import {
  soundFeatureTable,
  soundFeatureMembers,
  validSoundFeatureName
} from '$lib/core/soundFeatures'
import { languageParseOptions } from '$lib/engine/phon'
import { applyAdjust, makeContext, selectAllomorph } from '$lib/engine/morph'
import { parseRuleText, runRules } from '$lib/engine/sca'
import { textScript } from '$lib/script/lexiconScript'

function fixture() {
  const project = createProject({
      name: 'Feature scopes QA',
      template: 'blank',
      uiLocale: 'en',
      appVersion: '1.2.0'
    }),
    language = project.languages[0]
  language.classes = [
    { id: 'v', name: 'V', members: ['a', 'e', 'i', 'o', 'u'], featureQuery: null }
  ]
  language.features = [{ id: 'back+', name: 'back', sign: '+', members: ['a', 'o', 'u'] }]
  return { project, language }
}
describe('general and local sound-definition scope', () => {
  it('injects general features and retains independent positive/negative sides', () => {
    const { language } = fixture()
    const options = languageParseOptions(language),
      before = JSON.stringify(options)
    expect(runRules(parseRuleText('V[+back]>x', options), 'aeiou').output).toBe('xeixx')
    expect(runRules(parseRuleText('V[-back]>x', options), 'aeiou').output).toBe('axxou')
    language.features!.push({ id: 'back-', name: 'back', sign: '-', members: [] })
    expect(
      runRules(parseRuleText('V[-back]>x', languageParseOptions(language)), 'aeiou').output
    ).toBe('aeiou')
    expect(
      runRules(parseRuleText('[-back]>x', languageParseOptions(language)), 'aeiou').output
    ).toBe('aeiou')
    expect(
      runRules(parseRuleText('a>x / [-back]_', languageParseOptions(language)), 'aa').output
    ).toBe('aa')
    expect(runRules(parseRuleText('[-empty]=\n[-empty]>x'), 'aa').output).toBe('aa')
    expect(JSON.stringify(options)).toBe(before)
  })
  it('locally overrides features from the original line without moving or changing a general definition', () => {
    const { language } = fixture(),
      options = languageParseOptions(language)
    const text = 'V[+back]>x\n[+back]=e\nV[+back]>y\n[+back]=i\nV[+back]>z'
    const before = JSON.stringify(language),
      program = parseRuleText(text, options)
    expect(runRules(program, 'aeiou').output).toBe('xyzxx')
    expect(
      program.lines.filter((line) => line.kind === 'feature').map((line) => line.line)
    ).toEqual([2, 4])
    expect(program.featureNames).toEqual(['back'])
    expect(runRules(parseRuleText('V[+back]>x', options), 'aeiou').output).toBe('xeixx')
    expect(JSON.stringify(language)).toBe(before)
  })
  it('keeps the other explicit feature side and supports a local class overriding a general class', () => {
    const { language } = fixture()
    language.features!.push({ id: 'back-', name: 'back', sign: '-', members: ['e', 'i'] })
    const options = languageParseOptions(language)
    expect(runRules(parseRuleText('[+back]=o\nV[-back]>x', options), 'aeiou').output).toBe('axxou')
    expect(runRules(parseRuleText('V=ei\nV[+back]>x', options), 'aeiou').output).toBe('aeiou')
    expect(runRules(parseRuleText('V[+back]>x', options), 'aeiou').output).toBe('xeixx')
  })
  it('keeps old local-only forward scope and undefined-feature diagnostics', () => {
    const text = 'V=aeiou\nV[+back]>x\n[+back]=a o u\nV[+back]>y'
    const program = parseRuleText(text)
    expect(
      program.diagnostics.some((d) => d.line === 2 && d.message.includes('未定义的特征'))
    ).toBe(true)
    expect(runRules(program, 'aeiou').output).toBe('yeiyy')
  })
  it('makes general features available to real orthography, script, adjustment and allomorph consumers', () => {
    const { project, language } = fixture(),
      first = language.orthographies[0],
      second = { ...first, id: 'other-ortho', name: 'Second', rulesToIpa: 'V[+back]>x' }
    first.rulesToIpa = 'V[+back]>x'
    first.rulesFromIpa = 'V[+back]>q'
    language.orthographies.push(second)
    expect([first, second].map((o) => transcribe(language, o, 'aeiou'))).toEqual(['xeixx', 'xeixx'])
    const script = createScript('General feature QA')
    script.rules = 'V[+back]>木'
    language.scripts.push(script)
    expect(textScript(project, language, script, 'aeiou')).toBe('木ei木木')
    const ctx = makeContext(project, language)
    expect(applyAdjust(ctx, 'aeiou', 'V[+back]>x', [], '微调')).toBe('xeixx')
    const suffix = createMorpheme(language.id, 'suffix')
    suffix.form = '-s'
    suffix.allomorphs = [{ id: 'a', form: '-z', environment: 'V[+back]_' }]
    expect(['pa', 'pe'].map((stem) => selectAllomorph(ctx, suffix, stem, 'suffix').form)).toEqual([
      '-z',
      '-s'
    ])
  })
  it('keeps orthography directions and other orthographies separate, including cache invalidation', () => {
    const { project, language } = fixture(),
      first = language.orthographies[0],
      second = { ...first, id: 'o2', name: 'Second', rulesToIpa: 'V[+back]>y' }
    first.rulesToIpa = '[+back]=e\nV[+back]>x'
    language.orthographies.push(second)
    expect(transcribe(language, first, 'aeiou')).toBe('axiou')
    expect(transcribe(language, second, 'aeiou')).toBe('yeiyy')
    language.features![0].members = ['o']
    expect(transcribe(language, first, 'aeiou')).toBe('axiou')
    expect(transcribe(language, second, 'aeiou')).toBe('aeiyu')
    const script = createScript('Cache QA')
    script.rules = 'V[+back]>木'
    language.scripts.push(script)
    expect(textScript(project, language, script, 'aeiou')).toBe('aei木u')
    language.features![0].members = ['a']
    expect(textScript(project, language, script, 'aeiou')).toBe('木eiou')
  })
  it('does not leak across languages or include another rule set with the caller’s local feature scope', () => {
    const { project, language } = fixture(),
      other = createLanguage({
        name: 'Second language',
        classes: language.classes,
        features: [{ id: 'front', name: 'back', sign: '+', members: ['e', 'i'] }]
      })
    project.languages.push(other)
    const source = createRuleSet('Other set', 'V[+back]>x')
    source.stageLanguages = { other: other.id }
    project.ruleSets.push(source)
    expect(
      runRules(
        parseRuleText('[+back]=u\n-@ Other set', languageParseOptions(language, project)),
        'aeiou'
      ).output
    ).toBe('axxou')
    expect(
      runRules(parseRuleText('V[+back]>x', languageParseOptions(language)), 'aeiou').output
    ).toBe('xeixx')
  })
  it('treats multigraph feature members as complete units and preserves the project definition', () => {
    const { language } = fixture()
    language.classes = [{ id: 'n', name: 'N', members: ['ng', 'm'], featureQuery: null }]
    language.digraphs = [{ from: 'ng', to: 'ŋ' }]
    language.features = [{ id: 'velar', name: 'velar', sign: '+', members: ['ng'] }]
    const before = JSON.stringify(language)
    expect(
      runRules(parseRuleText('N[+velar]>x', languageParseOptions(language)), 'ngm').output
    ).toBe('xm')
    expect(JSON.stringify(language)).toBe(before)
  })
  it('persists features through JSON and split-folder projects and keeps missing old fields optional', () => {
    const { project, language } = fixture()
    for (const restored of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      expect(restored.languages[0].features).toEqual(language.features)
      expect(
        runRules(parseRuleText('V[+back]>x', languageParseOptions(restored.languages[0])), 'aeiou')
          .output
      ).toBe('xeixx')
    }
    delete language.features
    expect(parseProject(serializeProject(project)).languages[0].features).toBeUndefined()
    expect(languageParseOptions(language).features).toEqual({})
  })
  it('includes general features in the worker projection and handles names without prototype lookup', () => {
    const { project, language } = fixture()
    language.features!.push({ id: 'constructor', name: 'constructor', sign: '+', members: ['e'] })
    expect(
      runRules(parseRuleText('V[+constructor]>x', languageParseOptions(language)), 'aeiou').output
    ).toBe('axiou')
    const projected = generationInput(project, language, {
      count: 1,
      minSyllables: 1,
      maxSyllables: 1,
      seed: 1,
      learn: false
    }).language
    expect(projected.features).toEqual(language.features)
    expect(soundFeatureTable(projected.features).back.plus).toEqual(['a', 'o', 'u'])
    expect(validSoundFeatureName('back-round')).toBe(true)
    expect(validSoundFeatureName('bad name')).toBe(false)
    expect(soundFeatureMembers('ng ph, ng')).toEqual(['ng', 'ph'])
  })
})
