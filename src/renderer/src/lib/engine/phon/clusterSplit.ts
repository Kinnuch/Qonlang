import { canonicalG } from '$lib/ipa/equivalence'
import type { SyllableClusterSplit } from '$lib/core/model'

export interface ClusterSplitOptions {
  onsets?: ReadonlySet<string>
  codas?: ReadonlySet<string>
  matchesOnset?: (text: string) => boolean
  matchesCoda?: (text: string) => boolean
  maxOnset?: number
  maxCoda?: number
  clusterSplits?: readonly SyllableClusterSplit[]
  clusterSplitIndex?: ReadonlyMap<string, readonly number[]>
}
const keyOf = (text: string): string => canonicalG(text.normalize('NFD'))
const accepts = (
  units: readonly string[],
  known?: ReadonlySet<string>,
  matches?: (text: string) => boolean
): boolean => {
  if (!units.length || !known?.size) return true
  const text = units.join('')
  if (known.has(text) || known.has(canonicalG(text))) return true
  if (matches) return matches(text)
  const key = keyOf(text)
  for (const value of known) if (keyOf(value) === key) return true
  return false
}

/** 调用方在一次分析/批量检查开始时准备；不对可变工程做长期缓存，也不截断用户规则。 */
export function prepareClusterSplitIndex(
  rules: readonly SyllableClusterSplit[] | undefined
): ReadonlyMap<string, readonly number[]> {
  const index = new Map<string, number[]>()
  for (const rule of rules ?? []) {
    if (!rule.cluster || !Number.isSafeInteger(rule.after) || rule.after < 0) continue
    const key = keyOf(rule.cluster),
      values = index.get(key)
    if (values) values.push(rule.after)
    else index.set(key, [rule.after])
  }
  return index
}

export function clusterSplitLegal(
  cluster: readonly string[],
  after: number,
  options: ClusterSplitOptions
): boolean {
  return (
    Number.isSafeInteger(after) &&
    after >= 0 &&
    after <= cluster.length &&
    after <= (options.maxCoda ?? Infinity) &&
    cluster.length - after <= (options.maxOnset ?? Infinity) &&
    accepts(cluster.slice(after), options.onsets, options.matchesOnset) &&
    accepts(cluster.slice(0, after), options.codas, options.matchesCoda)
  )
}

/** 模板法的元音间辅音串：默认尽量均分，奇数多一个给右侧；不截音段、不人为补核。 */
export function templateClusterOnset(
  cluster: readonly string[],
  options: ClusterSplitOptions
): number {
  const n = cluster.length,
    desiredLeft = Math.floor(n / 2)
  const maxOnset = options.maxOnset ?? Infinity,
    maxCoda = options.maxCoda ?? Infinity
  const onsetLegal = (left: number): boolean =>
    n - left <= maxOnset &&
    (!options.onsets?.size || accepts(cluster.slice(left), options.onsets, options.matchesOnset))
  const legal = (left: number): boolean =>
    left <= maxCoda &&
    onsetLegal(left) &&
    (!options.codas?.size || accepts(cluster.slice(0, left), options.codas, options.matchesCoda))
  const rules = options.clusterSplitIndex ?? prepareClusterSplitIndex(options.clusterSplits)
  if (rules.size)
    for (const left of rules.get(keyOf(cluster.join(''))) ?? [])
      if (left <= n && legal(left)) return n - left
  const nearest = (
    min: number,
    max: number,
    test: (left: number) => boolean
  ): number | undefined => {
    if (min > max) return undefined
    const center = Math.max(min, Math.min(max, desiredLeft))
    if (test(center)) return center
    for (let distance = 1; center - distance >= min || center + distance <= max; distance++) {
      if (center - distance >= min && test(center - distance)) return center - distance
      if (center + distance <= max && test(center + distance)) return center + distance
    }
    return undefined
  }
  const minLeft = Math.max(0, n - maxOnset),
    maxLeft = Math.min(n, maxCoda)
  const split = nearest(minLeft, maxLeft, legal) ?? nearest(minLeft, n, onsetLegal) ?? n
  // 没有两侧同时合法的切分时仍先遵从起首限制，余音留尾部，交配列检查报告；不丢辅音。
  return n - split
}
