import { describe, it, expect } from 'vitest'
import { build } from 'esbuild'
import { resolve } from 'node:path'
async function fixture(): Promise<{
  run: (cancel?: boolean) => Promise<{
    before: boolean
    wrong: boolean
    held: boolean
    released: boolean
    menus: number
    closed: boolean
    result: { ok: boolean; id?: number; kind?: string }
  }>
}> {
  const result = await build({
    stdin: {
      contents: `import{ModuleWindowManager}from ${JSON.stringify(resolve('src/main/module-windows.ts'))};export async function run(cancel=false){const events=new Map();let destroyed=false,menus=0,opened=false;const contents={id:2,isDestroyed:()=>destroyed,on(){},send(){}},window={webContents:contents,on(name,fn){events.set(name,fn)},once(){},loadURL:async()=>{},getBounds:()=>({x:0,y:0,width:900,height:700}),isDestroyed:()=>destroyed,setMenu(menu){if(menu===null)menus++},destroy(){destroyed=true;events.get('closed')?.()},show(){}};const owner={webContents:{id:1,isDestroyed:()=>false,on(){},send(){}},getNormalBounds:()=>({x:0,y:0,width:900,height:700})},manager=new ModuleWindowManager({entry:'file:///qa/index.html',preload:'qa',windowOptions:()=>({}),install(){}});manager.owner=owner;manager.ownerAlive=true;manager.session='qa';globalThis.__readyWindowFactory=()=>window;const state={position:{view:{kind:'doc',id:'qa-doc'},languageId:null,search:'public',scroll:23,inspectorOpen:true,inspectorScroll:0,editor:null,scrolls:[],memory:{}}};const opening=manager.request(owner.webContents,{operation:'open',section:'docs',state}).then(result=>{opened=true;return result});await new Promise(resolve=>setTimeout(resolve,0));const before=opened,held=!!manager.info(contents).initialState,wrong=await manager.request(contents,{operation:'ready',session:'old'});if(cancel)await manager.request(owner.webContents,{operation:'publish',session:'new-project',revision:1});else await manager.request(contents,{operation:'ready',session:'qa'});const result=await opening;const released=cancel||manager.info(contents).initialState===undefined;delete globalThis.__readyWindowFactory;return{before,wrong,held,released,menus,closed:destroyed,result}}`,
      resolveDir: resolve('.'),
      loader: 'js'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'readiness-electron-boundary',
        setup(plugin) {
          plugin.onResolve({ filter: /^electron$/ }, () => ({
            path: 'electron',
            namespace: 'ready-electron'
          }))
          plugin.onLoad({ filter: /.*/, namespace: 'ready-electron' }, () => ({
            contents:
              'export const app={quit(){}};export class BrowserWindow{constructor(){return globalThis.__readyWindowFactory()}static fromWebContents(){return null}};export const screen={getDisplayMatching:()=>({workArea:{x:0,y:0,width:1600,height:1000}})};',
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
describe('拆出窗口就绪握手', () => {
  it('不能只凭页面load完成就拆掉源页签，正确会话ACK后才成功并释放初始草稿', async () => {
    const { run } = await fixture(),
      result = await run()
    expect(result.before).toBe(false)
    expect(result.wrong).toBe(false)
    expect(result.held).toBe(true)
    expect(result.released).toBe(true)
    expect(result.result).toEqual({ ok: true, id: 2, kind: 'opened' })
    expect(result.closed).toBe(false)
    if (process.platform !== 'darwin') expect(result.menus).toBe(1)
  })
  it('等待ACK时切换工程会话会失败并关未就绪子窗，源端得不到成功信号', async () => {
    const { run } = await fixture(),
      result = await run(true)
    expect(result.before).toBe(false)
    expect(result.result.ok).toBe(false)
    expect(result.closed).toBe(true)
  })
})
