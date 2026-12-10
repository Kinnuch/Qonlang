import type { GlyphKerningPair, Script } from '$lib/core/model'
import type { FontImportGlyph } from './fontImport'
import { kerningRuleKey, validGlyphGap } from './spacing'
import { sfntTables } from './fontPatch'
import { assembleSfnt } from './fontWriter'

interface PairTable {
  kind: 'pairs'
  pairs: Map<number, number>
}
interface ClassTable {
  kind: 'classes'
  first: Int32Array
  second: Uint16Array
  cols: number
  values: Int16Array
}
type Subtable = PairTable | ClassTable
type Lookup = Subtable[]
export interface FontKerningPlan {
  status: 'ready' | 'none' | 'unsupported'
  fingerprint: string
  convertedLookups?: number[]
  groups: { id: string; name: string }[]
  members: Map<string, { first?: string; second?: string }>
  pairs: GlyphKerningPair[]
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsupported kerning data')
}
const pairKey = (a: number, b: number): number => a * 65536 + b
const u16 = (v: DataView, o: number): number => v.getUint16(o)
const s16 = (v: DataView, o: number): number => v.getInt16(o)
const u32 = (v: DataView, o: number): number => v.getUint32(o)
const tag = (v: DataView, o: number): string =>
  String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
const MAX_CELLS = 500000
function checkSpan(v: DataView, off: number, len: number): void {
  check(off >= 0 && len >= 0 && off + len <= v.byteLength)
}

