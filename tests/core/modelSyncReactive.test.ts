import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { resolve } from 'node:path'

/** 使用应用实际的Svelte深层代理，不以自制Proxy代替保存/撤销时的键和数组行为。 */
async function reactiveProbe(): Promise<{
  passed: boolean
  errors: string[]
  order: string[]
  ids: string[]
  wireBytes: number
}> {
  const root = resolve('.')
  const bundled = await build({
    stdin: {
      contents: `
    import {proxy}from'svelte/internal/client';
    import {PatchHistory}from'$lib/core/patchHistory';
    import {ModelSync}from'$lib/core/modelSync';
    function client(name){const root=proxy({lexemes:[{id:'a',lemma:'a',forms:{one:'1',two:'2',three:'3'}},{id:'b',lemma:'b',forms:{}}]});let history;const errors=[],sent=[];const sync=new ModelSync(root,{view:()=>history.value,source:name,emit:b=>sent.push(b),onError:e=>errors.push(e)});history=new PatchHistory(root,{...sync.historyHooks});return{root,sync,history,errors,sent,get view(){return history.value},take(fn){fn(history.value);history.commit();return sync.flush()}}}
    export function run(){const a=client('a'),owner=client('owner');let passed=true;const results=[];function apply(b){const r=owner.sync.apply(b);results.push({r,b});passed=passed&&r.ok}
    const set=a.take(p=>p.lexemes[0].lemma='A');apply(set);
    const order=a.take(p=>{const f=p.lexemes[0].forms,v=f.one;delete f.one;f.one=v});apply(order);
    a.history.undo();apply(a.sync.flush());
    const remove=a.take(p=>{delete p.lexemes[0].forms.two});apply(remove);
    a.history.undo();apply(a.sync.flush());
    const insert=a.take(p=>{p.lexemes.unshift({id:'new',lemma:'new',forms:{}});p.lexemes[0].lemma='finished'});apply(insert);
    a.history.undo();apply(a.sync.flush());a.history.redo();apply(a.sync.flush());
    return {passed,results,errors:[...a.errors,...owner.errors],order:Object.keys(owner.view.lexemes.find(w=>w.id==='a').forms),ids:owner.root.lexemes.map(w=>w.id),wireBytes:JSON.stringify(set).length};}
  `,
      resolveDir: root,
      loader: 'js'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    alias: { $lib: resolve('src/renderer/src/lib') }
  })
  const module = await import(
    'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
  )
  return module.run()
}
describe('Svelte实际状态代理的协作增量', () => {
  it('属性、数组、纯对象键序和撤销重做与普通模型一致', async () => {
    const result = await reactiveProbe()
    expect(result.errors).toEqual([])
    expect(result.passed).toBe(true)
    expect(result.order).toEqual(['one', 'two', 'three'])
    expect(result.ids).toEqual(['new', 'a', 'b'])
    expect(result.wireBytes).toBeLessThan(400)
  })
})
