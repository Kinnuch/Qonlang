import { afterEach, describe, expect, it, vi } from 'vitest'
import { HoverHold } from '$lib/ui/hoverHold'

afterEach(() => vi.useRealTimers())
describe('component hover hold', () => {
  it('commits only after the full two seconds', () => {
    vi.useFakeTimers()
    const completed = vi.fn(),
      changed = vi.fn(),
      hold = new HoverHold(changed, completed)
    hold.start({ index: 0 })
    vi.advanceTimersByTime(1999)
    expect(completed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(completed).toHaveBeenCalledExactlyOnceWith({ index: 0 })
    expect(changed.mock.calls.at(-1)?.[0]).toBeNull()
  })
  it('counts the pending word-card display time toward the two-second hold', () => {
    vi.useFakeTimers()
    const complete = vi.fn()
    const hold = new HoverHold(() => {}, complete)
    hold.start('first word', 280)
    vi.advanceTimersByTime(1719)
    expect(complete).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(complete).toHaveBeenCalledExactlyOnceWith('first word')
  })
  it('leaving or closing cancels the pending intent', () => {
    vi.useFakeTimers()
    const completed = vi.fn(),
      hold = new HoverHold(vi.fn(), completed)
    hold.start(0)
    vi.advanceTimersByTime(1500)
    hold.cancel()
    vi.advanceTimersByTime(3000)
    expect(completed).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('restores a complete delay for a new component, including identical record IDs at different positions', () => {
    vi.useFakeTimers()
    const completed = vi.fn(),
      hold = new HoverHold(vi.fn(), completed)
    hold.start({ id: 'same', index: 0 })
    vi.advanceTimersByTime(1900)
    hold.start({ id: 'same', index: 2 })
    vi.advanceTimersByTime(1900)
    expect(completed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(completed).toHaveBeenCalledExactlyOnceWith({ id: 'same', index: 2 })
  })
  it('clicking progress commits once and removes the timer', () => {
    vi.useFakeTimers()
    const completed = vi.fn(),
      hold = new HoverHold(vi.fn(), completed)
    hold.start(1)
    vi.advanceTimersByTime(200)
    hold.finish()
    hold.finish()
    vi.advanceTimersByTime(3000)
    expect(completed).toHaveBeenCalledExactlyOnceWith(1)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('does not let a canceled old hold pin a newly opened card', () => {
    vi.useFakeTimers()
    const completed = vi.fn(),
      hold = new HoverHold(vi.fn(), completed)
    hold.start('old')
    vi.advanceTimersByTime(900)
    hold.cancel()
    hold.start('new')
    vi.advanceTimersByTime(1100)
    expect(completed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(900)
    expect(completed).toHaveBeenCalledExactlyOnceWith('new')
  })
})
