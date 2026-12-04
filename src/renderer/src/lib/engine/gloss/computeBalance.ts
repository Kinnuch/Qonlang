import { matchNativeAdapter, type NativeGpuAdapter } from '../../../../../shared/gpu-adapters'
import { cpuSpanMask, type SpanBatch } from './spanScreen'
import { SpanDevice } from './spanWebGpu'

const MODE_KEY = 'qonlang.gloss.compute.mode.v1'
const BALANCE_KEY = 'qonlang.gloss.compute.balance.v1'
export type GpuMode = 'auto' | 'on' | 'off'
export interface Timing {
  spans: number
  cpuMs: number
  gpuMs: number
  cpuP90: number
  gpuP90: number
}
export interface Balance {
  signature: string
  threshold: number | null
  samples: Timing[]
}

export function discreteAdapter(
  vendor: string,
  architecture: string,
  description: string
): boolean {
  const label = [vendor, architecture, description].join(' ')
  if (/integrated|tegra|\bapu\b|vega \d+ graphics|apple gpu/i.test(description)) return false
  return (
    /\bnvidia\b|radeon\s+(rx|pro)\b|\barc\(?(?:tm)?\)?\s+[ab]\d{3}\b|\bnavi\d|\brdna\d+.*discrete/i.test(
      label
    ) && !/tegra/i.test(label)
  )
}
export function balancedThreshold(samples: readonly Timing[]): number | null {
  // 大批量的测量结果都支持优势才启用，临界处保留10%余量。
  let threshold: number | null = null
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i]
    if (s.gpuMs >= s.cpuMs * 0.9 || s.gpuP90 > s.cpuP90) break
    threshold = s.spans
  }
  return threshold
}
function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}
function save(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value)
  } catch {
    /* 禁用存储时仍允许本次设置。 */
  }
}
function storedMode(): GpuMode {
  const value = read(MODE_KEY)
  return value === 'off' || value === 'on' ? value : 'auto'
}
function storedBalance(signature: string): Balance | null {
  try {
    const data = JSON.parse(read(BALANCE_KEY) || 'null')
    if (
      !data ||
      data.signature !== signature ||
      !Array.isArray(data.samples) ||
      data.samples.length !== scales.length
    )
      return null
    if (
      !data.samples.every(
        (s: Timing) =>
          s &&
          [s.spans, s.cpuMs, s.cpuP90, s.gpuMs, s.gpuP90].every((n) => Number.isFinite(n) && n >= 0)
      )
    )
      return null
    if (data.threshold !== balancedThreshold(data.samples)) return null
    return data
  } catch {
    return null
  }
}
const scales = [4, 16, 64, 256, 1024, 2048, 4096]
function benchmarkBatch(count: number, length = 30): SpanBatch {
  const points = new Uint32Array(count * length * 2)
  let seed = 64071
  for (let i = 0; i < points.length / 2; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    points[i * 2] = 97 + ((seed >>> 16) % 26)
    points[i * 2 + 1] = (Math.floor(i / length) + 1) * length
  }
  return {
    points,
    spans: (count * length * (length + 1)) / 2,
    stride: Math.ceil(length / 32),
    words: new Map()
  }
}
export const computeState: {
  available: boolean
  checked: boolean
  discrete: boolean
  label: string
  signature: string
  mode: GpuMode
  balance: Balance | null
} = {
  available: false,
  checked: false,
  discrete: false,
  label: '',
  signature: '',
  mode: storedMode(),
  balance: null
}
const subscribers = new Set<() => void>()
const notify = (): void => {
  for (const fn of subscribers) fn()
}
export function onComputeChange(fn: () => void): () => void {
  subscribers.add(fn)
  return () => subscribers.delete(fn)
}
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key === MODE_KEY || event.key === null) computeState.mode = storedMode()
    if (event.key === BALANCE_KEY || event.key === null)
      computeState.balance = storedBalance(computeState.signature)
    if (event.key === MODE_KEY || event.key === BALANCE_KEY || event.key === null) notify()
  })
export function setGpuMode(mode: GpuMode): void {
  computeState.mode = mode
  save(MODE_KEY, mode)
  notify()
}
export const gpuEnabled = (): boolean =>
  computeState.available &&
  (computeState.mode === 'on' || (computeState.mode === 'auto' && computeState.discrete))