function coverage(v: DataView, o: number, glyphCount: number): number[] {
  const fmt = u16(v, o),
    count = u16(v, o + 2),
    out: number[] = []
  if (fmt === 1) {
    checkSpan(v, o + 4, 2 * count)
    for (let i = 0; i < count; i++) out.push(u16(v, o + 4 + i * 2))
  } else if (fmt === 2) {
    checkSpan(v, o + 4, 6 * count)
    for (let i = 0; i < count; i++) {
      const a = o + 4 + 6 * i,
        start = u16(v, a),
        end = u16(v, a + 2)
      check(
        start <= end &&
          end < glyphCount &&
          u16(v, a + 4) === out.length &&
          out.length + end - start + 1 <= glyphCount
      )
      for (let g = start; g <= end; g++) out.push(g)
    }
  } else check(false)
  check(out.every((g, i) => g < glyphCount && (!i || g > out[i - 1])))
  return out
}
function classes(v: DataView, o: number, ng: number, limit: number): Uint16Array {
  const a = new Uint16Array(ng),
    fmt = u16(v, o)
  if (fmt === 1) {
    const first = u16(v, o + 2),
      count = u16(v, o + 4)
    check(first + count <= ng)
    for (let i = 0; i < count; i++) {
      const c = u16(v, o + 6 + i * 2)
      check(c < limit)
      a[first + i] = c
    }
  } else if (fmt === 2) {
    const count = u16(v, o + 2)
    let previous = -1
    for (let i = 0; i < count; i++) {
      const start = o + 4 + 6 * i,
        from = u16(v, start),
        to = u16(v, start + 2),
        c = u16(v, start + 4)
      check(previous < from && from <= to && to < ng && c < limit)
      a.fill(c, from, to + 1)
      previous = to
    }
  } else check(false)
  return a
}
function pairPos(v: DataView, o: number, ng: number): Subtable {
  const fmt = u16(v, o),
    cov = coverage(v, o + u16(v, o + 2), ng),
    f1 = u16(v, o + 4),
    f2 = u16(v, o + 6)
  check(f1 <= 255 && f2 <= 255)
  const record = (offset: number): [number, number] => {
    let value = 0
    for (const [n, mask] of [f1, f2].entries())
      for (let bit = 1; bit <= 128; bit *= 2)
        if (mask & bit) {
          const val = s16(v, offset)
          offset += 2
          if (n === 0 && bit === 4) value = val
          else check(val === 0) // 设备修正、坐标偏移等无法压成一个固定水平间隙。
        }
    return [value, offset]
  }
  if (fmt === 1) {
    const n = u16(v, o + 8),
      pairs = new Map<number, number>()
    check(cov.length === n)
    for (let i = 0; i < n; i++) {
      const pos = o + u16(v, o + 10 + 2 * i),
        cnt = u16(v, pos)
      check(pairs.size + cnt <= MAX_CELLS)
      let cur = pos + 2
      for (let j = 0; j < cnt; j++) {
        const target = u16(v, cur)
        check(target < ng)
        const [value, next] = record(cur + 2)
        pairs.set(pairKey(cov[i], target), value)
        cur = next
      }
    }
    return { kind: 'pairs', pairs }
  }
  check(fmt === 2)
  const rows = u16(v, o + 12),
    cols = u16(v, o + 14)
  check(rows > 0 && cols > 0 && rows * cols <= MAX_CELLS)
  const f = classes(v, o + u16(v, o + 8), ng, rows),
    second = classes(v, o + u16(v, o + 10), ng, cols),
    first = new Int32Array(ng).fill(-1)
  for (const gid of cov) first[gid] = f[gid]
  const values = new Int16Array(rows * cols)
  let cur = o + 16
  for (let i = 0; i < values.length; i++) {
    const [value, next] = record(cur)
    values[i] = value
    cur = next
  }
  return { kind: 'classes', first, second, cols, values }
}
function gposLookups(
  v: DataView,
  ng: number
): { programs: Lookup[][]; hasKern: boolean; converted?: number[] } {
  check(u16(v, 0) === 1)
  const sl = u16(v, 4),
    fl = u16(v, 6),
    ll = u16(v, 8),
    n = u16(v, fl)
  const features = new Map<number, number[]>(),
    indices = new Set<number>(),
    lists: number[][] = []
  for (let i = 0; i < n; i++) {
    const rec = fl + 2 + i * 6
    if (tag(v, rec) !== 'kern') continue
    const o = fl + u16(v, rec + 4),
      cnt = u16(v, o + 2)
    checkSpan(v, o + 4, cnt * 2)
    features.set(
      i,
      Array.from({ length: cnt }, (_, j) => u16(v, o + 4 + j * 2))
    )
  }
  if (!features.size) return { programs: [], hasKern: false }
  // 同一个 lookup 还承担其它特性时保持整项原生，避免在它仍被选中时再叠加项目规则。
  const keepNative = new Set<number>()
  for (let i = 0; i < n; i++) {
    const record = fl + 2 + i * 6
    if (tag(v, record) === 'kern') continue
    const offset = fl + u16(v, record + 4),
      count = u16(v, offset + 2)
    checkSpan(v, offset + 4, count * 2)
    for (let j = 0; j < count; j++) keepNative.add(u16(v, offset + 4 + j * 2))
  }
  const visited = new Set<number>(),
    scriptsSeen = new Set<number>()
  function languageSystem(at: number): void {
    if (visited.has(at)) return
    visited.add(at)
    const count = u16(v, at + 4),
      req = u16(v, at + 2),
      ids = Array.from({ length: count }, (_, i) => u16(v, at + 6 + 2 * i))
    if (req !== 0xffff) ids.push(req)
    const ls = ids.flatMap((id) => features.get(id) ?? [])
    if (ls.length) {
      lists.push(ls)
      for (const id of ls) indices.add(id)
    }
  }
  for (let i = 0; i < u16(v, sl); i++) {
    const at = sl + u16(v, sl + 2 + 6 * i + 4),
      def = u16(v, at),
      langs = u16(v, at + 2)
    if (scriptsSeen.has(at)) continue
    scriptsSeen.add(at)
    if (def) languageSystem(at + def)
    for (let j = 0; j < langs; j++) languageSystem(at + u16(v, at + 4 + 6 * j + 4))
  }
  const count = u16(v, ll),
    byId = new Map<number, Lookup>()
  let work = 0
  for (const id of [...indices].sort((a, b) => a - b)) {
    check(id < count)
    const l = ll + u16(v, ll + 2 + id * 2),
      t = u16(v, l),
      flags = u16(v, l + 2),
      subs = u16(v, l + 4)
    if ((t !== 2 && t !== 9) || (flags & ~9) !== 0 || keepNative.has(id)) continue
    const parts: Lookup = []
    let supported = true
    for (let j = 0; j < subs; j++) {
      let o = l + u16(v, l + 6 + j * 2)
      if (t === 9) {
        if (u16(v, o) !== 1 || u16(v, o + 2) !== 2) {
          supported = false
          break
        }
        o += u32(v, o + 4)
      }
      let part: Subtable
      try {
        part = pairPos(v, o, ng)
      } catch {
        supported = false
        break
      }
      work += part.kind === 'classes' ? ng * 2 + part.values.length : part.pairs.size
      check(work <= 5000000)
      parts.push(part)
    }
    if (!supported || !parts.length) continue
    byId.set(id, parts)
  }
  const seen = new Set<string>(),
    programs: Lookup[][] = []
  for (const ids of lists) {
    const ordered = [...new Set(ids)].filter((id) => byId.has(id)).sort((a, b) => a - b),
      key = ordered.join(',')
    if (!ordered.length || seen.has(key)) continue
    seen.add(key)
    programs.push(ordered.map((id) => byId.get(id)!))
  }
  return {
    programs,
    hasKern: indices.size > 0,
    ...(indices.size > byId.size && { converted: [...byId.keys()] })
  }
}

