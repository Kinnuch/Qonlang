// 上游包的 CommonJS 入口只为 Node 导出运行时。浏览器依照 Emscripten 的经典 worker
// 接口预先提供 Module，再加载已随应用打包的绑定脚本。保留应用原有 CSP。
import bindingUrl from 'wawoff2/build/decompress_binding.js?url'
interface WoffRuntime {
  decompress?: (input: Uint8Array) => Uint8Array | false
  onRuntimeInitialized(): void
  onAbort(reason: unknown): void
}
const scope = self as unknown as {
  Module: WoffRuntime
  importScripts(url: string): void
}
const ready = new Promise<NonNullable<WoffRuntime['decompress']>>((resolve, reject) => {
  scope.Module = {
    onRuntimeInitialized: () => {
      if (typeof scope.Module.decompress === 'function')
        resolve(scope.Module.decompress.bind(scope.Module))
      else reject(new Error('WOFF2 decoder is unavailable'))
    },
    onAbort: () => reject(new Error('Cannot initialize WOFF2 decoder'))
  }
  scope.importScripts(bindingUrl)
})
self.onmessage = async (event: MessageEvent<ArrayBuffer>): Promise<void> => {
  try {
    const decompress = await ready,
      bytes = decompress(new Uint8Array(event.data))
    if (!bytes || !bytes.length || bytes.length > 64 * 1024 * 1024)
      throw new Error('Invalid decoded size')
    const buffer = bytes.slice().buffer
    self.postMessage(buffer, { transfer: [buffer] })
  } catch {
    self.postMessage(null)
  }
}
