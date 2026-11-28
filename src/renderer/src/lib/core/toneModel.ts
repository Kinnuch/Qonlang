import type { Id } from './model'

/** 声层点用 1—5 表示由低到高，null 是明确无调；一个承调单位可关联多个点。 */
export type ToneContour = (number | null)[]
export interface ToneArrow {
  mode: 'auto' | 'none' | 'up' | 'down'
  positions?: number[]
}
export interface ToneCondition {
  /** 1起，负数从末单位数；缺省不限。 */
  at?: number
  position?: 'any' | 'initial' | 'medial' | 'final'
  minUnits?: number
  maxUnits?: number
  before?: string
  after?: string
}
export interface ToneVariant {
  id: Id
  name: string
  when: ToneCondition
  levels: ToneContour
}
export interface TonePhoneme {
  id: Id
  name: string
  levels: ToneContour
  variants?: ToneVariant[]
}
export type ToneRepeat = 'none' | 'last' | 'cycle'
export interface WordTonePattern {
  id: Id
  name: string
  tones: (Id | null)[]
  repeat: ToneRepeat
  arrow?: ToneArrow
  nucleus?: number | null
}
export interface MorphemeToneAssignment {
  tones: (Id | null)[]
  repeat: ToneRepeat
}
export interface WordToneAssignment {
  disabled?: boolean
  patternId?: Id | null
  /** undefined 按词调/首H推定；null 明确无核；数字为1起的承调单位。 */
  nucleus?: number | null
  /** 1起的单位编号；没有此键继承，null 明确无调。 */
  units?: Record<string, Id | null>
  morphemes?: { id: Id; morphemeId: Id; start: number; count: number }[]
}
export interface ToneSandhiRule {
  id: Id
  name: string
  enabled: boolean
  target?: string
  when: ToneCondition
  outputToneId?: Id | null
  levels?: ToneContour
  simultaneous?: boolean
}
export interface ToneConstraint {
  id: Id
  name: string
  enabled: boolean
  kind: 'initial-low' | 'max-high' | 'require-high' | 'high-run' | 'join-highs'
  minUnits?: number
  maxUnits?: number
  count?: number
  side?: 'first' | 'last'
  trigger?: 'always' | 'nucleus-initial' | 'nucleus-noninitial' | 'has-nucleus' | 'no-nucleus'
}
export interface ToneSystem {
  readWrittenTones?: boolean
  enabled: boolean
  unit: 'syllable' | 'mora'
  phonemes: TonePhoneme[]
  patterns: WordTonePattern[]
  defaultPatternId?: Id | null
  defaultToneId?: Id | null
  defaultLevel?: number | null
  rules: ToneSandhiRule[]
  constraints: ToneConstraint[]
  arrow?: ToneArrow
}
