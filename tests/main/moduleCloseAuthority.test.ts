import { describe, it, expect } from 'vitest'
import { build } from 'esbuild'
import { resolve } from 'node:path'
async function fixture(): Promise<{
  run: (mode: string) => Promise<{
    closed: number
    quit: number
    intercepts: boolean
    events: { id: number; kind: string; operation?: string }[]
    allowed: boolean
  }>
}> {
  const result = await build({
    stdin: {
      contents: `import{ModuleWindowManager}from ${JSON.stringify(resolve('src/main/module-windows.ts'))};export async function run(mode){globalThis.__closeQuit=0;let closed=0;const events=[],manager=new ModuleWindowManager({entry:'file:///qa/index.html',preload:'qa',windowOptions:()=>({}),install(){}});const contents=id=>({id,isDestroyed:()=>false,send(channel,message){events.push({id,kind:message.kind,operation:message.operation});if(message.kind!=='request')return;let result={ok:true};if(message.operation==='prepare-close'){result=mode==='cancel'?{ok:false}:mode==='accepted'?{ok:true,allowDisconnected:true}:{ok:true,section:'docs',state:{position:{view:null,languageId:null,search:'',scroll:0,inspectorOpen:true,inspectorScroll:0,editor:null,scrolls:[],memory:{}}}}}if(message.operation==='cache-view'){manager.ownerAlive=false;result={ok:false}}queueMicrotask(()=>manager.request(this,{operation:'reply',id:message.id,result}))}});const window=id=>({webContents:contents(id),show(){},focus(){},isVisible:()=>true,isDestroyed:()=>false,close(){closed++},destroy(){closed++}}),owner=window(1),source=window(2),peer={window:source,contents:source.webContents,section:'docs',session:'qa',closing:false,allowedClose:false};manager.owner=owner;manager.ownerAlive=mode==='cache-race';manager.session='qa';manager.peers.set(2,peer);if(mode==='cache-race')await manager.closePeer(peer);else await manager.beforeQuit();await new Promise(resolve=>setTimeout(resolve,5));const output={closed,quit:globalThis.__closeQuit,intercepts:manager.interceptQuit,events,allowed:peer.allowedClose};delete globalThis.__closeQuit;return output}`,
      resolveDir: resolve('.'),
      loader: 'js'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'authority-close-electron-boundary',
        setup(plugin) {
          plugin.onResolve({ filter: /^electron$/ }, () => ({
            path: 'electron',
            namespace: 'authority-electron'
          }))
          plugin.onLoad({ filter: /.*/, namespace: 'authority-electron' }, () => ({
            contents:
              'export const app={quit(){globalThis.__closeQuit++}};export class BrowserWindow{};export const screen={};',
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
describe('权威窗口丢失后的关闭保护', () => {
  it('缓存视图等待期间失去权威不能关掉仍有恢复副本的子窗', async () => {
    const { run } = await fixture(),
      result = await run('cache-race')
    expect(result.closed).toBe(0)
    expect(result.allowed).toBe(false)
    expect(result.intercepts).toBe(true)
    expect(result.events).toContainEqual({ id: 2, kind: 'disconnected' })
    expect(result.events.at(-1)?.operation).toBe('unfreeze')
  })
  it('没有权威时退出也须让子窗选择，取消不会强退', async () => {
    const { run } = await fixture(),
      result = await run('cancel')
    expect(result.quit).toBe(0)
    expect(result.closed).toBe(0)
    expect(result.events[0].operation).toBe('prepare-close')
  })
  it('子窗明确选择导出/放弃后允许正常退出并清理失效权威窗', async () => {
    const { run } = await fixture(),
      result = await run('accepted')
    expect(result.quit).toBe(1)
    expect(result.closed).toBe(2)
    expect(result.intercepts).toBe(false)
  })
})
