import { describe, expect, it } from 'vitest'
import { createProject } from '$lib/core/factory'
import type { Paradigm } from '$lib/core/model'
import { orderedParadigmPos, setParadigmPosBound } from '$lib/core/paradigmBindings'
import { ownParadigmIds } from '$lib/core/pos'
import { parseProject, serializeProject } from '$lib/core/serialize'
const createParadigm = (id: string): Paradigm => ({
  id,
  name: { zh: id },
  variants: [],
  dimensionIds: [],
  disabledSlots: [],
  generators: {},
  inheritsFrom: null
})

describe('构形绑定词类的列表顺序', () => {
  it('旧绑定置顶，之后保持实际勾选先后且不重排项目词类', () => {
    const project = createProject({
      name: 'Bindings',
      template: 'blank',
      uiLocale: 'zh',
      appVersion: '1.2.0'
    })
    const para = createParadigm('test')
    const positions = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      name: { zh: id },
      abbr: id,
      paradigmId: null
    }))
    project.posList = positions
    project.paradigms = [para]
    setParadigmPosBound(project, para, positions[2], true)
    setParadigmPosBound(project, para, positions[0], true)
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(project.posList.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd'])
    setParadigmPosBound(project, para, positions[2], false)
    setParadigmPosBound(project, para, positions[2], true)
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['a', 'c', 'b', 'd'])
    const saved = parseProject(serializeProject(project))
    expect(orderedParadigmPos(saved, saved.paradigms[0]).map((x) => x.id)).toEqual([
      'a',
      'c',
      'b',
      'd'
    ])
    expect(ownParadigmIds(positions[0])).toEqual([para.id])
  })
  it('忽略已失效或重复的顺序项，未配置的旧项目只沿原顺序排列已绑定项', () => {
    const project = createProject({
      name: 'Old',
      template: 'blank',
      uiLocale: 'zh',
      appVersion: '1.2.0'
    })
    const para = createParadigm('test')
    project.posList = ['a', 'b', 'c'].map((id) => ({
      id,
      name: {},
      abbr: id,
      paradigmId: id === 'b' ? null : para.id
    }))
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['a', 'c', 'b'])
    para.boundPosOrder = ['missing', 'c', 'c', 'b']
    expect(orderedParadigmPos(project, para).map((x) => x.id)).toEqual(['c', 'a', 'b'])
  })
})
