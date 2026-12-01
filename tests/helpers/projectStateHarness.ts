import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build, transform } from 'esbuild'
import { compileModule } from 'svelte/compiler'
import type { ProjectState } from '$lib/state/project.svelte'
import type { Project } from '$lib/core/model'
import type { SaveTarget } from '$lib/platform'
import type { HistoryLocation } from '$lib/ui/historyLocation'

export interface StateHarness {
  ProjectState: new () => ProjectState
  platform: {
    saveProject: (
      target: SaveTarget | null,
      text: string,
      name: string,
      force?: boolean
    ) => Promise<SaveTarget | null | 'conflict'>
    saveSnapshot: (text: string | null) => Promise<void>
    addRecent: (entry: unknown) => Promise<void>
    openProject: () => Promise<{ target: SaveTarget; content: string } | null>
    setDirty: (dirty: boolean) => void
  }
  diskControl: { run: ((text: string) => Promise<string>) | null }
  ui: {
    choose: (...args: unknown[]) => Promise<string>
    messages: unknown[]
    historyLocation: HistoryLocation | null
    restores: HistoryLocation[]
  }
  createProject: (options: {
    name: string
    template: 'blank'
    uiLocale: string
    appVersion: string
  }) => Project
}

let cached: Promise<StateHarness> | undefined
/** 编译真正的Svelte runes状态类；只替换磁盘/界面边界，深层响应式代理与局部历史使用实际实现。 */
export function projectStateHarness(): Promise<StateHarness> {
  return (cached ??= (async () => {
    const root = resolve('.'),
      stateFile = resolve('src/renderer/src/lib/state/project.svelte.ts')
    const virtual: Record<string, string> = {
      '$lib/platform': `export const platform={setDirty(){},setActiveProject:async()=>{},setReadOnly(){},saveProject:async(target)=>target,saveSnapshot:async()=>{},addRecent:async()=>{},openProject:async()=>null};export function setExportGuard(){}`,
      '$lib/script/render':
        'export function clearScriptCache(){};export function trustScriptCache(){}',
      '$lib/core/diskText':
        'export const diskControl={run:null};export const diskTextFromJson=async text=>diskControl.run?diskControl.run(text):text',
      '$lib/i18n/index.svelte': 'export const t=(key)=>key',
      './ui.svelte':
        'export const ui={messages:[],historyLocation:null,restores:[],captureHistoryLocation(){return this.historyLocation},restoreHistoryLocation(location){this.restores.push(location)},toast(...args){this.messages.push(args)},error(...args){this.messages.push(args)},resetHistory(){this.historyLocation=null;this.restores=[]},section:"languages",navAccess:null,choose:async()=>"cancel"}'
    }
    const bundled = await build({
      stdin: {
        contents: `export {ProjectState} from ${JSON.stringify(stateFile)};export {platform} from '$lib/platform';export {diskControl} from '$lib/core/diskText';export {ui} from './ui.svelte';export {createProject} from '$lib/core/factory';`,
        resolveDir: root,
        loader: 'ts'
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      write: false,
      alias: { $lib: resolve('src/renderer/src/lib') },
      plugins: [
        {
          name: 'actual-runes-with-local-boundaries',
          setup(plugin) {
            plugin.onResolve({ filter: /.*/ }, (args) => {
              const key = Object.keys(virtual).find(
                (key) =>
                  key === args.path ||
                  (key.startsWith('$lib/') &&
                    resolve('src/renderer/src/lib', key.slice(5)).replaceAll('\\', '/') ===
                      args.path.replaceAll('\\', '/'))
              )
              return key ? { path: key, namespace: 'history-boundary' } : undefined
            })
            plugin.onLoad({ filter: /.*/, namespace: 'history-boundary' }, (args) => ({
              contents: virtual[args.path],
              loader: 'js'
            }))
            plugin.onLoad({ filter: /project\.svelte\.ts$/ }, async (args) => {
              const js = await transform(await readFile(args.path, 'utf8'), {
                loader: 'ts',
                target: 'esnext'
              })
              return {
                contents: compileModule(js.code, { filename: args.path, generate: 'client' }).js
                  .code,
                loader: 'js'
              }
            })
          }
        }
      ]
    })
    return import(
      'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
    )
  })())
}
