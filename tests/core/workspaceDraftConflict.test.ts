import { describe, expect, it } from 'vitest'
import { build, transform } from 'esbuild'
import { compileModule } from 'svelte/compiler'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'

async function probe(): Promise<Record<string, unknown>> {
  const root = resolve('.'),
    file = resolve('src/renderer/src/lib/state/ui.svelte.ts')
  const virtual: Record<string, string> = {
    '$lib/platform': "export const DEFAULT_PREFS={};export const platform={kind:'electron'};",
    '$lib/i18n/index.svelte': 'export const i18n={};export const t=key=>key;'
  }
  const bundled = await build({
    stdin: {
      contents: `import{ui}from ${JSON.stringify(file)};
    export function run(){const position={view:null,languageId:null,search:'',scroll:0,inspectorOpen:true,inspectorScroll:0,editor:null,scrolls:[],memory:{}},draft=text=>({targetId:null,initial:text,glossLang:'zh',saved:{translation:text,words:[]}}),source=bench=>({position,benchJson:JSON.stringify(bench)}),a=draft('MAIN A'),b=draft('CHILD B');ui.section='corpus';ui.memory.corpus={bench:a};
    const conflict=ui.moduleDraftConflict('corpus',source(b)),rejected=ui.acceptModuleView('corpus',source(b),{activate:false}),kept=ui.memory.corpus.bench.initial;
    const same=ui.acceptModuleView('corpus',source(a),{activate:false}),emptySource=ui.acceptModuleView('corpus',source(null),{activate:false}),invalid=ui.acceptModuleView('corpus',{position,benchJson:'{bad'},{activate:false});
    ui.memory.corpus={bench:null};const dockIntoEmpty=ui.moduleDraftConflict('corpus',source(b)),cacheIntoEmpty=ui.moduleDraftConflict('corpus',source(b),true),rejectedEmpty=ui.acceptModuleView('corpus',source(b),{activate:false});
    ui.section='lexicon';b.saved.picks={constructor:'entry-a'};Object.defineProperty(b.saved.picks,'__proto__',{value:'entry-b',enumerable:true});const cached=ui.acceptModuleView('corpus',source(b),{activate:false}),picks=ui.memory.corpus.bench.saved.picks;
    const inspector=[];
    ui.workingViews.docs={...position,inspectorOpen:true};
    ui.workingViews.lexicon={...position,inspectorOpen:false};
    ui.inspectorOpen=false;
    ui.go('docs');inspector.push(ui.inspectorOpen);
    ui.inspectorOpen=true;
    ui.go('lexicon');inspector.push(ui.inspectorOpen);
    ui.acceptModuleView('docs',{position:{...position,inspectorOpen:false}});inspector.push(ui.inspectorOpen);
    ui.inspectorOpen=false;
    ui.restoreHistoryLocation({...position,section:'lexicon'});inspector.push(ui.inspectorOpen);
    ui.restoreHistoryLocation({...position,section:'lexicon',field:{selector:'#lx-lemma',group:null,inspector:true}});inspector.push(ui.inspectorOpen);
    return{inspector,conflict,rejected,kept,same,emptySource,invalid,dockIntoEmpty,cacheIntoEmpty,rejectedEmpty,cached,prototypeIdsPreserved:Object.hasOwn(picks,'constructor')&&Object.hasOwn(picks,'__proto__')&&picks.constructor==='entry-a'&&picks.__proto__==='entry-b'};}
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
        name: 'actual-workspace-draft-state',
        setup(plugin) {
          plugin.onResolve({ filter: /.*/ }, (args) =>
            args.path in virtual
              ? { path: args.path, namespace: 'draft-state-boundary' }
              : undefined
          )
          plugin.onLoad({ filter: /.*/, namespace: 'draft-state-boundary' }, (args) => ({
            contents: virtual[args.path],
            loader: 'js'
          }))
          plugin.onLoad({ filter: /ui\.svelte\.ts$/ }, async (args) => ({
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
    'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
  )
  return module.run()
}
describe('主窗模块与工作台位置', () => {
  it('切换模块和回嵌不恢复旧的检视器状态，撤销定位到检视器字段时才展开', async () => {
    const r = await probe()
    expect(r.inspector).toEqual([false, true, true, false, true])
  })
  it('不同A/B草稿不成功回执后丢B；相同或来源空可保持主窗', async () => {
    const r = await probe()
    expect(r).toMatchObject({
      conflict: true,
      rejected: false,
      kept: 'MAIN A',
      same: true,
      emptySource: true,
      invalid: false
    })
  })
  it('主窗空草稿可直接回嵌B，但关闭缓存仍须拒绝丢掉B', async () => {
    const r = await probe()
    expect(r).toMatchObject({ dockIntoEmpty: false, cacheIntoEmpty: true, rejectedEmpty: false })
  })
  it('主窗位于其他模块且无草稿时缓存完整工作台，并保留合法的prototype同名ID', async () => {
    const r = await probe()
    expect(r).toMatchObject({ cached: true, prototypeIdsPreserved: true })
  })
})
