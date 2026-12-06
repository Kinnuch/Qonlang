import type {
  Language,
  Lexeme,
  Orthography,
  PhonotacticLists,
  Project,
  Pronunciation
} from './model'
import type { WordStress } from '$lib/engine/sca'
import { generateNaturalWords, type WordGenOptions } from '$lib/engine/phon/wordgen'
import {
  phonemeKind,
  phonotacticsFromInventory,
  spellingUnits,
  languageParseOptions,
  nucleusSet,
  segment,
  syllabify,
  SUPRASEGMENTAL_IGNORE,
  checkWord,
  parseTemplate,
  type Violation,
  type Syllable,
  type SyllableOptions
} from '$lib/engine/phon'
import {
  activePhonemeRules,
  hasPhonemeRules,
  prepareLiteralMapping,
  orthographyInput,
  orthographyIgnoresCase,
  spellingVariants
} from './phonemeSpelling'
import {
  hasOrthographyRules,
  orthoProgram,
  orthographyRunner,
  spellToIpa,
  transcribe
} from './pronounce'
import { stripStress, parseRuleText, applyReplacements, revertReplacements } from '$lib/engine/sca'
import { lexemeStress } from './stressInfo'
import { canonicalG } from '$lib/ipa/equivalence'
import { prepareClusterSplitIndex } from '$lib/engine/phon/clusterSplit'
import {
  compileClassSyllableTemplate,
  matchClassTemplateWord
} from '$lib/engine/phon/classTemplate'

export type GenerationNotation = 'spelling' | 'ipa'
export const generationNotation = (lang: Language): GenerationNotation =>
  lang.phonotactics.notation === 'spelling' ? 'spelling' : 'ipa'
export const generationLists = (lang: Language): PhonotacticLists =>
  generationNotation(lang) === 'spelling' && lang.phonotactics.spelling
    ? lang.phonotactics.spelling
    : lang.phonotactics

/** 两个模式各存一张表；切换不把IPA当拼写，也不做有损逆向转换。 */
export function setGenerationNotation(lang: Language, notation: GenerationNotation): void {
  if (notation === 'spelling' && !lang.phonotactics.spelling)
    lang.phonotactics.spelling = {
      onsets: [],
      nuclei: [],
      codas: [],
      illegal: [],
      weights: {},
      minSyllables: lang.phonotactics.minSyllables,
      maxSyllables: lang.phonotactics.maxSyllables
    }
  lang.phonotactics.notation = notation
}

/** 只给造词/配列检查使用的工作音位表，不影响音变与IPA音节分析。 */
export function generationLanguage(lang: Language): Language {
  if (generationNotation(lang) === 'ipa') return lang
  const written = spellingUnits(lang)
  const lists = generationLists(lang)
  const replacements = generationReplacements(lang)
  const units = [...new Set([...written.units, ...lists.nuclei, ...replacements.flat()])]
  const aliasVowels = new Set(
    replacements
      .filter(
        ([from, to]) =>
          written.isVowel(to) || lists.nuclei.includes(from) || lists.nuclei.includes(to)
      )
      .map(([from]) => from)
  )
  return {
    ...lang,
    classes: [],
    digraphs: [],
    phonemes: units.map((symbol, index) => ({
      id: `generation-unit-${index}`,
      symbol,
      notes: '',
      graphemes: {},
      features: {
        type:
          written.isVowel(symbol) || lists.nuclei.includes(symbol) || aliasVowels.has(symbol)
            ? 'vowel'
            : 'consonant'
      }
    })),
    phonotactics: lists
  }
}

/** 与当前主正字法相同的全词多合声明：沿规则解析器的顺序，不能逐个音节提前折合。 */
export function generationReplacements(lang: Language): [string, string][] {
  const primary = lang.orthographies.find((ortho) => ortho.isPrimary) ?? lang.orthographies[0]
  return parseRuleText(primary?.rulesToIpa ?? '', languageParseOptions(lang)).replacements
}