function kernLookups(v: DataView, ng: number): Lookup[] {
  const mac = u32(v, 0) === 0x10000
  check(mac || u16(v, 0) === 0)
  const n = mac ? u32(v, 4) : u16(v, 2),
    out: Lookup[] = []
  let offset = mac ? 8 : 4,
    work = 0
  check(n <= 1024)
  for (let s = 0; s < n; s++) {
    const len = mac ? u32(v, offset) : u16(v, offset + 2),
      cov = u16(v, offset + 4),
      fmt = mac ? cov & 255 : cov >>> 8
    check(len >= (mac ? 8 : 6))
    checkSpan(v, offset, len)
    const b = new DataView(v.buffer, v.byteOffset + offset, len)
    offset += len
    if (mac ? cov & 0x8000 : !(cov & 1)) continue
    check(mac ? !(cov & 0x6000) : !(cov & 0x0e))
    const h = mac ? 8 : 6
    if (fmt === 0) {
      const num = u16(b, h)
      work += num
      check(work <= MAX_CELLS)
      const pairs = new Map<number, number>()
      for (let i = 0; i < num; i++) {
        const at = h + 8 + i * 6,
          a = u16(b, at),
          c = u16(b, at + 2)
        if (mac && a === 0xffff && c === 0xffff && s16(b, at + 4) === 0) continue
        check(a < ng && c < ng)
        pairs.set(pairKey(a, c), s16(b, at + 4))
      }
      out.push([{ kind: 'pairs', pairs }])
      continue
    }
    if (fmt === 2) {
      const rowWidth = u16(b, h),
        lo = u16(b, h + 2),
        ro = u16(b, h + 4),
        valuesOffset = u16(b, h + 6)
      check(rowWidth >= 2 && rowWidth % 2 === 0)
      const cols = rowWidth / 2,
        first = new Int32Array(ng).fill(-1),
        second = new Uint16Array(ng)
      let maxRow = 0
      for (const [left, off] of [
        [true, lo],
        [false, ro]
      ] as const) {
        const gid = u16(b, off),
          cnt = u16(b, off + 2)
        check(gid + cnt <= ng)
        for (let i = 0; i < cnt; i++) {
          const value = u16(b, off + 4 + i * 2)
          if (left) {
            if (value === 0) continue
            const relative = mac ? value - valuesOffset : value
            check(relative >= 0 && relative % rowWidth === 0)
            const row = relative / rowWidth
            first[gid + i] = row
            maxRow = Math.max(maxRow, row)
          } else {
            check(value % 2 === 0 && value < rowWidth)
            second[gid + i] = value / 2
          }
        }
      }
      const cells = (maxRow + 1) * cols
      work += cells
      check(work <= MAX_CELLS)
      const values = new Int16Array(cells)
      for (let i = 0; i < cells; i++) values[i] = s16(b, valuesOffset + i * 2)
      out.push([{ kind: 'classes', first, second, cols, values }])
      continue
    }
    check(false)
  }
  return out
}
function lookupAmount(lookups: Lookup[], a: number, b: number, exceptions: boolean): number {
  let total = 0
  for (const lookup of lookups)
    for (const table of lookup) {
      if (table.kind === 'classes') {
        const row = table.first[a]
        if (row < 0) continue
        total += table.values[row * table.cols + table.second[b]]
        break
      }
      if (exceptions) {
        const v = table.pairs.get(pairKey(a, b))
        if (v !== undefined) {
          total += v
          break
        }
      }
    }
  return total
}

