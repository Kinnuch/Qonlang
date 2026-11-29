import { describe, it, expect } from 'vitest'
import { alignToneBars, toneBarsIPA, toneBarGeometry } from '$lib/core/toneBars'
import type { ToneRealization } from '$lib/core/toneFlow'
import type { ToneContour } from '$lib/core/toneModel'
import { createProject } from '$lib/core/factory'
import {
  parseProject,
  serializeProject,
  projectFromFolder,
  projectToFolder
} from '$lib/core/serialize'
function realization(
  units: string[],
  surface: ToneContour[],
  following?: ToneContour
): ToneRealization {
  return {
    source: 'flow',
    label: 'QA',
    unit: 'syllable',
    units,
    underlying: surface.map((r) => [...r]),
    surface,
    toneIds: units.map(() => null),
    arrow: { mode: 'auto' },
    trace: [],
    diagnostics: [],
    following
  }
}
describe('pitch overbars align to the real IPA text', () => {
  it('uses exact UTF-16 offsets without replacing marks or boundaries', () => {
    const r = realization(['ãː', 'kaˑ'], [[5], [1]]),
      text = 'ˈãː·kaˑ',
      a = alignToneBars(text, r)
    expect(a.aligned).toBe(true)
    expect(a.units.map((u) => text.slice(u.start, u.end))).toEqual(r.units)
    expect(a.units.map((u) => u.start)).toEqual([1, 5])
  })
  it('supports supplementary symbols and a multi-codepoint stress prefix', () => {
    const r = realization(['😀a', 'ka'], [[5], [1]]),
      text = '^^😀a·ka'
    const a = alignToneBars(text, r)
    expect(a.units[0]).toMatchObject({ start: 2, end: 5 })
    expect(a.units.map((u) => text.slice(u.start, u.end))).toEqual(r.units)
  })
  it('does not invent partial bars when a unit cannot be matched', () => {
    const a = alignToneBars('aː', realization(['missing'], [[5]]))
    expect(a.aligned).toBe(false)
    expect(a.units).toEqual([])
    expect(toneBarGeometry(a, [], 10).bars).toEqual([])
  })
  it.each([
    ['kwe˥˩', ['kwe'], [[5, 1]], 'kwe'],
    ['wa˥', ['wa'], [[5, 5]], 'wa'],
    ['ˈãː·kaˑ', ['ãː', 'kaˑ'], [[5], [1]], 'ˈãː·kaˑ']
  ])(
    'moves only represented Chao letters out of display in %s',
    (text, units, surface, expected) => {
      const r = realization(units as string[], surface as ToneContour[]),
        before = JSON.stringify(r)
      expect(toneBarsIPA(text as string, r)).toBe(expected)
      expect(JSON.stringify(r)).toBe(before)
    }
  )
  it('draws an H run over the measured word units and joins a boundary gap', () => {
    const a = alignToneBars('ka·ma', realization(['ka', 'ma'], [[5], [5]])),
      g = toneBarGeometry(
        a,
        [
          { left: 3, right: 23 },
          { left: 29, right: 49 }
        ],
        10
      )
    expect(g.bars.filter((b) => !b.bridge).map((b) => [b.x1, b.x2, b.unit])).toEqual([
      [3, 23, 1],
      [29, 49, 2]
    ])
    expect(g.bars.find((b) => b.bridge)).toMatchObject({ x1: 23, x2: 29 })
    expect(g.drops).toEqual([])
  })
  it('does not add zero-width bridge strokes for contiguous units', () => {
    const a = alignToneBars('kama', realization(['ka', 'ma'], [[5], [5]]))
    expect(
      toneBarGeometry(
        a,
        [
          { left: 0, right: 20 },
          { left: 20, right: 40 }
        ],
        10
      ).bars
    ).toHaveLength(2)
  })
  it('distinguishes word-final fall from flat continuation at the right edge', () => {
    const make = (after: number) =>
      toneBarGeometry(
        alignToneBars('koro', realization(['ko', 'ro'], [[1], [5]], [after])),
        [
          { left: 0, right: 20 },
          { left: 20, right: 40 }
        ],
        10
      )
    expect(make(1).drops).toEqual([{ unit: 2, x: 40, y1: 8, y2: 12 }])
    expect(make(5).drops).toEqual([])
  })
  it('splits a long unit internally for HL while keeping the text whole', () => {
    const r = realization(['aː'], [[5, 1]]),
      a = alignToneBars('aː', r),
      g = toneBarGeometry(a, [{ left: 10, right: 50 }], 10)
    expect(g.bars).toEqual([{ unit: 1, x1: 10, x2: 30, y: 8, level: 5 }])
    expect(g.drops).toEqual([{ unit: 1, x: 30, y1: 8, y2: 12 }])
    expect(r.units).toEqual(['aː'])
  })
  it('preserves separate heights and drops for multi-level HML', () => {
    const a = alignToneBars('aː', realization(['aː'], [[5, 3, 1]])),
      g = toneBarGeometry(a, [{ left: 0, right: 60 }], 10)
    expect(g.bars.map((b) => b.level)).toEqual([5, 3])
    expect(g.bars.map((b) => b.y)).toEqual([4, 7])
    expect(g.drops.map((d) => d.x)).toEqual([20, 40])
  })
  it('does not interpret an explicitly untoned neighbor as a following low tone', () => {
    const a = alignToneBars('kama', realization(['ka', 'ma'], [[5], [null]], [1]))
    expect(
      toneBarGeometry(
        a,
        [
          { left: 0, right: 20 },
          { left: 20, right: 40 }
        ],
        10
      ).drops
    ).toEqual([])
  })
  it('allows actual RTL unit ranges without reversing source text', () => {
    const r = realization(['كا'], [[5, 1]]),
      a = alignToneBars('كا', r),
      g = toneBarGeometry(a, [{ left: 10, right: 50, rtl: true }], 10)
    expect(g.bars[0]).toMatchObject({ x1: 50, x2: 30 })
    expect(g.drops[0].x).toBe(30)
    expect(r.units[0]).toBe('كا')
  })
  it('leaves old projects on their previous default and roundtrips only the new display option', () => {
    const p = createProject({
      name: 'Bars format',
      template: 'blank',
      appVersion: '1.1.3',
      uiLocale: 'en'
    })
    expect(p.languages[0].prosody.pitchDisplay).toBeUndefined()
    p.languages[0].prosody.pitchDisplay = 'bars'
    expect(parseProject(serializeProject(p)).languages[0].prosody.pitchDisplay).toBe('bars')
    expect(projectFromFolder(projectToFolder(p)).languages[0].prosody.pitchDisplay).toBe('bars')
  })
})
