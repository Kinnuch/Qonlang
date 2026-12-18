/** UTF-8、无压缩的 ZIP。既可存放逐条导出的文本，也可容纳图片和工作簿中的二进制条目。 */
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  return crc >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

/** 路径使用斜杠分隔的相对路径。遇到不安全路径或需要 ZIP64 的尺寸时整体拒绝，避免输出损坏的包。 */
export function zipFiles(files: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
  const encoder = new TextEncoder()
  const names = Object.keys(files)
  if (names.length >= 0xffff) throw new RangeError('ZIP64')
  let localSize = 0,
    centralSize = 0
  const entries = names.map((path) => {
    if (
      /[\\:\p{Cc}]/u.test(path) ||
      path.split('/').some((part) => !part || part === '.' || part === '..')
    )
      throw new RangeError('ZIP path')
    const name = encoder.encode(path)
    if (name.length > 0xffff) throw new RangeError('ZIP path')
    const item = files[path]
    const body = typeof item === 'string' ? encoder.encode(item) : item
    const offset = localSize
    localSize += 30 + name.length + body.length
    centralSize += 46 + name.length
    if (localSize + centralSize + 22 >= 0xffffffff) throw new RangeError('ZIP64')
    return { name, body, offset, crc: crc32(body) }
  })
  const bytes = new Uint8Array(localSize + centralSize + 22)
  const view = new DataView(bytes.buffer)
  let at = 0
  const u16 = (value: number): void => {
    view.setUint16(at, value, true)
    at += 2
  }
  const u32 = (value: number): void => {
    view.setUint32(at, value, true)
    at += 4
  }
  const write = (data: Uint8Array): void => {
    bytes.set(data, at)
    at += data.length
  }
  for (const central of [false, true]) {
    for (const { name, body, offset, crc } of entries) {
      u32(central ? 0x02014b50 : 0x04034b50)
      if (central) u16(20)
      u16(20)
      u16(0x0800) // 位 11 指明名称为 UTF-8
      u16(0)
      u16(0)
      u16(0x21) // 1980-01-01，保证同一份输入可重复生成
      u32(crc)
      u32(body.length)
      u32(body.length)
      u16(name.length)
      u16(0)
      if (central) {
        u16(0)
        u16(0)
        u16(0)
        u32(0)
        u32(offset)
      }
      write(name)
      if (!central) write(body)
    }
  }
  u32(0x06054b50)
  u16(0)
  u16(0)
  u16(entries.length)
  u16(entries.length)
  u32(centralSize)
  u32(localSize)
  u16(0)
  return bytes
}