/** 按左右类及 coverage 的交集分组。同一 lookup 首个命中的子表生效，不同 lookup 的间距相加。 */
export function readFontKerning(
  data: ArrayBuffer,
  glyphs: FontImportGlyph[],
  fingerprint: string
): FontKerningPlan {
  const empty = (status: FontKerningPlan['status']): FontKerningPlan => ({
    status,
    fingerprint,
    groups: [],
    members: new Map(),
    pairs: []
  })
  try {
    const dv = new DataView(data),
      base = u32(dv, 0) === 0x74746366 ? u32(dv, 12) : 0
    const tables = new Map<string, DataView>()
    const n = u16(dv, base + 4)
    for (let i = 0; i < n; i++) {
      const p = base + 12 + 16 * i,
        name = tag(dv, p)
      if (['head', 'maxp', 'GPOS', 'kern'].includes(name))
        tables.set(name, new DataView(data, u32(dv, p + 8), u32(dv, p + 12)))
    }
    if (!tables.has('GPOS') && !tables.has('kern')) return empty('none')
    const em = u16(tables.get('head')!, 18),
      ng = u16(tables.get('maxp')!, 4)
    check(em > 0 && ng > 0)
    const gpos = tables.get('GPOS')
    const parsed = gpos
      ? gposLookups(gpos, ng)
      : { programs: [], hasKern: false, converted: undefined }
    let programs = parsed.programs
    if (!programs.length && parsed.hasKern) return empty('unsupported')
    if (!programs.length && tables.has('kern')) programs = [kernLookups(tables.get('kern')!, ng)]
    const lookups = [...new Set(programs.flat())]
    if (!lookups.length) return empty('none')
    const amount = (a: number, b: number, exceptions: boolean): number => {
      let result = 0
      for (const lookups of programs) {
        const n = lookupAmount(lookups, a, b, exceptions)
        if (n) {
          check(!result || result === n)
          result = n
        }
      }
      return result
    }
    const plan = empty('ready'),
      classTables = lookups.flat().filter((s): s is ClassTable => s.kind === 'classes')
    if (parsed.converted?.length) plan.convertedLookups = parsed.converted
    const byId = new Map(glyphs.map((g) => [g.fontSource.glyphIndex, g]))
    const groupsByMembers = new Map<string, string>()
    const group = (members: number[], side: 'first' | 'second'): string => {
      const key = members.join(','),
        g0 = byId.get(members[0])!,
        id =
          groupsByMembers.get(key) ??
          'fk-' + fingerprint + '-' + side + '-' + g0.fontSource.glyphIndex
      if (!groupsByMembers.has(key)) {
        groupsByMembers.set(key, id)
        const label = members
          .slice(0, 3)
          .map((i) => byId.get(i)!.char)
          .join(' ')
        plan.groups.push({
          id,
          name:
            (side === 'first' ? 'L' : 'R') +
            (plan.groups.length + 1) +
            ' · ' +
            label +
            (members.length > 3 ? '…' : '')
        })
      }
      for (const gid of members) {
        const c = byId.get(gid)!.char,
          m = plan.members.get(c) ?? {}
        m[side] = id
        plan.members.set(c, m)
      }
      return id
    }
    const partition = (side: 'first' | 'second'): number[][] => {
      const result = new Map<string, number[]>()
      for (const gid of byId.keys()) {
        const signature = classTables.map((t) => t[side][gid])
        if (side === 'first' && signature.every((i) => i < 0)) continue
        const key = signature.join(',')
        const ms = result.get(key) ?? []
        ms.push(gid)
        result.set(key, ms)
      }
      return [...result.values()]
    }
    const add = (
      left: string,
      right: string,
      raw: number,
      leftGroup = false,
      rightGroup = false
    ): void => {
      const adjustment = raw / em
      check(validGlyphGap(adjustment))
      check(plan.pairs.length < MAX_CELLS)
      plan.pairs.push({
        left,
        right,
        adjustment,
        ...(leftGroup && { leftGroup: true as const }),
        ...(rightGroup && { rightGroup: true as const })
      })
    }
    if (classTables.length) {
      check(classTables.length * byId.size <= 3000000)
      const left = partition('first'),
        right = partition('second')
      check(left.length * right.length * Math.max(1, lookups.flat().length) <= 4000000)
      const firstIds = new Map<number[], string>(),
        secondIds = new Map<number[], string>()
      const materialize = (members: number[], side: 'first' | 'second'): string => {
        const ids = side === 'first' ? firstIds : secondIds
        let id = ids.get(members)
        if (!id) {
          id = group(members, side)
          ids.set(members, id)
        }
        return id
      }
      for (const members of left)
        if (classTables.some((t) => t.first[members[0]] > 0)) materialize(members, 'first')
      for (const members of right)
        if (classTables.some((t) => t.second[members[0]] > 0)) materialize(members, 'second')
      for (const a of left)
        for (const b of right) {
          const v = amount(a[0], b[0], false)
          if (v) add(materialize(a, 'first'), materialize(b, 'second'), v, true, true)
        }
    }
    const allPairs = new Set<number>()
    for (const l of lookups)
      for (const t of l) if (t.kind === 'pairs') for (const key of t.pairs.keys()) allPairs.add(key)
    check(allPairs.size * Math.max(1, lookups.flat().length) <= 8000000)
    for (const key of allPairs) {
      const a = Math.floor(key / 65536),
        b = key % 65536,
        left = byId.get(a),
        right = byId.get(b)
      if (!left || !right) continue
      const real = amount(a, b, true)
      if (real !== amount(a, b, false)) add(left.char, right.char, real)
    }
    return plan.groups.length || plan.pairs.length ? plan : empty('none')
  } catch {
    return empty('unsupported')
  }
}

