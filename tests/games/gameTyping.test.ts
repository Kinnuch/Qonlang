import { describe, expect, it } from 'vitest'
import { appendGameLetters, gameShortcut, type GameDraft } from '$lib/games/gameTyping'

function empty(): GameDraft {
  return { picked: [], pending: '' }
}

describe('拼词和猜词的键盘录入', () => {
  it('保留手选的重复字母块，已用和已选的块不应再计一次', () => {
    const pool = ['t', null, 't', 'a']
    const chosen = { picked: [2], pending: '' }
    const result = appendGameLetters(chosen, 'TTa', pool, pool.length, true)
    expect(result).toEqual({ picked: [2, 0, 3], pending: '' })
    expect(chosen).toEqual({ picked: [2], pending: '' })
  })
  it('猜词可重复同一个键，最后一格也能继续拼成多合字母', () => {
    const keys = ['a', 't', 'h', 'th']
    const draft = appendGameLetters(empty(), 'aaT', keys, 3, false)
    expect(draft.picked).toEqual([0, 0, 1])
    expect(appendGameLetters(draft, 'HA', keys, 3, false)).toEqual({
      picked: [0, 0, 3],
      pending: ''
    })
  })
  it('前缀不是候选字母时等待下一键，错误的前缀不影响后续输入', () => {
    const pool = ['tsh', 'a', null]
    const partial = appendGameLetters(empty(), 'Ts', pool, 3, true)
    expect(partial).toEqual({ picked: [], pending: 'Ts' })
    expect(appendGameLetters(partial, 'h', pool, 3, true)).toEqual({ picked: [0], pending: '' })
    expect(appendGameLetters(partial, 'a', pool, 3, true)).toEqual({ picked: [1], pending: '' })
  })
  it('输入时从短到长合并，退还被替换的字母块', () => {
    const pool = ['t', 's', 'tsh', 'a']
    const result = appendGameLetters(empty(), 'tShTsA', pool, 4, true)
    expect(result).toEqual({ picked: [2, 0, 1, 3], pending: '' })
  })
  it('拼词和猜词按规范等价识别重音、附标及补充平面字符', () => {
    const pool = ['e', 'é', 'a\u0301', '𐒀', '中']
    expect(appendGameLetters(empty(), 'éÁ𐒀中', pool, 5, true)).toEqual({
      picked: [1, 2, 3, 4],
      pending: ''
    })
    const base = appendGameLetters(empty(), 'e', pool, 5, true)
    expect(appendGameLetters(base, '\u0301', pool, 5, true)).toEqual({ picked: [1], pending: '' })
  })
  it('不截取系统快捷键、输入法选字或已消费的事件', () => {
    for (const event of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { isComposing: true },
      { keyCode: 229 },
      { defaultPrevented: true }
    ]) {
      expect(gameShortcut(event as KeyboardEvent)).toBe(true)
    }
    expect(gameShortcut({ shiftKey: true, keyCode: 65 } as KeyboardEvent)).toBe(false)
  })
})