/** 拼写模板的成员可以是一整个声母或韵母，先转写完整成员，再按造词多合声明归一。 */
function templateSpellings(lang: Language, ortho: Orthography): (member: string) => string[] {
  const reverse = hasOrthographyRules(ortho, 'fromIpa')
    ? orthographyRunner(lang, ortho, 'fromIpa', { trace: false })
    : null
  const forward = orthoProgram(lang, ortho)
  const read = hasOrthographyRules(ortho, 'toIpa')
    ? orthographyRunner(lang, ortho, 'toIpa', { trace: false }, forward)
    : null
  const forms = new Map<string, Set<string>>()
  const register = (ipa: string, written: string): void => {
    if (!ipa || !written) return
    const key = canonicalG(ipa.normalize('NFC'))
    const values = forms.get(key) ?? new Set<string>()
    values.add(written)
    forms.set(key, values)
  }
  // 按真实正向规则核对候选，带语境的规则不能简单交换两边当成逆规则。
  const spellings = new Set(
    lang.phonemes.flatMap((p) => spellingVariants(p.graphemes[ortho.id] ?? ''))
  )
  for (const row of activePhonemeRules(ortho, 'toIpa')) spellings.add(row.from)
  for (const step of forward?.steps ?? [])
    if (step.kind === 'rule' && /^[\p{L}\p{M}]+$/u.test(step.target)) spellings.add(step.target)
  for (const written of spellings)
    register(read ? read(written).output : spellToIpa(lang, ortho, written), written)
  const fallback = prepareLiteralMapping(
    [...forms].map(([from, values]) => ({ from, to: [...values][0] }))
  )
  return (member) => {
    const variants = forms.get(canonicalG(member.normalize('NFC')))
    const preferred = reverse ? reverse(member).output : fallback(member)
    // 只规定正向写法时，不把没有登记的原始 IPA 当作额外的拼写候选。
    return [
      ...new Set([
        ...(preferred !== member || !variants?.size ? [preferred] : []),
        ...(variants ?? [])
      ])
    ].filter(Boolean)
  }
}

export interface GenerationAnalysis {
  segments: string[]
  syllables: Syllable[]
}
export function prepareGenerationAnalysis(lang: Language): {
  normalize: (text: string) => string
  display: (text: string) => string
  restore: (text: string) => string
  analyze: (text: string) => GenerationAnalysis
  phonotactics: PhonotacticLists
  limits: {
    maxOnset?: number
    maxCoda?: number
    classTemplate?: import('$lib/engine/phon/classTemplate').ClassSyllableTemplate
    templateInsensitive?: boolean
  }
} {
  const work = generationLanguage(lang),
    spelling = generationNotation(lang) === 'spelling',
    primary = lang.orthographies.find((ortho) => ortho.isPrimary) ?? lang.orthographies[0]
  const replacements = generationReplacements(lang),
    ignoreCase = !!(spelling && primary && orthographyIgnoresCase(primary))
  const normalize = (text: string): string =>
    applyReplacements(
      (ignoreCase ? text.toLowerCase() : text).normalize('NFC'),
      replacements,
      true,
      false,
      ignoreCase
    )
  const publicRows = replacements.filter(([, to]) => !/[\p{Co}\p{Cc}\p{Cs}]/u.test(to))
  const internalRows = replacements.filter(([, to]) => /[\p{Co}\p{Cc}\p{Cs}]/u.test(to))
  const display = (text: string): string =>
    revertReplacements(applyReplacements(text, publicRows, true, false, ignoreCase), internalRows)
  const lists = generationLists(lang)
  const phonotactics: PhonotacticLists = {
    ...lists,
    onsets: lists.onsets.map(normalize),
    nuclei: lists.nuclei.map(normalize),
    codas: lists.codas.map(normalize),
    illegal: lists.illegal.map(normalize)
  }
  const inventory = [
    ...new Set([
      ...work.phonemes.map((phoneme) => normalize(phoneme.symbol)),
      ...replacements.map(([, to]) => to),
      ...phonotactics.nuclei
    ])
  ].filter(Boolean)
  const nuclei = new Set([...nucleusSet(work)].map(normalize))
  const onsets = phonotactics.onsets.length ? new Set(phonotactics.onsets) : undefined
  const spellClass =
    spelling && primary && lang.syllable.strategy === 'template' && lang.classes.length
      ? templateSpellings(lang, primary)
      : null
  const members = (source: string[]): string[] => [
    ...new Set(
      source.flatMap((member) => (spellClass ? spellClass(member) : [member])).map(normalize)
    )
  ]
  const classTemplate =
    lang.syllable.strategy === 'template'
      ? compileClassSyllableTemplate(
          lang.syllable.template,
          Object.fromEntries(lang.classes.map((c) => [c.name, members(c.members)])),
          { nuclei: [...nuclei], consonants: inventory.filter((unit) => !nuclei.has(unit)) }
        )
      : undefined
  const limits = {
    ...(lang.syllable.strategy === 'template' && lang.syllable.template
      ? parseTemplate(lang.syllable.template, classTemplate)
      : {}),
    ...(classTemplate ? { classTemplate, templateInsensitive: ignoreCase } : {})
  }
  const boundary: Partial<SyllableOptions> =
    lang.syllable.strategy === 'template'
      ? {
          ...limits,
          respectOnsetLimits: true,
          classTemplate,
          templateInsensitive: ignoreCase,
          clusterSplits: lang.syllable.clusterSplits?.map((rule) => ({
            ...rule,
            cluster: normalize(rule.cluster)
          }))
        }
      : {}
  const clusterSplitIndex = prepareClusterSplitIndex(boundary.clusterSplits)
  const analyze = (text: string): GenerationAnalysis => {
    const matched = matchClassTemplateWord(normalize(text), classTemplate, ignoreCase)
    if (matched)
      return {
        segments: matched.units.map((unit) => unit.text),
        syllables: matched.syllables.map((s) => ({
          onset: [...s.parts.onset],
          nucleus: [...s.parts.nucleus],
          coda: [...s.parts.coda]
        }))
      }
    const segments = segment(normalize(text), inventory).filter(
      (unit) => !SUPRASEGMENTAL_IGNORE.has(unit)
    )
    return {
      segments,
      syllables: syllabify(segments, {
        nuclei,
        onsets,
        codas: phonotactics.codas.length ? new Set(phonotactics.codas) : undefined,
        ...boundary,
        clusterSplitIndex,
        ignore: SUPRASEGMENTAL_IGNORE
      })
    }
  }
  return {
    normalize,
    display,
    restore: (text) => revertReplacements(text, replacements),
    analyze,
    phonotactics,
    limits
  }
}

