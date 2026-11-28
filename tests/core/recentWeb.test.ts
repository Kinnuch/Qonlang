import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecentEntry } from '$lib/platform/types'

const values = new Map<string, string>()
beforeEach(() => {
  values.clear()
  vi.stubGlobal('window', { addEventListener: vi.fn() })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  })
})
afterEach(() => vi.unstubAllGlobals())
const entries: RecentEntry[] = [
  { name: 'Same display name', path: null, handleKey: 'handle:a', openedAt: 'a' },
  { name: 'Same display name', path: null, handleKey: 'handle:b', openedAt: 'b' }
]
describe('网页最近工程管理能力', () => {
  it('不假装能重命名/移动/回收系统文件，原有记录与句柄保持不变', async () => {
    const { webPlatform } = await import('$lib/platform/web')
    values.set('qianyuji.recent', JSON.stringify(entries))
    for (const action of ['rename', 'move', 'trash', 'reveal'] as const)
      expect(
        await webPlatform.manageRecent({ action, entry: entries[0], confirmed: true, name: 'new' })
      ).toEqual({ ok: false, error: 'desktop-only' })
    expect(await webPlatform.getRecent()).toEqual(entries)
  })
  it('只能移除选中的同一条最近记录，不按同名误删其他工程', async () => {
    const { webPlatform } = await import('$lib/platform/web')
    values.set('qianyuji.recent', JSON.stringify(entries))
    expect(await webPlatform.manageRecent({ action: 'remove', entry: entries[0] })).toEqual({
      ok: true
    })
    expect(await webPlatform.getRecent()).toEqual([entries[1]])
    expect(
      await webPlatform.manageRecent({
        action: 'remove',
        entry: { ...entries[1], openedAt: 'old' }
      })
    ).toEqual({ ok: false, error: 'not-recent' })
  })
})
