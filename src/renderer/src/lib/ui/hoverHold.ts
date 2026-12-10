export const HOVER_PIN_DELAY = 2000

/** 一次只保留一个悬停意图，取消、改目标或手动完成后旧计时不再提交。 */
export class HoverHold<T> {
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: T | null = null
  private serial = 0
  constructor(
    private changed: (value: T | null, serial: number) => void,
    private completed: (value: T) => void,
    private duration = HOVER_PIN_DELAY
  ) {}
  start(value: T, elapsed = 0): void {
    this.cancel()
    this.pending = value
    const serial = ++this.serial
    this.changed(value, serial)
    this.timer = setTimeout(
      () => {
        if (serial === this.serial) this.finish()
      },
      Math.max(0, this.duration - elapsed)
    )
  }
  finish(): void {
    const value = this.pending
    this.cancel()
    if (value !== null) this.completed(value)
  }
  cancel(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.pending === null) return
    this.pending = null
    this.changed(null, ++this.serial)
  }
}