/** 原词只检查不回写；与造词生成后的全词复查共用同一分析器。 */
export function checkGenerationWord(
  lang: Language,
  text: string
): { text: string; violations: Violation[] } {
  const prepared = prepareGenerationAnalysis(lang),
    analyzed = prepared.analyze(text)
  return {
    text: prepared.display(text),
    violations: checkWord(
      analyzed.segments,
      analyzed.syllables,
      prepared.phonotactics,
      prepared.limits
    )
  }
}

export function generationInventory(lang: Language): ReturnType<typeof phonotacticsFromInventory> {
  if (generationNotation(lang) === 'ipa') return phonotacticsFromInventory(lang)
  const display = prepareGenerationAnalysis(lang).display
  const ortho = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
  const consonants: string[] = [],
    vowels: string[] = [],
    unknown: string[] = []
  for (const p of lang.phonemes) {
    const mapping =
      ortho && hasPhonemeRules(ortho, 'toIpa')
        ? ortho.phonemeRules!.toIpa.find((r) => r.phonemeId === p.id && r.enabled)?.from
        : undefined
    const spelling =
      mapping ?? (ortho ? spellingVariants(p.graphemes[ortho.id] ?? '')[0] : undefined) ?? p.symbol
    const kind = phonemeKind(lang, p)
    if (kind === 'consonant') consonants.push(spelling)
    else if (kind === 'vowel') vowels.push(spelling)
    else unknown.push(spelling)
  }
  return {
    onsets: [...new Set(consonants.map(display))],
    nuclei: [...new Set(vowels.map(display))],
    codas: [...new Set(consonants.map(display))],
    unknown: unknown.map(display)
  }
}

export function currentLexemeIpa(
  project: Project,
  lang: Language,
  entry: Lexeme,
  primary?: Orthography
): string {
  const stored = primary ? entry.pronunciations[primary.id] : undefined
  if (stored?.irregular && stored.ipa) return stored.ipa
  return (
    (primary ? transcribe(lang, primary, entry.lemma, lexemeStress(project, entry)) : null) ||
    stored?.ipa ||
    (primary ? spellToIpa(lang, primary, entry.lemma) : entry.lemma)
  )
}

export interface GeneratedCandidate {
  ipa: string
  spelt: string | null
  like: string[]
}

export type GenerationOptions = Pick<
  WordGenOptions,
  'count' | 'minSyllables' | 'maxSyllables' | 'seed'
> & { learn: boolean }
export interface GenerationInput {
  language: Language
  entries: { lemma: string; pronunciation?: Pronunciation; stress?: WordStress }[]
  options: GenerationOptions
}

/** 只投影生成必需的数据；不复制释义、语料、图片、字体或撤销历史。直接stringify可读状态代理。 */
export function generationInput(
  project: Project,
  lang: Language,
  options: GenerationOptions
): GenerationInput {
  const primary = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
  const spelling = generationNotation(lang) === 'spelling'
  return {
    language: {
      id: lang.id,
      name: lang.name,
      abbr: '',
      color: '',
      parentId: null,
      notes: '',
      alphabet: [],
      dialects: [],
      scripts: [],
      phonemes: lang.phonemes.map((p) => ({
        id: p.id,
        symbol: p.symbol,
        features: p.features,
        graphemes: p.graphemes,
        notes: ''
      })),
      classes: lang.classes,
      features: lang.features,
      digraphs: lang.digraphs,
      orthographies: lang.orthographies,
      syllable: lang.syllable,
      prosody: lang.prosody,
      phonotactics: lang.phonotactics
    },
    entries: project.lexemes
      .filter((l) => l.languageId === lang.id && l.lemma.trim())
      .map((l) => ({
        lemma: l.lemma,
        ...(primary ? { pronunciation: l.pronunciations[primary.id] } : {}),
        ...(!spelling && options.learn ? { stress: lexemeStress(project, l) } : {})
      })),
    options: { ...options, seed: options.seed ?? Date.now() }
  }
}

