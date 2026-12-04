import { describe, it, expect } from 'vitest'
import {
  normalizeWorkspaceState,
  normalizeWorkspaceTransfer,
  workspaceMemory
} from '../../src/shared/workspace'
const position = {
  view: { kind: 'sentence', id: 'qa-sentence', bench: '1' },
  languageId: 'qa-language',
  search: 'source==public',
  scroll: 300,
  inspectorOpen: true,
  inspectorScroll: 72,
  editor: { selector: '#qa-public', start: 4, end: 9, direction: 'backward', top: 18, left: 0 },
  scrolls: [],
  memory: workspaceMemory('corpus', { selectedId: 'qa-sentence', lang: 'qa-language' })
}
describe('工作区位置与模块交接', () => {
  it('旧版的页签顺序和空页签均不影响原模块及位置恢复', () => {
    const old = { version: 1, projectId: 'qa', section: 'corpus', views: { corpus: position } }
    const expected = normalizeWorkspaceState(old, 'qa')
    expect(expected?.section).toBe('corpus')
    expect(normalizeWorkspaceState({ ...old, tabs: ['docs', 'lexicon'] }, 'qa')).toEqual(expected)
    expect(normalizeWorkspaceState({ ...old, tabs: [] }, 'qa')).toEqual(expected)
  })
  it('保留光标、筛选与工作台草稿，但持久位置不收草稿正文', () => {
    let nested: unknown = { form: 'qa-public', pieceId: 'qa-piece' }
    for (let i = 0; i < 12; i++) nested = { part: nested }
    const bench = {
      targetId: 'qa-sentence',
      initial: 'public translation',
      saved: {
        translation: 'public translation',
        words: [{ id: 'qa-word', config: nested }],
        free: 'public draft',
        selectedId: 'qa-word'
      }
    }
    const transfer = normalizeWorkspaceTransfer('corpus', {
      position,
      benchJson: JSON.stringify(bench)
    })!
    expect(transfer.position.editor).toEqual(position.editor)
    expect(JSON.parse(transfer.benchJson!)).toEqual(bench)
    expect(workspaceMemory('corpus', { bench })).not.toHaveProperty('bench')
    expect(
      normalizeWorkspaceTransfer('lexicon', { position, benchJson: JSON.stringify(bench) })
    ).not.toHaveProperty('benchJson')
    expect(normalizeWorkspaceTransfer('corpus', null)).toBeNull()
  })
  it('工作台的合法特殊ID选择不被当成对象原型字段过滤', () => {
    const bench = JSON.parse(
      '{"targetId":null,"initial":"public","saved":{"words":[{"id":"word","own":{"lpKey":"lp","picks":{"constructor":"a","__proto__":"b","prototype":"c"}}}]}}'
    )
    const transfer = normalizeWorkspaceTransfer('corpus', {
      position,
      benchJson: JSON.stringify(bench)
    })!
    const actual = JSON.parse(transfer.benchJson!).saved.words[0].own.picks
    expect(Object.keys(actual)).toEqual(['constructor', '__proto__', 'prototype'])
    expect(actual.__proto__).toBe('b')
    expect({}).not.toHaveProperty('polluted')
    expect(normalizeWorkspaceTransfer('corpus', { position, benchJson: '{bad' })).toBeNull()
  })
})
