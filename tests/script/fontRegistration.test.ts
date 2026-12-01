import { afterEach, expect, it, vi } from 'vitest'
import { ensureScriptFont } from '$lib/script/fonts'
import { createScript } from '$lib/core/factory'

afterEach(() => vi.unstubAllGlobals())
it('换字体移除旧 face，迟到的旧加载不能覆盖新字体', async () => {
  const added = new Set<unknown>(),
    faces: { resolve: () => void; face: unknown }[] = []
  vi.stubGlobal('document', {
    fonts: {
      add: (face: unknown) => added.add(face),
      delete: (face: unknown) => added.delete(face)
    }
  })
  vi.stubGlobal(
    'FontFace',
    class {
      promise: Promise<this>
      constructor() {
        this.promise = new Promise((resolve) =>
          faces.push({ face: this, resolve: () => resolve(this) })
        )
      }
      load(): Promise<this> {
        return this.promise
      }
    }
  )
  const script = createScript('Font replacement')
  script.font.dataUrl = 'first'
  ensureScriptFont(script)
  script.font.dataUrl = 'second'
  ensureScriptFont(script)
  faces[0].resolve()
  await Promise.resolve()
  expect(added.size).toBe(0)
  faces[1].resolve()
  await Promise.resolve()
  expect([...added]).toEqual([faces[1].face])
  script.font.dataUrl = null
  ensureScriptFont(script)
  expect(added.size).toBe(0)
})
