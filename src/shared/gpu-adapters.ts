export interface NativeGpuAdapter {
  active: boolean
  vendorId: number
  deviceId: number
  name: string
  driver: string
}
/** 只传显卡型号和驱动；完整的 Chromium 诊断包含系统与显示器资料。 */
export function gpuAdapters(info: unknown): NativeGpuAdapter[] {
  if (!info || typeof info !== 'object' || !('gpuDevice' in info) || !Array.isArray(info.gpuDevice))
    return []
  return info.gpuDevice.flatMap((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.vendorId !== 'number' ||
      typeof item.deviceId !== 'number'
    )
      return []
    return [
      {
        active: item.active === true,
        vendorId: item.vendorId,
        deviceId: item.deviceId,
        name: typeof item.deviceString === 'string' ? item.deviceString : '',
        driver: typeof item.driverVersion === 'string' ? item.driverVersion : ''
      }
    ]
  })
}
export function matchNativeAdapter(
  vendor: string,
  device: string,
  adapters: NativeGpuAdapter[]
): NativeGpuAdapter | undefined {
  const key = vendor.toLowerCase()
  const id = key.includes('nvidia')
    ? 0x10de
    : key.includes('amd') || key.includes('ati')
      ? 0x1002
      : key.includes('intel')
        ? 0x8086
        : key.includes('apple')
          ? 0x106b
          : 0
  if (!id) return
  let list = adapters.filter((a) => a.vendorId === id && a.name)
  if (/^(?:0x)?[0-9a-f]{4}$/i.test(device))
    list = list.filter((a) => a.deviceId === parseInt(device.replace(/^0x/i, ''), 16))
  const active = list.find((a) => a.active)
  // 同厂牌多卡而无法确定 WebGPU 实际选择时只采用浏览器提供的信息。
  if (new Set(list.map((a) => a.deviceId)).size > 1) return
  return active ?? list[0]
}
