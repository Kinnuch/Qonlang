import { assembleSfnt } from './fontWriter'

/** 解出 WOFF 1 的原始表，再走与 TTF/OTF 完全相同的字形、字偶与别名导入。 */
export const MAX_FONT_BYTES = 64 * 1024 * 1024

/** 在启动解码器前检查声明的 sfnt 和 Brotli 表流长度，限制伪造头的内存开销。 */
export function validateWoff2(data: ArrayBuffer): void {
  const v = new DataView(data)
  if (
    data.byteLength < 48 ||
    data.byteLength > MAX_FONT_BYTES ||
    v.getUint32(0) !== 0x774f4632 ||
    v.getUint32(8) !== data.byteLength
  )
    throw new Error('Invalid WOFF2 header')
  const count = v.getUint16(12),
    decoded = v.getUint32(16),
    compressed = v.getUint32(20)
  if (
    !count ||
    count > 4095 ||
    decoded < 12 + 16 * count ||
    decoded > MAX_FONT_BYTES ||
    compressed > data.byteLength - 48
  )
    throw new Error('Invalid WOFF2 size')
  let pos = 48,
    original = 12 + count * 16,
    transformed = 0
  const number = (): number => {
    let n = 0
    for (let i = 0; i < 5; i++) {
      const b = v.getUint8(pos++)
      if ((i === 0 && b === 128) || n > 0x1ffffff) throw new Error('Invalid WOFF2 table length')
      n = n * 128 + (b & 127)
      if (b < 128) return n
    }
    throw new Error('Invalid WOFF2 table length')
  }
  for (let i = 0; i < count; i++) {
    const flags = v.getUint8(pos++)
    let name = flags & 63
    if (name === 63) {
      const tag = v.getUint32(pos)
      pos += 4
      if (tag === 0x676c7966) name = 10
      else if (tag === 0x6c6f6361) name = 11
    }
    const len = number(),
      ver = flags >>> 6,
      hasTransform = name === 10 || name === 11 ? ver !== 3 : ver !== 0
    original += Math.ceil(len / 4) * 4
    transformed += hasTransform ? number() : len
    if (original > MAX_FONT_BYTES || transformed > MAX_FONT_BYTES)
      throw new Error('WOFF2 exceeds the decoded size limit')
  }
  if (pos + compressed > data.byteLength) throw new Error('Incomplete WOFF2')
}

export function decodeWoff2(data: ArrayBuffer): Promise<ArrayBuffer> {
  validateWoff2(data)
  const worker = new Worker(new URL('./woff2Worker.ts', import.meta.url))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.terminate()
      reject(new Error('WOFF2 decoding timed out'))
    }, 20000)
    const stop = (): void => {
      clearTimeout(timer)
      worker.terminate()
    }
    worker.onerror = (e) => {
      stop()
      reject(new Error(e.message || 'Cannot decode WOFF2'))
    }
    worker.onmessage = (e: MessageEvent<ArrayBuffer | null>) => {
      stop()
      if (
        e.data instanceof ArrayBuffer &&
        e.data.byteLength > 0 &&
        e.data.byteLength <= MAX_FONT_BYTES
      )
        resolve(e.data)
      else reject(new Error('Cannot decode WOFF2'))
    }
    try {
      worker.postMessage(data)
    } catch (error) {
      stop()
      reject(error)
    }
  })
}

export async function unpackWoff(data: ArrayBuffer): Promise<ArrayBuffer> {
  const dv = new DataView(data)
  if (dv.getUint32(0) === 0x774f4632) return decodeWoff2(data)
  if (dv.getUint32(0) !== 0x774f4646) return data
  const count = dv.getUint16(12),
    size = dv.getUint32(16),
    flavor = dv.getUint32(4)
  if (
    ![0x10000, 0x4f54544f, 0x74727565].includes(flavor) ||
    dv.getUint32(8) !== data.byteLength ||
    count === 0 ||
    44 + count * 20 > data.byteLength ||
    size > MAX_FONT_BYTES
  )
    throw new Error('Invalid WOFF directory')
  const tables: [string, Uint8Array][] = []
  let used = 12 + count * 16
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20,
      name = String.fromCharCode(...new Uint8Array(data, at, 4)),
      off = dv.getUint32(at + 4),
      packed = dv.getUint32(at + 8),
      len = dv.getUint32(at + 12)
    used += len + 3 - ((len + 3) % 4)
    if (used > size || packed > len || off + packed > data.byteLength)
      throw new Error('Invalid WOFF table')
    const bytes = new Uint8Array(data, off, packed)
    if (packed === len) {
      tables.push([name, bytes])
      continue
    }
    const reader = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream('deflate'))
      .getReader()
    const out = new Uint8Array(len)
    let cursor = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (cursor + value.length > len) throw new Error('Invalid WOFF decompressed length')
        out.set(value, cursor)
        cursor += value.length
      }
    } finally {
      await reader.cancel()
    }
    if (cursor !== len) throw new Error('Incomplete WOFF table')
    tables.push([name, out])
  }
  if (used !== size) throw new Error('Invalid WOFF length')
  return assembleSfnt(flavor, tables)
}
