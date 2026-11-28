export type ZoomAction = 'zoomIn' | 'zoomOut' | 'zoomReset'

/** Electron 的每一级以 1.2 为底数；快捷键一次移动半级。 */
export function nextZoomLevel(level: number, action: ZoomAction): number {
  if (action === 'zoomReset') return 0
  return Math.max(-4, Math.min(6, level + (action === 'zoomIn' ? 0.5 : -0.5)))
}
