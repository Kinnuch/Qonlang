/// <reference types="@webgpu/types" />
import { HASH_FACTOR, HASH_SEED, type SpanBatch } from './spanScreen'

const kernel = `
@group(0) @binding(0) var<storage, read> dictionary: array<u32>;
@group(0) @binding(1) var<storage, read> points: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> result: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let start = id.x;
  let count = arrayLength(&points);
  if (start >= count) { return; }
  let stride = arrayLength(&result) / count;
  let mask = arrayLength(&dictionary) * 32u - 1u;
  let end = points[start].y;
  var hash = ${HASH_SEED}u;
  var matches = 0u;
  for (var j = start; j < end; j++) {
    hash = (hash ^ points[j].x) * ${HASH_FACTOR}u;
    let bit = hash & mask;
    let offset = j - start;
    if ((dictionary[bit >> 5u] & (1u << (bit & 31u))) != 0u) { matches |= 1u << (offset & 31u); }
    if ((offset & 31u) == 31u || j + 1u == end) {
      result[start * stride + (offset >> 5u)] = matches;
      matches = 0u;
    }
  }
}`

export class SpanDevice {
  private resident?: { table: Uint32Array; buffer: GPUBuffer }
  private constructor(
    private device: GPUDevice,
    private pipeline: GPUComputePipeline
  ) {}
  static async open(adapter: GPUAdapter, lost: () => void): Promise<SpanDevice> {
    const device = await adapter.requestDevice()
    void device.lost.then(lost)
    try {
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: device.createShaderModule({ code: kernel }), entryPoint: 'main' }
      })
      return new SpanDevice(device, pipeline)
    } catch (error) {
      device.destroy()
      throw error
    }
  }
  async masks(table: Uint32Array, batch: SpanBatch): Promise<Uint32Array> {
    const { device, pipeline } = this
    const owned: GPUBuffer[] = []
    const temporary = (size: number, usage: GPUBufferUsageFlags): GPUBuffer => {
      const buffer = device.createBuffer({ size, usage })
      owned.push(buffer)
      return buffer
    }
    device.pushErrorScope('out-of-memory')
    device.pushErrorScope('validation')
    let scopesOpen = true
    const takeErrors = (): Promise<(GPUError | null)[]> => {
      scopesOpen = false
      return Promise.all([device.popErrorScope(), device.popErrorScope()])
    }
    try {
      if (this.resident?.table !== table) {
        const buffer = device.createBuffer({
          size: table.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        })
        try {
          device.queue.writeBuffer(buffer, 0, table as Uint32Array<ArrayBuffer>)
        } catch (error) {
          buffer.destroy()
          throw error
        }
        this.resident?.buffer.destroy()
        this.resident = { table, buffer }
      }
      const n = batch.points.length / 2
      const bytes = n * batch.stride * 4
      const words = temporary(
        batch.points.byteLength,
        GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
      )
      const result = temporary(bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC)
      const read = temporary(bytes, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST)
      device.queue.writeBuffer(words, 0, batch.points as Uint32Array<ArrayBuffer>)
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [this.resident.buffer, words, result].map((buffer, binding) => ({
          binding,
          resource: { buffer }
        }))
      })
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(Math.ceil(n / 64))
      pass.end()
      encoder.copyBufferToBuffer(result, 0, read, 0, bytes)
      device.queue.submit([encoder.finish()])
      // 先依次弹出本批的作用域，避免并发的下一批吞掉错误。
      const [errors] = await Promise.all([takeErrors(), read.mapAsync(GPUMapMode.READ)])
      const error = errors.find(Boolean)
      if (error) throw Error(error.message)
      return new Uint32Array(read.getMappedRange().slice(0))
    } finally {
      if (scopesOpen) await takeErrors()
      for (const buffer of owned) buffer.destroy()
    }
  }
  close(): void {
    this.resident?.buffer.destroy()
    this.device.destroy()
  }
}
