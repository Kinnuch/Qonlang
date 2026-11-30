/** 具名音类模板：按完整成员匹配一个音节，并以有界状态DP识别连读；不生成或改写输入。 */
import { canonicalG } from '$lib/ipa/equivalence'

export type ClassTemplateRole = 'onset' | 'nucleus' | 'coda'
export interface ClassTemplateIssue {
  code: 'syntax' | 'unknownClass' | 'emptyClass' | 'missingRequired' | 'tooComplex'
  name?: string
}
export interface ClassTemplateSlot {
  name: string
  members: string[]
  role: ClassTemplateRole
  required: boolean
  builtin?: 'C' | 'V' | 'N'
}
interface State {
  epsilon: number[]
  moves: { slot: number; next: number }[]
}
export interface ClassSyllableTemplate {
  source: string
  slots: ClassTemplateSlot[]
  states: State[]
  start: number
  end: number
  issues: ClassTemplateIssue[]
  maxOnset: number
  maxCoda: number
}
interface Ast {
  slot?: number
  children?: Ast[]
}
export interface ClassTemplateUnit {
  text: string
  start: number
  end: number
  role: ClassTemplateRole
}
export interface ClassTemplateSyllable {
  start: number
  end: number
  nucleusStart: number
  nucleusEnd: number
  parts: { onset: string[]; nucleus: string[]; coda: string[] }
  units: ClassTemplateUnit[]
}
export interface ClassTemplateMatch {
  syllables: ClassTemplateSyllable[]
  units: ClassTemplateUnit[]
}