/** 同一文件再次导入不会撤销用户后来对群组、成员或数值的编辑。已有手工规则优先。 */
export function applyFontKerning(script: Script, plan: FontKerningPlan): void {
  if (plan.status !== 'ready') {
    delete script.importedKerning
    delete script.projectKerningLookups
    return
  }
  if (script.importedKerning === plan.fingerprint) return
  const previous = script.importedKerning
  if (previous) {
    // 成员若仍属于旧字体自动生成的群组，随新字体重新匹配。手工创建的群组和已编辑字距保留。
    const oldPrefix = 'fk-' + previous + '-'
    script.kerningPairs = (script.kerningPairs ?? []).filter(
      (rule) => rule.importedFrom !== previous
    )
    const keepGroups = new Set(
      script.kerningPairs.flatMap((p) => [
        ...(p.leftGroup ? [p.left] : []),
        ...(p.rightGroup ? [p.right] : [])
      ])
    )
    const remove = (id: string | undefined): boolean =>
      !!id && id.startsWith(oldPrefix) && !keepGroups.has(id)
    script.kerningGroups = (script.kerningGroups ?? []).filter((g) => !remove(g.id))
    for (const glyph of script.glyphs)
      if (glyph.kerningGroups) {
        if (remove(glyph.kerningGroups.first)) delete glyph.kerningGroups.first
        if (remove(glyph.kerningGroups.second)) delete glyph.kerningGroups.second
      }
  }
  const ids = new Set((script.kerningGroups ?? []).map((g) => g.id))
  const groups = plan.groups.filter((g) => !ids.has(g.id))
  if (groups.length) script.kerningGroups = [...(script.kerningGroups ?? []), ...groups]
  for (const glyph of script.glyphs) {
    const members = plan.members.get(glyph.char)
    if (members) glyph.kerningGroups = { ...members, ...glyph.kerningGroups }
  }
  const keys = new Set((script.kerningPairs ?? []).map(kerningRuleKey))
  const pairs = plan.pairs.filter((p) => !keys.has(kerningRuleKey(p)))
  if (pairs.length)
    script.kerningPairs = [
      ...(script.kerningPairs ?? []),
      ...pairs.map((p) => ({ ...p, importedFrom: plan.fingerprint }))
    ]
  if (plan.convertedLookups) script.projectKerningLookups = [...plan.convertedLookups]
  else delete script.projectKerningLookups
  script.importedKerning = plan.fingerprint
}

/** 复杂字体的显示副本：从 kern 特性的直接列表中拿掉已导入的 lookup。
 * 原始字节、其他特性与间接调用都保持完整，复杂书写系统仍可走原生定位。 */
export function fontWithRemainingKerning(
  data: ArrayBuffer,
  converted: readonly number[]
): ArrayBuffer {
  if (!converted.length) return data
  const tables = sfntTables(data),
    original = tables?.get('GPOS')
  if (!tables || !original) return data
  const copy = original.slice(),
    v = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
  const fl = u16(v, 6),
    count = u16(v, fl),
    done = new Set<number>(),
    skip = new Set(converted)
  for (let i = 0; i < count; i++) {
    const rec = fl + 2 + 6 * i,
      o = fl + u16(v, rec + 4)
    if (tag(v, rec) !== 'kern' || done.has(o)) continue
    done.add(o)
    let kept = 0
    const n = u16(v, o + 2)
    for (let j = 0; j < n; j++) {
      const id = u16(v, o + 4 + 2 * j)
      if (!skip.has(id)) v.setUint16(o + 4 + 2 * kept++, id)
    }
    v.setUint16(o + 2, kept)
  }
  tables.set('GPOS', copy)
  tables.delete('DSIG')
  return assembleSfnt(new DataView(data).getUint32(0), [...tables])
}