let adapter: GPUAdapter | null = null
let probe: Promise<void> | undefined
let opening: Promise<SpanDevice> | undefined
let epoch = 0
export function detectCompute(): Promise<void> {
  return (probe ??= (async () => {
    try {
      const found = await globalThis.navigator?.gpu?.requestAdapter({
        powerPreference: 'high-performance'
      })
      if (!found || found.info.isFallbackAdapter) return
      const info = found.info
      adapter = found
      computeState.available = true
      let adapters: NativeGpuAdapter[] = []
      try {
        adapters =
          ((await globalThis.window?.qianyuji?.invoke('app:gpuAdapters')) as NativeGpuAdapter[]) ??
          []
      } catch {
        /* 网页预览可独立检测 WebGPU。 */
      }
      const native = matchNativeAdapter(info.vendor, info.device, adapters)
      computeState.discrete = discreteAdapter(
        info.vendor,
        info.architecture,
        native?.name || info.description
      )
      computeState.label =
        native?.name ||
        info.description ||
        [info.vendor, info.architecture].filter(Boolean).join(' ') ||
        'WebGPU'
      const runtime = navigator.userAgent.match(/(?:Chrome|Electron)\/[\d.]+/g) ?? []
      computeState.signature = JSON.stringify([
        1,
        info.vendor,
        info.device,
        info.architecture,
        computeState.label,
        native?.driver ?? '',
        navigator.hardwareConcurrency,
        runtime
      ])
      computeState.balance = storedBalance(computeState.signature)
    } catch {
      /* 无适配器时走精确的 CPU 路径。 */
    } finally {
      computeState.checked = true
      notify()
    }
  })())
}
function failed(generation: number): void {
  if (generation !== epoch) return
  epoch++
  computeState.available = false
  adapter = null
  const unused = opening
  opening = undefined
  void unused?.then(
    (device) => device.close(),
    () => {}
  )
  probe = undefined
  notify()
}
async function getDevice(): Promise<SpanDevice> {
  if (!adapter) throw Error('GPU_UNAVAILABLE')
  const generation = epoch
  return (opening ??= SpanDevice.open(adapter, () => failed(generation))
    .then(async (device) => {
      try {
        // 每次创建设备均核对空位、命中位及跨 32 位的返回布局，包括尚未手动校准的首次使用。
        const batch = benchmarkBatch(3, 43),
          table = new Uint32Array(128)
        for (let i = 0; i < table.length; i++) table[i] = Math.imul(i + 1, 0x85ebca6b)
        const cpu = cpuSpanMask(table, batch),
          gpu = await device.masks(table, batch)
        if (gpu.length !== cpu.length || !cpu.every((v, i) => v === gpu[i]))
          throw Error('GPU_MISMATCH')
        return device
      } catch (error) {
        device.close()
        throw error
      }
    })
    .catch((error) => {
      failed(generation)
      throw error
    }))
}
/** 调度一次真实分词用的候选区间筛选；短句不会等待适配器发现或 GPU 编译。 */
export async function chooseSpanMasks(
  table: Uint32Array,
  batch: SpanBatch
): Promise<{ bits: Uint32Array; backend: 'cpu' | 'gpu' }> {
  const limit = computeState.balance ? computeState.balance.threshold : 262144
  if (!computeState.checked) void detectCompute()
  if (gpuEnabled() && limit !== null && batch.spans >= limit) {
    const generation = epoch
    try {
      const device = await getDevice()
      const bits = await device.masks(table, batch)
      return { bits, backend: 'gpu' }
    } catch {
      failed(generation)
    }
  }
  return { bits: cpuSpanMask(table, batch), backend: 'cpu' }
}
let calibrating = false
export async function calibrateCompute(
  signal: AbortSignal,
  progress: (n: number) => void
): Promise<Balance> {
  if (calibrating) throw Error('GPU_CALIBRATING')
  calibrating = true
  try {
    await detectCompute()
    signal.throwIfAborted()
    const signature = computeState.signature
    const device = await getDevice()
    const table = new Uint32Array(8192)
    for (let i = 0; i < table.length; i++) table[i] = Math.imul(i + 1, 0x85ebca6b) >>> 0
    const samples: Timing[] = []
    for (const count of scales) {
      signal.throwIfAborted()
      const batch = benchmarkBatch(count)
      const cpu = cpuSpanMask(table, batch)
      const gpu = await device.masks(table, batch)
      if (gpu.length !== cpu.length || !cpu.every((v, i) => v === gpu[i])) {
        device.close()
        failed(epoch)
        throw Error('GPU_MISMATCH')
      }
      const ct: number[] = [],
        gt: number[] = []
      for (let i = 0; i < 7; i++) {
        signal.throwIfAborted()
        const runCpu = (): void => {
          const a = performance.now()
          cpuSpanMask(table, batch)
          ct.push(performance.now() - a)
        }
        if (i % 2 === 0) runCpu()
        const a = performance.now()
        await device.masks(table, batch)
        gt.push(performance.now() - a)
        if (i % 2) runCpu()
      }
      ct.sort((a, b) => a - b)
      gt.sort((a, b) => a - b)
      samples.push({ spans: batch.spans, cpuMs: ct[3], gpuMs: gt[3], cpuP90: ct[6], gpuP90: gt[6] })
      progress(samples.length / scales.length)
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    signal.throwIfAborted()
    if (!computeState.available || computeState.signature !== signature) throw Error('GPU_CHANGED')
    const result = { signature, threshold: balancedThreshold(samples), samples }
    save(BALANCE_KEY, JSON.stringify(result))
    computeState.balance = result
    notify()
    return result
  } finally {
    calibrating = false
  }
}
