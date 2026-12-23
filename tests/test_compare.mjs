import test from 'node:test'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { browserRound, compare, parseArgs } from '../skills/spendwise/scripts/compare.mjs'
import { runRound, detail, SPACE } from '../skills/spendwise/scripts/browser.mjs'
import * as dom from '../skills/spendwise/scripts/dom.mjs'

const query = ['--brand','示例','--model','M8 Pro']
const target = {site:'tmall',id:'80000001'}
const page = {...target,sku:'30000002',title:'示例 M8 Pro',shop:'甲店',qty:1,shipping:'包邮',stock:'有货',
  selected:['M8 Pro'],complete:true,block:'￥849',stable:true}
const option = {index:2,label:'M8 Pro',disabled:false,picked:false,safe:true}

test('only basic brand, model and bounded public inputs; no secrets, arbitrary links or shell', () => {
  for (const args of [['--model','M8;false'],['--model','M8\nhttps://shop.invalid'],
    ['--model','M8 139'+'0'.repeat(8)],['--model','显示器'],['--model','1234567'],[...query,'--key','test'],
    [...query,'--limit','99'],[...query,'--sites','jd,fake'],[...query,'--model','M8'],
    [...query,'--item','jd:10000000?from=private'],[...query,'--baseline','-1'],
    [...query,'--sites','jd','--item','tmall:80000001']]) assert.throws(()=>parseArgs(args),/usage/)
  assert.equal(parseArgs([...query,'--baseline','1000.01']).baseline,100001)
})

test('an ordinary request performs exactly two independent searches and finishes separately', () => {
  const steps = []
  const result = compare(parseArgs([...query,'--baseline','913.90']),step => {
    steps.push(step)
    if (step.finish) return {status:'finished'}
    if (step.type === 'search') return {status:'ok',items:step.site==='jd'?[]:[target],scanned:2,rejected:1}
    return {status:'ok',page}
  })
  assert.equal(result.status,'complete')
  assert.equal(result.page[0].belowReference,'64.90')
  assert.equal(result.coverage[1].checked,1)
  assert.deepEqual(steps.map(s=>s.type || 'finish'),['search','search','detail','finish'])
  assert.deepEqual(steps.map(s=>s.site),['jd','taobao','tmall',undefined])
  assert.equal(steps.filter(s=>s.first).length,1)
  assert.doesNotMatch(JSON.stringify(steps),/91390|913\.90|baseline|haina|key/i)
})

test('explicit item only and de-duplicated, without expanding to any searches', () => {
  const request = parseArgs([...query,'--item','tmall:80000001','--item','tmall:80000001'])
  const steps = []
  const result = compare(request,step => {
    steps.push(step)
    return step.finish ? {status:'finished'} : {status:'ok',page}
  })
  assert.equal(result.page.length,1)
  assert.deepEqual(steps.map(s=>s.type||'finish'),['detail','finish'])
  assert.deepEqual(steps[0].candidate,target)
})

test('login handoff stops immediately, keeps partial results, does not close or retry', () => {
  const config = parseArgs([...query,'--item','tmall:80000001','--item','jd:20000001'])
  const steps = []
  const r = compare(config,s=>{
    steps.push(s)
    return s.site === 'jd' ? {status:'manual',reason:'login'} : {status:'ok',page}
  })
  assert.equal(r.status,'manual')
  assert.equal(r.page.length,1)
  assert.equal(r.pause.space,SPACE)
  assert.equal(r.pause.site,'京东')
  assert.equal(steps.length,2)
  assert.ok(!steps.some(s=>s.finish || s.resume))
})

test('stop and tool failure never open another space or mark the search complete', () => {
  for (const status of ['stopped','unavailable','browser_error']) {
    let calls=0
    const r=compare(parseArgs(query),()=>{calls++;return {status}})
    assert.equal(calls,1)
    assert.equal(r.status,status)
    assert.equal(r.page.length,0)
  }
})

test('delegated page requires explicit resume and never navigates the buyer’s own tabs', async () => {
  let resumed = 0
  const api = {
    listTaskSpaces:async()=>[{name:SPACE,ownership:'agentDelegatedToUser'}],
    takeOverTaskSpace:async()=>{resumed++;return {tabs:async()=>[{label:'p2',openedBy:'unknown'}]}}
  }
  assert.equal((await runRound(api,{first:true})).status,'manual')
  assert.equal(resumed,0)
  assert.equal((await runRound(api,{first:true,resume:true})).status,'stopped')
  assert.equal(resumed,1)
  assert.equal((await runRound({listTaskSpaces:async()=>[]},{first:true,resume:true})).status,'stopped')
  assert.equal((await runRound({listTaskSpaces:async()=>[]},{finish:true})).status,'stopped')
})

