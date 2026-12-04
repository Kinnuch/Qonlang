import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { resolve } from 'node:path'

async function probe(): Promise<{
  ok: unknown
  frozen: number[]
  operations: { id: number; operation: string }[]
}> {
  const root = resolve('.'),
    file = resolve('src/main/module-windows.ts')
  const result = await build({
    stdin: {
      contents: `
 import{ModuleWindowManager}from ${JSON.stringify(file)};
 export async function run(){const manager=new ModuleWindowManager({entry:'file:///qa/index.html',preload:'qa',windowOptions:()=>({}),install(){}}),operations=[],frozen=new Set();
 const contents=id=>({id,isDestroyed:()=>false,send(channel,message){operations.push({id,operation:message.operation});let result={ok:true};if(message.operation==='freeze'){if(id===2)frozen.add(id);else result={ok:false}}if(message.operation==='unfreeze')frozen.delete(id);queueMicrotask(()=>manager.request(this,{operation:'reply',id:message.id,result}))}});
 const owner={webContents:contents(1)},window=id=>({webContents:contents(id),show(){},focus(){},isDestroyed:()=>false});manager.owner=owner;manager.ownerAlive=true;manager.session='qa';for(const id of[2,3]){const win=window(id);manager.peers.set(id,{window:win,contents:win.webContents,section:'lexicon',session:'qa',closing:false,allowedClose:false})};
 const ok=await manager.request(owner.webContents,{operation:'control',command:'freeze-peers'});return{ok,frozen:[...frozen],operations};}
 `,
      resolveDir: root,
      loader: 'js'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'electron-controlled-message-boundary',
        setup(plugin) {
          plugin.onResolve({ filter: /^electron$/ }, () => ({
            path: 'electron',
            namespace: 'module-window-electron'
          }))
          plugin.onLoad({ filter: /.*/, namespace: 'module-window-electron' }, () => ({
            contents:
              'export const app={quit(){}};export class BrowserWindow{};export const screen={};',
            loader: 'js'
          }))
        }
      }
    ]
  })
  const module = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  )
  return module.run()
}
describe('模块窗口冻结失败回滚', () => {
  it('销毁后webContents getter抛错仍清理peer及请求，后续发布和拖动可用', async () => {
    const file = resolve('src/main/module-windows.ts')
    const result = await build({
      stdin: {
        contents: `
      import{ModuleWindowManager}from ${JSON.stringify(file)};
      export async function run(){const manager=new ModuleWindowManager({entry:'file:///qa/index.html',preload:'qa',windowOptions:()=>({}),install(){}}),listeners=new Map();let destroyed=false,cancelled=false;
      const contents={id:2,isDestroyed:()=>destroyed,on(){},send(){}},child={get webContents(){if(destroyed)throw Error('Object destroyed');return contents},on(name,fn){listeners.set(name,fn)},once(name,fn){listeners.set(name,fn)},loadURL:async()=>{queueMicrotask(()=>manager.request(contents,{operation:'ready',session:'qa'}))},setMenu(){},isDestroyed:()=>destroyed,isVisible:()=>!destroyed,getBounds:()=>({x:100,y:100,width:900,height:600}),show(){},focus(){}};
      const owner={isDestroyed:()=>false,webContents:{id:1,isDestroyed:()=>false,send(){}},getNormalBounds:()=>({x:0,y:0,width:900,height:600}),getBounds:()=>({x:0,y:0,width:900,height:600}),isVisible:()=>true};manager.owner=owner;manager.ownerAlive=true;manager.session='qa';globalThis.__moduleWindowFactory=()=>child;
      await manager.request(owner.webContents,{operation:'open',section:'lexicon'});
      const timer=setTimeout(()=>{},10000);timer.unref();manager.pending.set('old-request',{target:2,timer,resolve(value){cancelled=value.error==='disconnected'}});
      destroyed=true;listeners.get('closed')();const publish=await manager.request(owner.webContents,{operation:'publish',session:'qa',revision:1});const drag=await manager.request(owner.webContents,{operation:'drag',section:'lexicon',screenX:10,screenY:10});delete globalThis.__moduleWindowFactory;clearTimeout(timer);
      return{remainingPeers:manager.peers.size,pending:manager.pending.size,cancelled,publish,dragCancelled:drag.cancelled};}
    `,
        resolveDir: resolve('.'),
        loader: 'js'
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      write: false,
      plugins: [
        {
          name: 'controlled-destroyed-electron-window',
          setup(plugin) {
            plugin.onResolve({ filter: /^electron$/ }, () => ({
              path: 'electron',
              namespace: 'destroyed-electron'
            }))
            plugin.onLoad({ filter: /.*/, namespace: 'destroyed-electron' }, () => ({
              contents:
                'export const app={quit(){}};export class BrowserWindow{constructor(){return globalThis.__moduleWindowFactory()}static fromWebContents(){return null}};export const screen={getDisplayMatching:()=>({workArea:{x:0,y:0,width:1600,height:1000}})};',
              loader: 'js'
            }))
          }
        }
      ]
    })
    const module = await import(
      'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
    )
    expect(await module.run()).toEqual({
      remainingPeers: 0,
      pending: 0,
      cancelled: true,
      publish: true,
      dragCancelled: true
    })
  })
  it('后一个窗口拒绝冻结时解冻先前成功窗口，不留下永久只读窗口', async () => {
    const result = await probe()
    expect(result.ok).toBe(false)
    expect(result.frozen).toEqual([])
    expect(result.operations).toContainEqual({ id: 2, operation: 'unfreeze' })
  })
})
