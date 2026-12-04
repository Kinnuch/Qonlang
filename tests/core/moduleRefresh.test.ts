import { describe, expect, it } from 'vitest'
import { build, transform } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { compileModule } from 'svelte/compiler'

async function probe(
  acked = false
): Promise<{ description: string; pending: number; replaced: number; requests: number }> {
  const root = resolve('.'),
    file = resolve('src/renderer/src/lib/state/moduleWindows.svelte.ts')
  const virtual: Record<string, string> = {
    '$lib/platform':
      "export const platform={kind:'electron',moduleRequest:request=>globalThis.__moduleRefreshRequest(request)};",
    './ui.svelte':
      "export const SECTIONS=['lexicon'];export const ui={captureHistoryLocation:()=>({section:'lexicon',view:null,languageId:null,search:'',scroll:0}),flushWorkingState:async()=>{},retargetWorkingState:async()=>{}};",
    '$lib/i18n/index.svelte': 'export const t=key=>key;'
  }
  const result = await build({
    stdin: {
      contents: `
 import{moduleWindows as m}from ${JSON.stringify(file)};import{createProject}from'$lib/core/factory';
 export async function run(acked){const project=createProject({name:'Refresh race synthetic',template:'blank',uiLocale:'en',appVersion:'1.2.0'});project.meta.description='saved';const json=JSON.stringify(project);let live=project,replaced=0,finish,requests=0;const status={dirty:false,saving:false,canUndo:false,canRedo:false,lastSavedAt:null,target:null,example:false};
 globalThis.__moduleRefreshRequest=request=>{if(request.operation!=='attach')return Promise.resolve(true);requests++;return requests===1?new Promise(resolve=>finish=resolve):Promise.resolve({session:'qa-session',revision:5,json:JSON.stringify(project),status})};
 m.isClient=true;m.connected=true;m.session='qa-session';m.revision=4;m.queue=[];m.localEpoch=0;m.sync={flush(){},hasPending:false};m.state={get project(){return live},target:null,replaceReplica(next){replaced++;live=next},clearReplicaHistory(){}};
 const refreshing=m.refresh();await Promise.resolve();live.meta.description=acked?'new accepted input':'new unsent input';m.localEpoch++;if(!acked){m.queue.push({batch:{version:1,id:'qa:1',source:'qa',ops:[]},context:{}});m.pendingCount=1;}
 finish({session:'qa-session',revision:4,json,status:{dirty:false,saving:false,canUndo:false,canRedo:false,lastSavedAt:null,target:null,example:false}});await refreshing;
 delete globalThis.__moduleRefreshRequest;return{description:live.meta.description,pending:m.queue.length,replaced,requests};}
 `,
      resolveDir: root,
      loader: 'js'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    alias: { $lib: resolve('src/renderer/src/lib') },
    plugins: [
      {
        name: 'actual-module-runes-with-controlled-transport',
        setup(plugin) {
          plugin.onResolve({ filter: /.*/ }, (args) =>
            args.path in virtual
              ? { path: args.path, namespace: 'module-refresh-boundary' }
              : undefined
          )
          plugin.onLoad({ filter: /.*/, namespace: 'module-refresh-boundary' }, (args) => ({
            contents: virtual[args.path],
            loader: 'js'
          }))
          plugin.onLoad({ filter: /moduleWindows\.svelte\.ts$/ }, async (args) => ({
            contents: compileModule(
              (await transform(await readFile(args.path, 'utf8'), { loader: 'ts' })).code,
              { filename: args.path, generate: 'client' }
            ).js.code,
            loader: 'js'
          }))
        }
      }
    ]
  })
  const module = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  )
  return module.run(acked)
}
describe('模块窗口刷新与新输入竞态', () => {
  it('等待旧快照期间新输入已ACK也只接收重新请求的较新快照', async () => {
    expect(await probe(true)).toEqual({
      description: 'new accepted input',
      pending: 0,
      replaced: 1,
      requests: 2
    })
  })
  it('等待权威快照期间发生新输入时保留当前草稿及待提交包，不换旧根', async () => {
    const result = await probe()
    expect(result).toEqual({
      description: 'new unsent input',
      pending: 1,
      replaced: 0,
      requests: 1
    })
  })
})