test('login and verification require handoff before any clicks or form filling', async () => {
  for (const gate of ['login','verification']) {
    const calls = []
    const mock = {
      cdp:async (method,params) => {
        if (method === 'Target.getTargetInfo') return {targetInfo:{}}
        assert.equal(method,'Browser.setPermission')
        assert.equal(params.setting,'denied')
      },
      goto:async url=>{calls.push(url)},
      evaluate:async fn=>{assert.equal(fn,dom.gate);return gate}
    }
    const task = {tabs:async()=>[{label:'p1',openedBy:'agent'}], page:()=>mock, handOff:async()=>{calls.push('handoff')}}
    const api = {listTaskSpaces:async()=>[],createTaskSpace:async()=>task}
    const s = {type:'detail',site:'tmall',candidate:target,first:true,request:parseArgs(query)}
    const r = await runRound(api,s)
    assert.deepEqual(r,{status:'manual',reason:gate})
    assert.deepEqual(calls,['https://detail.tmall.com/item.htm?id=80000001','handoff'])
  }
})

test('finish is a new round and only closes agent tabs per Ego contract', async () => {
  let closed
  const api = {listTaskSpaces:async()=>[{name:SPACE,ownership:'agent'}],
    useTaskSpace:async()=>({finish:async args=>{closed=args}})}
  assert.equal((await runRound(api,{finish:true})).status,'finished')
  assert.deepEqual(closed,{keep:[]})
})

function scriptedPage(before,after) {
  const log = []
  let switched = false
  return {log, mock:{
    snapshot:async () => {log.push('snapshot')},
    evaluate:async fn => {
      if (fn === dom.gate) return null
      if (fn === dom.priceSettled) return true
      assert.equal(fn,dom.detailView)
      return switched ? after : before
    },
    click:async selector=>{log.push(selector);switched=true},
    waitForFunction:async(fn,args)=>{
      assert.equal(fn,dom.selectionChanged)
      assert.equal(args.label,'M8 Pro')
      assert.equal(args.oldSKU,before.sku)
    }
  }}
}
const before = {...page,sku:null,block:'￥599',selected:['M8'],options:[{label:'M8',picked:true},option]}

test('variant click is scoped, observed first, and refreshes the SKU and price',async()=>{
  const {log,mock}=scriptedPage(before,page)
  const view=await detail(mock,target,'M8 Pro')
  assert.deepEqual(log,['snapshot','loc=css:[class*="valueItem--"] >> nth=2'])
  assert.equal(view.stable,true)
  assert.equal(view.sku,page.sku)
  assert.equal(view.block,'￥849')
})

test('never click disabled options, bundles, mixed buying controls or ambiguous choices',async()=>{
  for (const variants of [[{...option,disabled:true}],[{...option,safe:false}],
    [{...option,label:'M8 Pro 套装'}],[option,{...option,label:'M8 Pro 白色'}]]) {
    const {log,mock}=scriptedPage({...before,options:variants},page)
    const r = await detail(mock,target,'M8 Pro')
    assert.ok(r.review||r.excluded)
    assert.deepEqual(log,[])
  }
})

test('stale price or changed merchant and model after navigation never rank',async()=>{
  for (const fields of [{block:'￥599'},{selected:['M8']},{id:'80000002'},{site:'jd'}]) {
    const {mock}=scriptedPage(before,{...page,...fields})
    const result=await detail(mock,target,'M8 Pro')
    assert.ok(result.review || result.issue)
  }
})

test('installed entrypoint also runs through a symlinked skills directory with spaces', () => {
  const tmp = mkdtempSync(join(tmpdir(),'spendwise test '))
  try {
    const link = join(tmp,'skills')
    symlinkSync(fileURLToPath(new URL('../skills/spendwise',import.meta.url)),link,'junction')
    const cli = join(link,'scripts/compare.mjs')
    const help = spawnSync(process.execPath,[cli,'--help'],{encoding:'utf8'})
    assert.equal(help.status,0)
    assert.match(help.stdout,/省钱skill/)
    const bad = spawnSync(process.execPath,[cli,'--key','private-test-string'],{encoding:'utf8'})
    assert.equal(bad.status,2)
    assert.equal(JSON.parse(bad.stdout).status,'invalid_input')
    assert.doesNotMatch(bad.stdout + bad.stderr,/private-test-string/)
  } finally {
    rmSync(tmp,{recursive:true,force:true})
  }
})

