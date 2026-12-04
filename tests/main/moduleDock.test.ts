import { describe, it, expect } from 'vitest'
import { build } from 'esbuild'
import { resolve } from 'node:path'
type DockProbe = {
  response: { ok: boolean; kind?: string; cancelled?: boolean }
  events: { id: number; operation: string }[]
  handoffs: { state: { position: { editor: { start: number }; search: string } } }[]
  frozen: boolean
  closed: number
  allowedClose: boolean
  pending: number
}
async function fixture(): Promise<{
  run: (options?: {
    freeze?: boolean
    accept?: boolean
    stale?: boolean
    drag?: boolean
    overlap?: boolean
  }) => Promise<DockProbe>
}> {
  const result = await build({
    stdin: {
      contents: `import{ModuleWindowManager}from ${JSON.stringify(resolve('src/main/module-windows.ts'))};export async function run(options={}){const events=[],handoffs=[];let frozen=false,closed=0;const manager=new ModuleWindowManager({entry:'file:///qa/index.html',preload:'qa',windowOptions:()=>({}),install(){}});const contents=id=>({id,isDestroyed:()=>false,send(channel,message){events.push({id,operation:message.operation});let result={ok:true};if(message.operation==='freeze'){frozen=true;result={ok:options.freeze!==false}}else if(message.operation==='unfreeze')frozen=false;else if(message.operation==='dock'){handoffs.push(message.data);result={ok:options.accept!==false}}queueMicrotask(()=>manager.request(this,{operation:'reply',id:message.id,result}))}});const window=(id,bounds)=>({webContents:contents(id),isDestroyed:()=>false,isVisible:()=>true,getBounds:()=>bounds,show(){},focus(){},close(){closed++}});const owner=window(1,{x:0,y:0,width:1000,height:800}),source=window(2,options.overlap?{x:100,y:100,width:500,height:500}:{x:1200,y:0,width:700,height:700});manager.owner=owner;manager.ownerAlive=true;manager.session='qa';const peer={contents:source.webContents,window:source,section:'docs',session:options.stale?'old':'qa',closing:false,allowedClose:false};manager.peers.set(2,peer);const state={position:{view:{kind:'doc',id:'qa-doc'},languageId:null,search:'public',scroll:250,inspectorOpen:true,inspectorScroll:30,editor:{selector:'#doc-md',start:4,end:9,direction:'backward',top:22,left:0},scrolls:[],memory:{}}};const request=options.drag?{operation:'drag',section:'docs',screenX:200,screenY:200,session:'qa',state}:{operation:'dock',session:'qa',section:'docs',state};const response=await manager.request(source.webContents,request);await new Promise(resolve=>setTimeout(resolve,5));return{response,events,handoffs,frozen,closed,allowedClose:peer.allowedClose,pending:manager.pending.size}}`,
      resolveDir: resolve('.'),
      loader: 'js'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'local-electron-message-boundary',
        setup(plugin) {
          plugin.onResolve({ filter: /^electron$/ }, () => ({
            path: 'electron',
            namespace: 'dock-electron'
          }))
          plugin.onLoad({ filter: /.*/, namespace: 'dock-electron' }, () => ({
            contents:
              'export const app={quit(){}};export class BrowserWindow{};export const screen={};',
            loader: 'js'
          }))
        }
      }
    ]
  })
  return import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  )
}
describe('模块停靠原子交接', () => {
  it('源先冻结提交，主窗确认后才关闭源并保留精确工作位置', async () => {
    const { run } = await fixture(),
      result = await run()
    expect(result.response).toEqual({ ok: true, kind: 'docked' })
    expect(result.events.map((e) => e.operation)).toEqual(['freeze', 'dock'])
    expect(result.handoffs[0].state.position.editor.start).toBe(4)
    expect(result.handoffs[0].state.position.search).toBe('public')
    expect(result.closed).toBe(1)
    expect(result.pending).toBe(0)
  })
  it('源存在未提交冲突或主窗拒绝时不关闭源，解除冻结可继续编辑', async () => {
    const { run } = await fixture()
    for (const options of [{ freeze: false }, { accept: false }]) {
      const result = await run(options)
      expect(result.response.ok).toBe(false)
      expect(result.closed).toBe(0)
      expect(result.allowedClose).toBe(false)
      expect(result.frozen).toBe(false)
      expect(result.events.at(-1).operation).toBe('unfreeze')
    }
  })
  it('旧工程会话不能停靠进入新工程', async () => {
    const { run } = await fixture(),
      result = await run({ stale: true })
    expect(result.response.ok).toBe(false)
    expect(result.handoffs).toEqual([])
    expect(result.closed).toBe(0)
  })
  it('真实拖动的屏幕位置落在主窗才交接，仍在覆盖主窗的子窗内则取消', async () => {
    const { run } = await fixture(),
      accepted = await run({ drag: true }),
      inside = await run({ drag: true, overlap: true })
    expect(accepted.response.kind).toBe('docked')
    expect(inside.response).toEqual({ ok: false, cancelled: true })
    expect(inside.closed).toBe(0)
    expect(inside.handoffs).toEqual([])
  })
})