export function generateCandidates(
  project: Project,
  lang: Language,
  options: GenerationOptions
): GeneratedCandidate[] {
  return generateCandidatesFromInput(generationInput(project, lang, options))
}

/** 后台和同步调用共用同一算法；相同输入、种子和运行环境产生完全相同的候选次序。 */
export function generateCandidatesFromInput(input: GenerationInput): GeneratedCandidate[] {
  const { language: lang, entries, options } = input
  const primary = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
  const prepared = prepareGenerationAnalysis(lang)
  const spelling = generationNotation(lang) === 'spelling'
  const written = (text: string): string => (primary ? orthographyInput(primary, text) : text)
  const existing = new Set(entries.map((l) => canonicalG(spelling ? written(l.lemma) : l.lemma)))
  const toIpaProgram = primary ? orthoProgram(lang, primary, 'toIpa') : null
  const toIpaRules = !!(primary && hasOrthographyRules(primary, 'toIpa'))
  const defaultToIpa =
    primary && toIpaRules ? orthographyRunner(lang, primary, 'toIpa', {}, toIpaProgram) : null
  const toIpa = (lemma: string, word?: WordStress): string =>
    primary
      ? toIpaRules
        ? (word
            ? orthographyRunner(lang, primary, 'toIpa', { word }, toIpaProgram)(lemma)
            : defaultToIpa!(lemma)
          ).output
        : spellToIpa(lang, primary, lemma)
      : lemma
  const lexicon = options.learn
    ? entries.map((l) => ({
        label: l.lemma,
        ipa: spelling
          ? written(l.lemma)
          : l.pronunciation?.irregular && l.pronunciation.ipa
            ? l.pronunciation.ipa
            : (primary && toIpaRules
                ? toIpa(l.lemma, l.stress)
                : primary
                  ? transcribe(lang, primary, l.lemma, l.stress)
                  : null) ||
              l.pronunciation?.ipa ||
              toIpa(l.lemma, l.stress)
      }))
    : []
  const reverse = !spelling && primary ? orthoProgram(lang, primary, 'fromIpa') : null
  const runReverse =
    !spelling && primary ? orthographyRunner(lang, primary, 'fromIpa', {}, reverse) : null
  const used = new Set<string>(
    [...existing].flatMap((text) => [canonicalG(text), canonicalG(prepared.normalize(text))])
  )
  return generateNaturalWords(generationLanguage(lang), {
    ...options,
    lexicon,
    exclude: existing,
    analyze: prepared.analyze,
    componentKey: (text) => canonicalG(prepared.normalize(text)),
    restoreComponent: prepared.restore,
    validationPhonotactics: prepared.phonotactics,
    validationLimits: prepared.limits
  })
    .map((word) => {
      if (spelling) {
        const ipa = toIpa(word.ipa)
        // 拼写入口已统一处理高级/语言多合声明；不能对转换结果重复折合。
        return {
          spelt: prepared.display(word.ipa),
          ipa,
          like: word.like
        }
      }
      const converted =
        primary && hasOrthographyRules(primary, 'fromIpa') ? runReverse!(word.ipa).output : null
      return {
        ipa: prepared.display(word.ipa),
        spelt: converted && reverse?.hasStress ? stripStress(converted) : converted,
        like: word.like
      }
    })
    .filter((word) => {
      const text = word.spelt ?? word.ipa
      if (/[\p{Co}\p{Cc}\p{Cs}]/u.test(text + word.ipa)) return false
      const key = canonicalG(spelling ? (primary ? orthographyInput(primary, text) : text) : text)
      if (used.has(key)) return false
      used.add(key)
      return true
    })
}

/** 自动生成的逆向表保留存盘；只有实际启用或手调数据才需要兼容编辑入口。 */
export function hasLegacyReverse(ortho: Orthography): boolean {
  return Boolean(
    ortho.rulesFromIpa.split('\n').some((line) => line.trim() && line.trim() !== '@phonemes') ||
    ortho.phonemeRules?.fromIpa.some((r) => r.edited)
  )
}