test('variant requirements never turn into extra searches', () => {
  const r = parseArgs([...query,'--spec','256GB','--spec','蓝色'])
  assert.deepEqual(r.specs,['256GB','蓝色'])
  assert.throws(()=>parseArgs([...query,'--spec','https://example.invalid']),/usage/)
  assert.throws(()=>parseArgs([...query,'--spec','a','--spec','b','--spec','c','--spec','d']),/usage/)
})

test('bridge accepts the sentinel on either stream and does not leak raw navigation output', () => {
  const result = {status:'ok',items:[]}
  for (const stream of ['stdout','stderr']) {
    const value = browserRound({type:'search',request:{model:'M8 Pro'}}, (exe,args,opts) => {
      assert.equal(exe,'ego-browser')
      assert.deepEqual(args,['nodejs'])
      assert.equal(opts.shell,undefined)
      assert.ok(!('SPENDWISE_HAINA_API_KEY' in opts.env))
      assert.doesNotMatch(opts.input,/process\.env|SPENDWISE_HAINA_API_KEY|\.fetch\(/)
      return {status:0,[stream]:'navigation-private-test\nSW_RESULT '+JSON.stringify(result)+'\n[private test]\n'}
    })
    assert.deepEqual(value,result)
  }
  assert.deepEqual(browserRound({},()=>({status:1,stderr:'unexpected private text'})),{status:'browser_error'})
  assert.deepEqual(browserRound({},()=>({status:1,stderr:'[space user_control]'})),{status:'manual',reason:'control'})
  assert.deepEqual(browserRound({},()=>({error:{code:'ENOENT'}})),{status:'unavailable'})
})

test('browser subprocess never inherits a Haina key with Windows environment casing', () => {
  const parent = {Path:'folder', SPENDWISE_HAINA_API_KEY:'synthetic-upper',
    spendwise_haina_api_key:'synthetic-lower', SpendWise_Haina_API_Key:'synthetic-mixed'}
  const result = browserRound({}, (_exe, _args, opts) => {
    assert.deepEqual(opts.env, {Path:'folder'})
    assert.doesNotMatch(opts.input,/synthetic-/)
    return {status:0,stdout:'SW_RESULT {"status":"ok"}'}
  }, parent)
  assert.deepEqual(result,{status:'ok'})
  assert.equal(Object.keys(parent).length,4)
})

test('an invisible login frame alone is not a blocking prompt', () => {
  const oldDoc = globalThis.document, oldLocation = globalThis.location
  let visible=false
  const frame = { getBoundingClientRect:()=>({height:400,width:400}),closest:()=>null,
    checkVisibility:()=>visible }
  try {
    globalThis.location = {hostname:'item.jd.com'}
    globalThis.document = {title:'示例 M8 Pro',querySelectorAll:s=>s.includes('passport')?[frame]:[]}
    assert.equal(dom.gate(),null)
    visible=true
    assert.equal(dom.gate(),'login')
    visible=false
    globalThis.location.hostname='passport.jd.com'
    assert.equal(dom.gate(),'login')
    globalThis.location.hostname='item.jd.com'
    globalThis.document.title='安全验证'
    assert.equal(dom.gate(),'verification')
  } finally {
    if (oldDoc === undefined) delete globalThis.document
    else globalThis.document=oldDoc
    if (oldLocation === undefined) delete globalThis.location
    else globalThis.location=oldLocation
  }
})

test('search extracts actual card price instead of the advertised saving and strips tracking', () => {
  const oldDoc = globalThis.document, oldLocation = globalThis.location
  const c = {getBoundingClientRect:()=>({height:100}),dataset:{sku:'30000001'},
    innerText:'示例 M8 Pro\n领政府补贴减￥89.9\n¥\n809\n.\n1\n补贴领后价\n¥899\n甲店',
    querySelector:()=>({innerText:'¥\n809\n.\n1'})}
  try {
    globalThis.document={querySelectorAll:()=>[c]}
    globalThis.location={protocol:'https:',hostname:'search.jd.com'}
    const [first] = dom.searchCards({model:'M8 Pro',jd:true})
    assert.equal(first.price,'¥\n809\n.\n1')
    assert.equal(first.promo,'补贴')
    globalThis.location.hostname='s.taobao.com'
    c.href='https://detail.tmall.com/item.htm?id=80000004&private=test-string'
    const [second] = dom.searchCards({model:'M8 Pro',jd:false})
    assert.equal(second.id,'80000004')
    assert.doesNotMatch(JSON.stringify(second),/test-string|private|https:/)
    c.innerText='示例 M8 Pro\n￥1,299.95\n4人付款\n甲店'
    assert.equal(dom.searchCards({model:'M8 Pro',jd:false})[0].price,'￥1,299.95')
    c.href='https://example.invalid/item.htm?id=80000004'
    assert.deepEqual(dom.searchCards({model:'M8 Pro',jd:false}),[])
  } finally {
    if (oldDoc === undefined) delete globalThis.document
    else globalThis.document=oldDoc
    if (oldLocation === undefined) delete globalThis.location
    else globalThis.location=oldLocation
  }
})

test('the pending list resumes only the blocked and later pages, then untouched sites', () => {
  const cfg = parseArgs(query)
  const search = {status:'ok',items:[{site:'jd',id:'30000001'},{site:'jd',id:'30000002'}]}
  const out = compare(cfg,s=>{
    if (s.type==='search') return search
    return s.candidate.id === '30000001' ? {status:'ok',page:{issue:'未读取'}} : {status:'manual',reason:'login'}
  })
  assert.equal(out.pause.pending,'jd:30000002,taobao,tmall')
  assert.equal(out.coverage[0].checked,1)
  const flags = [...query,'--resume','--pending',out.pause.pending]
  const actual=[]
  const result = compare(parseArgs(flags),step=>{
    actual.push(step)
    if (step.finish) return {status:'finished'}
    if (step.type==='search') return {status:'ok',items:[]}
    return {status:'ok',page:{issue:'未读取'}}
  })
  assert.equal(result.status,'complete')
  assert.deepEqual(actual.map(s=>s.type || 'finish'),['detail','search','finish'])
  assert.equal(actual[0].resume,true)
  assert.equal(actual[0].candidate.id,'30000002')
  assert.equal(actual[1].resume,false)
  assert.equal(actual[1].site,'taobao')
  assert.doesNotMatch(JSON.stringify(actual),/30000001/)
})

test('a pending argument cannot expand an explicit list or silently resume another site', () => {
  for (const flags of [
    ['--pending','jd:30000002'],['--resume','--pending','https://example.invalid'],
    ['--resume','--sites','jd','--pending','tmall'],['--resume','--item','jd:30000001','--pending','jd:30000002'],
    ['--resume','--item','jd:30000001','--pending','jd'],['--resume','--pending','jd,jd:30000001']
  ]) assert.throws(()=>parseArgs([...query,...flags]), /usage/)
})

test('JD hidden out-of-stock items are revealed through the designated toggle only',async()=>{
  let open = false
  const jd={site:'jd',id:'30000001'}
  const model='Q27W5X'
  const log=[]
  const fake={
    snapshot:async()=>{log.push('snapshot')},
    evaluate:async fn=>{
      if(fn===dom.gate) return null
      if(fn!==dom.detailView) return true
      return {...jd,sku:jd.id,title:'示例 Q27W5',selected:['Q27W5'],folded:!open,
        options:open?[{label:model+'/4K专业设计',disabled:true}]:[]}
    },
    waitForFunction:async()=>true,
    click:async selector=>{log.push(selector);open=true}
  }
  const result=await detail(fake,jd,model)
  assert.equal(result.unavailable,model+'/4K专业设计')
  assert.deepEqual(log,['snapshot','loc=css:.specification-item-nostock--toggle'])
})

// Execute the exact serialized browser-round program in a local Node process.
// The fixture has no browser connection, disk state, seller records or external requests.
test('packaged workflow bridges both searches, variant change, separation of totals and finish',()=>{
  const fakeBrowser = function fakeBrowser() {
    const name = '省钱skill 同款价格核对'
    let url, picked = false
    const cards = [
      {site:'jd',id:'10000001',title:'示例 M8 Pro',price:'￥849',shop:'甲店'},
      {site:'jd',id:'10000002',title:'示例 M8 Pro 展示机',price:'￥399',shop:'其他店'},
      {site:'taobao',id:'80000001',title:'示例 M8 / M8 Pro',price:'￥599',shop:'乙店'},
      {site:'tmall',id:'80000002',title:'示例 M8 Pro',price:'￥799',shop:'丙店'}
    ]
    const mock = {
      cdp:async()=>({targetInfo:{}}),
      goto:async u=>{url=new URL(u)},
      waitForFunction:async()=>true,
      snapshot:async()=>{},
      click:async selector=>{
        if(selector!=='loc=css:[class*="valueItem--"] >> nth=1') throw new Error('unexpected click')
        picked=true
      },
      evaluate:async fn=>{
        if(fn.name==='gate') return null
        if(fn.name==='priceSettled') return true
        if(fn.name==='searchCards') return cards.filter(c=>(c.site==='jd') === (url.hostname==='search.jd.com'))
        if(fn.name!=='detailView') throw new Error('unexpected evaluate')
        const id=url.searchParams.get('id') || url.pathname.split('/')[1].split('.')[0]
        const {title,shop,site}=cards.find(c=>c.id===id)
        const current = site!=='taobao' || picked
        const sku = site==='jd'?id:current?'40000002':'40000001'
        const options=[{label:'M8',index:0,picked:!current},{label:'M8 Pro',index:1,picked:current,safe:true}]
        return {title,shop,site,id,sku,qty:1,stock:'有货',shipping:'包邮',complete:true,options,
          selected:[current?'M8 Pro':'M8'],main:'¥849',
          block:site==='tmall'?'券后价 ¥799':site==='jd'?'¥849':picked?'¥899':'¥599'}
      }
    }
    const task = {tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>mock,finish:async()=>{}}
    return {listTaskSpaces:async()=>[{name,ownership:'agent'}],useTaskSpace:async()=>task,
      createTaskSpace:async()=>task,takeOverTaskSpace:async()=>{throw new Error('unexpected resume')}}
  }
  const prefix = 'const {listTaskSpaces,useTaskSpace,createTaskSpace,takeOverTaskSpace}=('+fakeBrowser.toString()+')()\n'
  const calls = []
  const run = step=>browserRound(step,(_exe,_args,opts)=>{
    calls.push(step.type || 'finish')
    const proc = spawnSync(process.execPath,['--input-type=module'],{encoding:'utf8',input:prefix+opts.input})
    assert.equal(proc.status,0,proc.stderr)
    return proc
  })
  const r=compare(parseArgs([...query,'--baseline','899']),run)
  assert.equal(r.status,'complete')
  assert.deepEqual(calls,['search','detail','search','detail','detail','finish'])
  assert.deepEqual(r.page.map(x=>x.total),['849.00','899.00'])
  assert.equal(r.page[0].belowReference,'50.00')
  assert.equal(r.conditional[0].total,'799.00')
  assert.equal(r.coverage[0].rejected,1)
  assert.equal(r.distinctShops,2)
})

test('JD URL changes need proof that the selected SKU changed within the same shop', () => {
  const cfg = parseArgs([...query,'--item','jd:10000001'])
  const check = switchedFrom=>compare(cfg,s=>s.finish ? {status:'finished'} : {status:'ok',page:{
    ...page,site:'jd',id:'10000002',sku:'10000002',main:'￥849',switchedFrom,
  }})
  assert.equal(check(undefined).review.length,1)
  const r=check('10000001')
  assert.equal(r.page[0].originalListing,'https://item.jd.com/10000001.html')
  assert.equal(r.page[0].url,'https://item.jd.com/10000002.html')
})

test('confirmed resume can read the matched page without reloading its selected offer',async()=>{
  const calls = []
  const mock = {
    evaluate:async fn=>{
      if (fn===dom.gate) return null
      if (fn===dom.detailView) return {...page,options:[{...option,picked:true}]}
      return true
    },
    goto:async()=>{throw new Error('unexpected reload')},
    waitForFunction:async()=>true
  }
  const api={
    listTaskSpaces:async()=>[{name:SPACE,ownership:'agentDelegatedToUser'}],
    takeOverTaskSpace:async()=>{calls.push('resume');return {tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>mock}}
  }
  const result=await runRound(api,{type:'detail',candidate:target,site:'tmall',first:true,resume:true,request:parseArgs(query)})
  assert.deepEqual(calls,['resume'])
  assert.equal(result.status,'ok')
  assert.equal(result.page.stable,true)
})

test('a timeout that left the last product on screen is never accepted as a new result',async()=>{
  const mock = {
    cdp:async()=>({targetInfo:{}}),
    goto:async()=>{throw new Error('timed out')},
    url:async()=>'https://detail.tmall.com/item.htm?id=80000003',
    evaluate:async fn=>{assert.equal(fn,dom.gate);return null}
  }
  const api={
    listTaskSpaces:async()=>[{name:SPACE,ownership:'agent'}],
    useTaskSpace:async()=>({tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>mock})
  }
  const result=await runRound(api,{type:'detail',candidate:target,site:'tmall',request:parseArgs(query)})
  assert.equal(result.status,'ok')
  assert.ok(result.page.issue)
  assert.equal(result.page.block,undefined)
})