/** 从同一有向无环模板取一个音节，不展开成员的笛卡尔积；可选整组通过epsilon分支取舍。 */
export function sampleClassTemplate(
  template: ClassSyllableTemplate,
  random: () => number,
  weights: Readonly<Record<string, number>> = {}
): ClassTemplateSyllable['parts'] | null {
  if (template.issues.length) return null
  const parts: ClassTemplateSyllable['parts'] = { onset: [], nucleus: [], coda: [] }
  let state = template.start
  while (state !== template.end) {
    const node = template.states[state],
      count = node.moves.length + node.epsilon.length
    if (!count) return null
    const choice = Math.min(count - 1, Math.floor(Math.max(0, random()) * count))
    if (choice >= node.moves.length) {
      state = node.epsilon[choice - node.moves.length]
      continue
    }
    const move = node.moves[choice],
      slot = template.slots[move.slot]
    const values = slot.members.map((member) => Math.max(0, weights[member] ?? 1)),
      total = values.reduce((sum, n) => sum + n, 0)
    let roll = random() * total,
      index = 0
    for (; index < values.length - 1; index++) {
      roll -= values[index]
      if (roll < 0) break
    }
    parts[slot.role].push(slot.members[index])
    state = move.next
  }
  return parts.nucleus.length ? parts : null
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const keyOf = (text: string, insensitive = false): string =>
  canonicalG((insensitive ? text.toLowerCase() : text).normalize('NFD'))

/** C/V/N仍走历史模板法；单字母具名类和{长名}启用精确音类模板。括号表示整组可选。 */
export function compileClassSyllableTemplate(
  source: string,
  classes: Readonly<Record<string, readonly string[]>>,
  builtin: { consonants: readonly string[]; nuclei: readonly string[] }
): ClassSyllableTemplate | undefined {
  if (!/\{|[ABD-MO-UW-Z]/u.test(source)) return undefined
  const slots: ClassTemplateSlot[] = [],
    issues: ClassTemplateIssue[] = [],
    root: Ast[] = [],
    stack: Ast[][] = [root]
  let custom = false
  const issue = (code: ClassTemplateIssue['code'], name?: string): void => {
    if (!issues.some((i) => i.code === code && i.name === name))
      issues.push({ code, ...(name ? { name } : {}) })
  }
  for (let at = 0; at < source.length;) {
    const c = source[at]
    if (/\s/u.test(c)) {
      at++
      continue
    }
    if (c === '(') {
      if (stack.length >= 33) {
        issue('tooComplex')
        break
      }
      const node: Ast = { children: [] }
      stack.at(-1)!.push(node)
      stack.push(node.children!)
      at++
      continue
    }
    if (c === ')') {
      if (stack.length === 1) issue('syntax')
      else stack.pop()
      at++
      continue
    }
    let name = '',
      braced = false
    if (c === '{') {
      const end = source.indexOf('}', at + 1)
      if (end < 0) {
        issue('syntax')
        break
      }
      name = source.slice(at + 1, end).trim()
      braced = true
      at = end + 1
    } else if (/[A-Z]/u.test(c)) {
      name = c
      at++
    } else {
      issue('syntax')
      at++
      continue
    }
    if (!name) {
      issue('syntax')
      continue
    }
    const basic =
      ['C', 'V', 'N'].includes(name) && (!braced || !Object.hasOwn(classes, name))
        ? (name as 'C' | 'V' | 'N')
        : undefined
    const members = basic
      ? basic === 'C'
        ? builtin.consonants
        : builtin.nuclei
      : Object.hasOwn(classes, name) && Array.isArray(classes[name])
        ? classes[name]
        : undefined
    if (!basic) custom = true
    if (!members) issue('unknownClass', name)
    const unique = [
      ...new Map(
        (members ?? [])
          .filter((member) => typeof member === 'string' && !!member)
          .map((member) => [keyOf(member), member])
      ).values()
    ]
    if (members && !unique.length) issue('emptyClass', name)
    if (slots.length >= 64) {
      issue('tooComplex')
      break
    }
    const slot = slots.length
    slots.push({
      name,
      members: unique,
      required: stack.length === 1,
      role: 'onset',
      ...(basic ? { builtin: basic } : {})
    })
    stack.at(-1)!.push({ slot })
  }
  if (!custom) return undefined
  if (stack.length !== 1) issue('syntax')
  const explicit = slots.findIndex(
    (slot) => slot.required && (slot.builtin === 'V' || slot.builtin === 'N')
  )
  const anchor =
    explicit >= 0 ? explicit : slots.findLastIndex((slot) => slot.required && !slot.builtin)
  if (anchor < 0) issue('missingRequired')
  slots.forEach((slot, i) => {
    slot.role = i < anchor ? 'onset' : i === anchor ? 'nucleus' : 'coda'
  })
  const states: State[] = [],
    state = (): number => {
      states.push({ epsilon: [], moves: [] })
      return states.length - 1
    }
  const start = state(),
    end = state()
  function sequence(nodes: Ast[], from: number, to: number): void {
    if (!nodes.length) {
      states[from].epsilon.push(to)
      return
    }
    nodes.forEach((node, i) => {
      const next = i === nodes.length - 1 ? to : state()
      if (node.slot !== undefined) states[from].moves.push({ slot: node.slot, next })
      else {
        states[from].epsilon.push(next)
        sequence(node.children!, from, next)
      }
      from = next
    })
  }
  if (!issues.length) sequence(root, start, end)
  return {
    source,
    slots,
    states,
    start,
    end,
    issues,
    maxOnset: slots.filter((s) => s.role === 'onset').length,
    maxCoda: slots.filter((s) => s.role === 'coda').length
  }
}

interface Piece {
  from: number
  to: number
  slot: number
}
interface Step {
  end: number
  pieces: Piece[]
}
interface Prepared {
  members: Map<string, string[]>[]
  words: Map<string, ClassTemplateMatch | null>
}
const prepared = new WeakMap<ClassSyllableTemplate, Map<boolean, Prepared>>()

/** 最长成员优先，但只有整词余部也能组成模板时才选；不会因重叠长成员丢掉有效短成员路径。 */
export function matchClassTemplateWord(
  text: string,
  template: ClassSyllableTemplate | undefined,
  insensitive = false
): ClassTemplateMatch | null {
  if (!template || template.issues.length || !text) return null
  let modes = prepared.get(template)
  if (!modes) prepared.set(template, (modes = new Map()))
  let compiled = modes.get(insensitive)
  if (!compiled) {
    const members = template.slots.map((slot) => {
      const map = new Map<string, string[]>()
      for (const member of [...new Set(slot.members.map((m) => keyOf(m, insensitive)))].sort(
        (a, b) => b.length - a.length
      )) {
        const bucket = map.get(member[0])
        if (bucket) bucket.push(member)
        else map.set(member[0], [member])
      }
      return map
    })
    modes.set(insensitive, (compiled = { members, words: new Map() }))
  }
  if (compiled.words.has(text)) return compiled.words.get(text)!
  let normalized = '',
    rawAt = 0
  const rawOffsets = new Map<number, number>([[0, 0]])
  for (const part of graphemes.segment(text)) {
    normalized += keyOf(part.segment, insensitive)
    rawAt += part.segment.length
    rawOffsets.set(normalized.length, rawAt)
  }
  const positions = [...rawOffsets.keys()],
    best = new Map<number, Step>([[normalized.length, { end: normalized.length, pieces: [] }]])
  for (let i = positions.length - 2; i >= 0; i--) {
    const at = positions[i],
      memo = new Map<string, Step | null>()
    const walk = (state: number, pos: number): Step | null => {
      if (state === template.end) return pos > at && best.has(pos) ? { end: pos, pieces: [] } : null
      const key = state + '/' + pos
      if (memo.has(key)) return memo.get(key)!
      for (const move of template.states[state].moves) {
        for (const member of compiled!.members[move.slot].get(normalized[pos]) ?? []) {
          const to = pos + member.length
          if (!rawOffsets.has(to) || !normalized.startsWith(member, pos)) continue
          const rest = walk(move.next, to)
          if (rest) {
            const result = {
              end: rest.end,
              pieces: [{ from: pos, to, slot: move.slot }, ...rest.pieces]
            }
            memo.set(key, result)
            return result
          }
        }
      }
      for (const next of template.states[state].epsilon) {
        const result = walk(next, pos)
        if (result) {
          memo.set(key, result)
          return result
        }
      }
      memo.set(key, null)
      return null
    }
    const result = walk(template.start, at)
    if (result) best.set(at, result)
  }
  let result: ClassTemplateMatch | null = null
  if (best.has(0)) {
    const syllables: ClassTemplateSyllable[] = [],
      units: ClassTemplateUnit[] = []
    for (let at = 0; at < normalized.length;) {
      const step = best.get(at)!
      const current = step.pieces.map((piece) => {
        const start = rawOffsets.get(piece.from)!,
          end = rawOffsets.get(piece.to)!
        return { text: text.slice(start, end), start, end, role: template.slots[piece.slot].role }
      })
      const nuclear = current.filter((unit) => unit.role === 'nucleus')
      if (!nuclear.length || step.end <= at) break
      const parts = { onset: [] as string[], nucleus: [] as string[], coda: [] as string[] }
      for (const unit of current) parts[unit.role].push(unit.text)
      syllables.push({
        start: rawOffsets.get(at)!,
        end: rawOffsets.get(step.end)!,
        nucleusStart: nuclear[0].start,
        nucleusEnd: nuclear.at(-1)!.end,
        parts,
        units: current
      })
      units.push(...current)
      at = step.end
      if (at === normalized.length) result = { syllables, units }
    }
  }
  // 缓存仅属于不可变的本次编译模板，满后逐出；不截断语法或成员。
  if (compiled.words.size >= 512) compiled.words.delete(compiled.words.keys().next().value!)
  compiled.words.set(text, result)
  return result
}

export function classTemplateSpans(
  segments: readonly string[],
  template: ClassSyllableTemplate | undefined,
  insensitive = false
):
  | {
      start: number
      end: number
      nucleusStart: number
      nucleusEnd: number
      templateParts: ClassTemplateSyllable['parts']
    }[]
  | null {
  const matched = matchClassTemplateWord(segments.join(''), template, insensitive)
  if (!matched) return null
  let at = 0
  const offsets = new Map<number, number>([[0, 0]])
  segments.forEach((segment, i) => {
    at += segment.length
    offsets.set(at, i + 1)
  })
  if (
    matched.syllables.some((s) =>
      [s.start, s.end, s.nucleusStart, s.nucleusEnd].some((offset) => !offsets.has(offset))
    )
  )
    return null
  return matched.syllables.map((s) => ({
    start: offsets.get(s.start)!,
    end: offsets.get(s.end)!,
    nucleusStart: offsets.get(s.nucleusStart)!,
    nucleusEnd: offsets.get(s.nucleusEnd)!,
    templateParts: s.parts
  }))
}

export interface TemplateWordToken {
  text: string
  kind: 'seg' | 'mark' | 'sep' | 'space' | 'skip'
}
/** 模板成员先按槽位切出完整单位，标记与标点仍按原顺序保留，不让全局贪心单位跨过合法槽位。 */
export function retokenizeClassTemplate(
  tokens: readonly TemplateWordToken[],
  template: ClassSyllableTemplate | undefined,
  insensitive = false
): TemplateWordToken[] {
  if (!template || template.issues.length) return [...tokens]
  const result: TemplateWordToken[] = [],
    chunk: TemplateWordToken[] = []
  const flush = (): void => {
    let plain = '',
      offset = 0
    const extras: { offset: number; token: TemplateWordToken }[] = []
    for (const token of chunk) {
      if (token.kind === 'seg') {
        plain += token.text
        offset += token.text.length
      } else extras.push({ offset, token })
    }
    const matched = matchClassTemplateWord(plain, template, insensitive)
    if (!matched) {
      for (const token of chunk) result.push(token)
      chunk.length = 0
      return
    }
    let e = 0
    for (const unit of matched.units) {
      let cursor = unit.start
      while (e < extras.length && extras[e].offset <= cursor) result.push(extras[e++].token)
      while (e < extras.length && extras[e].offset < unit.end) {
        const extra = extras[e++]
        if (extra.offset > cursor)
          result.push({ kind: 'seg', text: plain.slice(cursor, extra.offset) })
        result.push(extra.token)
        cursor = extra.offset
      }
      if (cursor < unit.end) result.push({ kind: 'seg', text: plain.slice(cursor, unit.end) })
    }
    while (e < extras.length) result.push(extras[e++].token)
    chunk.length = 0
  }
  for (const token of tokens) {
    if (token.kind === 'sep' || token.kind === 'space') {
      flush()
      result.push(token)
    } else chunk.push(token)
  }
  flush()
  return result
}
