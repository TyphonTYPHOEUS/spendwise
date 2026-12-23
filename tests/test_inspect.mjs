// Synthetic product links only. No browser or network access.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { parseArgs, compare, browserRound } from '../skills/spendwise/scripts/compare.mjs'
import { runRound, SPACE } from '../skills/spendwise/scripts/browser.mjs'
import * as dom from '../skills/spendwise/scripts/dom.mjs'

const target={site:'tmall',id:'80000001',sku:'30000002'}
const view={...target,title:'示例 M8 / M8 Pro',shop:'甲店',qty:1,shipping:'包邮',stock:'有货',
  selected:['M8 Pro','白色'],complete:true,block:'￥1,299',stable:true}
const args=['--inspect','tmall:80000001:30000002']
const inspect=(patch={},input=args)=>compare(parseArgs(input),step=>step.finish ? {status:'finished'} :
  {status:'ok',page:{...view,...patch}}).inspection

test('inspect accepts one bounded public reference with an optional Taobao/Tmall SKU',()=>{
  assert.deepEqual(parseArgs(args).inspect,target)
  assert.deepEqual(parseArgs(['--inspect','jd:10000002']).inspect,{site:'jd',id:'10000002'})
  assert.equal(parseArgs(['--inspect','taobao:80000001']).inspect.sku,undefined)
  for(const bad of [['--inspect','jd:10000001:20000000'],['--inspect','jd:12'],
    ['--inspect','https://item.jd.com/10000001.html'],['--inspect','tmall:80000001&private=sample'],
    ['--inspect','taobao:80000001:1'],['--inspect','other:80000001'],[...args,...args],
    [...args,'--model','M8'],[...args,'--baseline','1299'],[...args,'--sites','jd'],
    [...args,'--pending','jd'],[...args,'--spec','白色'],[...args,'--item','jd:10000001']]){
    assert.throws(()=>parseArgs(bad),/usage/)
  }
})
test('one page only, never ranks a default variant or leaks the raw price panel',()=>{
  const steps=[]
  const r=compare(parseArgs(['--inspect','tmall:80000001']),step=>{
    steps.push(step)
    return step.finish?{status:'finished'}:{status:'ok',page:{...view,block:'券后价 ¥1,249\n可再享: sample-private',unknown:'sample-private'}}
  })
  assert.deepEqual(steps.map(s=>s.type||'finish'),['inspect','finish'])
  assert.equal(r.status,'complete')
  assert.equal(r.inspection.selection,'页面默认，需确认')
  assert.equal(r.inspection.priceKind,'conditional')
  assert.equal(r.inspection.displayed,'1249.00')
  assert.deepEqual(r.inspection.selected,view.selected)
  assert.equal(r.inspection.total,undefined)
  assert.equal(r.page,undefined)
  assert.doesNotMatch(JSON.stringify(r),/sample-private|block|可再享/)
})
test('refuse wrong or transient variants and withhold unreliable prices',()=>{
  for (const patch of [{site:'taobao'},{id:'80000002'},{sku:'30000001'},{stable:false},
    {qty:2},{disabled:true},{complete:false},{selected:[]},{extra:true},{stock:'未知'},
    {block:'每件￥1,199 两件起购'},{title:'M8 Pro 展示机'},{block:'¥100起'},{issue:'需登录'}]) {
    const p=inspect(patch)
    assert.ok(p.reason,JSON.stringify(patch))
    assert.equal(p.displayed,undefined,JSON.stringify(patch))
    assert.equal(p.total,undefined)
  }
  assert.ok(inspect({shipping:'需选地区'}).reason)
  assert.ok(inspect({promo:'补贴'}).reason)
  assert.equal(inspect().selection,'链接指定')
  const jd=['--inspect','jd:10000001']
  assert.ok(inspect({site:'jd',id:'10000001',main:'¥1299'},jd).reason)
  assert.equal(inspect({site:'jd',id:'10000001',sku:'10000001',main:'¥1299'},jd).displayed,'1299.00')
})
test('handoff does not auto-resume or close, and an explicit resume retains the SKU',()=>{
  const calls=[]
  const r=compare(parseArgs(args),s=>{calls.push(s);return {status:'manual',reason:'login'}})
  assert.equal(r.status,'manual')
  assert.equal(r.pause.site,'天猫')
  assert.equal(r.pause.space,SPACE)
  assert.equal(calls.length,1)
  assert.equal(calls[0].resume,false)
  const resumed=compare(parseArgs([...args,'--resume']),s=>{
    calls.push(s)
    return s.finish?{status:'finished'}:{status:'ok',page:view}
  })
  assert.equal(calls[1].resume,true)
  assert.deepEqual(calls[1].candidate,target)
  assert.equal(resumed.status,'complete')
  assert.equal(resumed.inspection.priceKind,'page')
  for(const status of ['unavailable','stopped','browser_error']){
    assert.deepEqual(compare(parseArgs(args),()=>({status})),{status})
  }
})
test('the browser reads one canonical SKU URL without clicking and checks both snapshots',async()=>{
  for(const change of [{},{sku:'30000003'},{block:'¥799'},{shipping:'运费10元'},{selected:['M8']},{id:'80000004'}]){
    const calls=[]
    let reads=0
    const page={
      cdp:async()=>({targetInfo:{}}),
      goto:async url=>{calls.push(url)},
      waitForFunction:async()=>true,
      evaluate:async fn=>{
        if(fn===dom.gate) return null
        if(fn===dom.priceSettled) return true
        assert.equal(fn,dom.detailView)
        return reads++ ? {...view,...change} : view
      }
    }
    const task={tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>page}
    const api={listTaskSpaces:async()=>[],createTaskSpace:async()=>task}
    const r=await runRound(api,{first:true,type:'inspect',site:'tmall',candidate:target})
    assert.deepEqual(calls,['https://detail.tmall.com/item.htm?id=80000001&skuId=30000002'])
    assert.equal(reads,2)
    assert.equal(!!r.page.stable,Object.keys(change).length===0)
  }
})
test('inspect is wired through the real Node bridge, including cleanup',()=>{
  function fakeBrowser() {
    const page={
      cdp:async()=>({targetInfo:{}}),
      goto:async u=>{if(u!=='https://item.jd.com/10000002.html') throw Error('wrong page')},
      waitForFunction:async()=>true,
      evaluate:async fn=>{
        if(fn.name==='gate')return null
        if(fn.name==='priceSettled')return true
        if(fn.name!=='detailView')throw Error('unexpected operation')
        return {site:'jd',id:'10000002',sku:'10000002',title:'示例 V12',shop:'示例店',
          qty:1,stock:'可购买',shipping:'快递: 8元',selected:['V12'],complete:true,block:'¥288',main:'¥288'}
      }
    }
    const task={tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>page,finish:async()=>{}}
    return {listTaskSpaces:async()=>[{name:'省钱skill 同款价格核对',ownership:'agent'}],
      createTaskSpace:async()=>task,useTaskSpace:async()=>task,takeOverTaskSpace:async()=>{throw Error('unexpected')}}
  }
  const prefix='const {listTaskSpaces,useTaskSpace,createTaskSpace,takeOverTaskSpace}=('+fakeBrowser.toString()+')()\n'
  const r=compare(parseArgs(['--inspect','jd:10000002']),step=>browserRound(step,(_exe,_args,opts)=>{
    const proc=spawnSync(process.execPath,['--input-type=module'],{input:prefix+opts.input,encoding:'utf8'})
    assert.equal(proc.status,0,proc.stderr)
    return proc
  }))
  assert.equal(r.status,'complete')
  assert.equal(r.inspection.displayed,'288.00')
  assert.equal(r.inspection.shipping,'8.00')
  assert.equal(r.inspection.url,'https://item.jd.com/10000002.html')
})

test('a stable product identity survives an unreadable panel without producing a price',async()=>{
  const page={
    cdp:async()=>({targetInfo:{}}), goto:async()=>{},
    waitForFunction:async()=>{throw Error('timeout')},
    evaluate:async fn=>{
      if(fn===dom.gate) return null
      assert.equal(fn,dom.detailView)
      return view
    }
  }
  const task={tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>page}
  const api={listTaskSpaces:async()=>[],createTaskSpace:async()=>task}
  const result=await runRound(api,{first:true,type:'inspect',site:'tmall',candidate:target})
  assert.equal(result.page.title,view.title)
  assert.deepEqual(result.page.selected,view.selected)
  assert.equal(result.page.block,undefined)
  const out=compare(parseArgs(args),step=>step.finish?{status:'finished'}:result).inspection
  assert.equal(out.title,view.title)
  assert.ok(out.reason)
  assert.equal(out.displayed,undefined)
  assert.equal(out.shipping,undefined)
  assert.equal(out.total,undefined)
})
