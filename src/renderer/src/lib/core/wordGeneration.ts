import type { Language, Lexeme, Orthography, PhonotacticLists, Project } from './model'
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
  hasPhonemeRules,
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
  const classTemplate =
    lang.syllable.strategy === 'template'
      ? compileClassSyllableTemplate(
          lang.syllable.template,
          Object.fromEntries(lang.classes.map((c) => [c.name, c.members.map(normalize)])),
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

export function generateCandidates(
  project: Project,
  lang: Language,
  options: Pick<WordGenOptions, 'count' | 'minSyllables' | 'maxSyllables' | 'seed'> & {
    learn: boolean
  }
): GeneratedCandidate[] {
  const primary = lang.orthographies.find((o) => o.isPrimary) ?? lang.orthographies[0]
  const prepared = prepareGenerationAnalysis(lang)
  const spelling = generationNotation(lang) === 'spelling'
  const mine = project.lexemes.filter((l) => l.languageId === lang.id && l.lemma.trim())
  const written = (text: string): string => (primary ? orthographyInput(primary, text) : text)
  const existing = new Set(mine.map((l) => canonicalG(spelling ? written(l.lemma) : l.lemma)))
  const lexicon = options.learn
    ? mine.map((l) => ({
        label: l.lemma,
        ipa: spelling ? written(l.lemma) : currentLexemeIpa(project, lang, l, primary)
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
        const ipa = spellToIpa(lang, primary, word.ipa)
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
  return Boolean(ortho.rulesFromIpa.trim() || ortho.phonemeRules?.fromIpa.some((r) => r.edited))
}
