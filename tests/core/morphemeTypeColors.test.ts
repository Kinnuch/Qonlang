import { describe, expect, it } from 'vitest'
import { createProject } from '$lib/core/factory'
import { normalizeMorphemeTypeColors, setMorphemeTypeColor } from '$lib/core/lexemeColors'
import {
  parseProject,
  projectToFolder,
  projectFromFolder,
  serializeProject
} from '$lib/core/serialize'

const project = () =>
  createProject({ name: 'Colors', template: 'blank', uiLocale: 'en', appVersion: '1' })
describe('语素类型配色', () => {
  it('按类型存储，和同名语素标签独立，在JSON与文件夹格式中均可读回', () => {
    const p = project()
    p.settings.lexiconTagColors = { prefix: '#ffffff' }
    expect(setMorphemeTypeColor(p, 'prefix', '#abc')).toBe(true)
    expect(setMorphemeTypeColor(p, 'root', '#543210')).toBe(true)
    for (const q of [parseProject(serializeProject(p)), projectFromFolder(projectToFolder(p))]) {
      expect(q.settings.morphemeTypeColors).toEqual({ prefix: '#aabbcc', root: '#543210' })
      expect(q.settings.lexiconTagColors).toEqual({ prefix: '#ffffff' })
    }
    expect(setMorphemeTypeColor(p, 'prefix', undefined)).toBe(true)
    expect(p.settings.morphemeTypeColors).toEqual({ root: '#543210' })
    expect(setMorphemeTypeColor(p, 'root', undefined)).toBe(true)
    expect(p.settings.morphemeTypeColors).toBeUndefined()
  })
  it('旧工程跟随主题，非法颜色/未知类型不进入样式，只读工程不改写', () => {
    const p = project()
    expect(parseProject(serializeProject(p)).settings.morphemeTypeColors).toBeUndefined()
    expect(
      normalizeMorphemeTypeColors({
        prefix: 'url(foo)',
        root: '#f00',
        other: '#fff',
        unknown: '#afa'
      })
    ).toEqual({ root: '#ff0000', other: '#ffffff' })
    expect(normalizeMorphemeTypeColors([])).toBeUndefined()
    expect(setMorphemeTypeColor(p, 'root', 'garbage')).toBe(false)
    p.meta.readOnly = true
    expect(setMorphemeTypeColor(p, 'root', '#123')).toBe(false)
  })
})
