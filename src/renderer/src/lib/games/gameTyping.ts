/** 游戏输入沿用屏幕按键的索引。拼词的同一块字母只能用一次，猜词的按键则可重复用。 */
export interface GameDraft {
  picked: number[]
  pending: string
}

const fold = (text: string): string => text.toLocaleLowerCase().normalize('NFD')

/**
 * 每次仅尝试扩展草稿末尾，保持其余手选字母块的身份与顺序。
 * 如 t 和 th 都存在，先用 t，接着输入 h 时把它换成 th，最后一格也能合并。
 * 只有 th 没有 t 时，保留前缀等待下一键。组合附标与预组字符按同一写法匹配。
 */
export function appendGameLetters(
  draft: GameDraft,
  text: string,
  tiles: readonly (string | null)[],
  size: number,
  unique: boolean
): GameDraft {
  const keys = tiles.map((t) => (t ? fold(t) : ''))
  let { picked, pending } = draft
  // 单次输入（如粘贴）无需扫描超出一局可能使用的字符。
  const max = keys.reduce((n, key) => Math.max(n, key.length), 0)
  for (const ch of text.normalize('NFC').slice(0, Math.max(size * max, 1))) {
    let tail = pending + ch
    let match: GameDraft | undefined
    let prefix = false
    for (let start = picked.length; start >= 0; start--) {
      const needle = fold(tail)
      if (needle.length > max) break
      if (start < size) {
        const available = (i: number): boolean =>
          !unique || start === 0 || picked.lastIndexOf(i, start - 1) === -1
        const at = keys.findIndex((k, i) => k === needle && available(i))
        if (at >= 0) match = { picked: [...picked.slice(0, start), at], pending: '' }
        else if (keys.some((k, i) => k.startsWith(needle) && available(i))) prefix = true
      }
      if (!start) break
      tail = (tiles[picked[start - 1]] ?? '') + tail
    }
    if (match) {
      picked = match.picked
      pending = ''
    } else if (prefix) pending += ch
    else if (pending) {
      // 上个尚未拼完整的字母不应卡住之后的合法输入。
      const next = appendGameLetters({ picked, pending: '' }, ch, tiles, size, unique)
      picked = next.picked
      pending = next.pending
    }
  }
  return { picked, pending }
}

export function gameShortcut(event: KeyboardEvent): boolean {
  return (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.isComposing ||
    event.keyCode === 229
  )
}
