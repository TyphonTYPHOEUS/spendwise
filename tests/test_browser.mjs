// These tests neither launch a browser nor contact shopping sites.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {compareOnPage,parseArgs,runComparison} from '../skills/spendwise/scripts/compare.mjs'
import * as dom from '../skills/spendwise/scripts/dom.mjs'

const all=['--brand','示例','--model','M8 Pro','--sites','jd,taobao,tmall,goofish','--baseline','869.95']
const inspect=['--inspect','tmall:80000001:30000001']
const target='https://detail.tmall.com/item.htm?id=80000001&skuId=30000001'
const fail=()=>assert.fail('unexpected browser or operation')
const deny={find:fail,local:fail,ego:fail}
const cli=fileURLToPath(new URL('../skills/spendwise/scripts/compare.mjs',import.meta.url))

test('host mode on a machine with no browser executable produces only scoped public entry points',async()=>{
  const r=spawnSync(process.execPath,[cli,...all,'--browser','host'],{encoding:'utf8',env:{...process.env,PATH:''}})
  assert.equal(r.status,0)
  const data=JSON.parse(r.stdout)
  assert.equal(data.status,'host_required')
  assert.deepEqual(data.entries.map(e=>e.sites),[['jd'],['taobao','tmall'],['goofish']])
  assert.deepEqual(data.entries.map(e=>new URL(e.url).hostname),['search.jd.com','s.taobao.com','www.goofish.com'])
  assert.doesNotMatch(r.stdout,/869|baseline|complete|ego-browser/)
  for (const [args,type,urls] of [
    [inspect,'inspect',[target]],
    [[...all,'--item','goofish:90000001'],'detail',['https://www.goofish.com/item?id=90000001']],
    [[...all,'--resume','--pending','jd:10000001,goofish'],'detail_search',
      ['https://item.jd.com/10000001.html','https://www.goofish.com/search?q='+encodeURIComponent('示例 M8 Pro')]]
  ]) {
    const out=await runComparison(parseArgs([...args,'--browser','host']),deny)
    assert.equal(out.entries.map(e=>e.type).join('_'),type)
    assert.deepEqual(out.entries.map(e=>e.url),urls)
  }
})

test('browser selection rejects executable paths, remote endpoints and ambiguous flags',()=>{
  for (const extra of [['--browser'],['--browser','auto','--browser','ego'],
    ['--browser','/tmp/untrusted'],['--browser','https://host.invalid'],
    ['--browser','chrome --other'],['--browser','constructor'],['--browsers']])
    assert.throws(()=>parseArgs([...all,...extra]),/usage/)
})

test('choose one installed browser, honor explicit choice and never silently launch Ego',async()=>{
  const list=[{name:'edge'},{name:'chrome'}]
  const calls=[]
  const options={find:()=>list,ego:fail,local:b=>{calls.push(b.name);return {status:'browser_error'}}}
  assert.equal((await runComparison(parseArgs(all),options)).status,'browser_error')
  await runComparison(parseArgs([...inspect,'--browser','chrome']),options)
  const other=await runComparison(parseArgs([...inspect,'--browser','brave']),options)
  assert.equal(other.status,'unavailable')
  assert.equal(other.entries[0].url,target)
  assert.equal((await runComparison(parseArgs(all),{...options,find:()=>[]})).status,'unavailable')
  for (const b of ['auto','chrome']) {
    const r=await runComparison(parseArgs([...all,'--browser',b,'--resume']),deny)
    assert.equal(r.status,'stopped')
  }
  assert.deepEqual(calls,['edge','chrome'])
})

test('Ego compatibility is opt-in, including resume',async()=>{
  const results=[]
  const r=await runComparison(parseArgs([...inspect,'--browser','ego','--resume']),{
    ...deny,ego:s=>{results.push(s);return {status:'manual',reason:'login'}}
  })
  assert.equal(r.browser,'ego')
  assert.equal(r.status,'manual')
  assert.equal(results.length,1)
  assert.equal(results[0].resume,true)
})

const ids={jd:'10000001',taobao:'80000002',tmall:'80000001',goofish:'90000001'}
const title='示例 M8 Pro'
function fakeTab() {
  const tab=new EventEmitter()
  Object.assign(tab,{
    href:'about:blank',urls:[],args:[],clicks:0,closed:false,gate:null,switched:false,
    url(){return this.href},isClosed(){return this.closed},
    async goto(url){this.href=url;this.urls.push(url);this.switched=false},
    async evaluate(fn,arg){
      this.args.push([fn.name,arg])
      if(fn===dom.gate) return this.gate
      if([dom.loaded,dom.goofishReady,dom.priceSettled,dom.selectionChanged].includes(fn))return true
      if([dom.searchCards,dom.goofishCards].includes(fn)){
        const sites=fn===dom.goofishCards?['goofish']:arg.jd?['jd']:['tmall','taobao']
        return sites.map(site=>({site,id:ids[site],price:'¥888',title,shop:'示例店'}))
      }
      if(fn===dom.goofishView)return {site:'goofish',id:ids.goofish,title,description:'仅拆封 在保 无票',block:'¥879',shipping:'运费15元',stock:'在售'}
      if(fn===dom.selectControl){
        assert.equal(arg.site,'tmall')
        assert.equal(arg.label,'M8 Pro')
        this.clicks++
        this.switched=true
        this.href='https://detail.tmall.com/item.htm?id=80000001&skuId=30000002'
        return true
      }
      if(fn===dom.detailView){
        const site=this.href.includes('tmall')?'tmall':this.href.includes('jd.com')?'jd':'taobao'
        const id=ids[site],picked=site!=='tmall'||this.switched
        const sku=site==='jd'?id:picked?'30000002':'30000001'
        const block=site==='jd'?'¥899':site==='taobao'?'¥909':picked?'会员价 ¥859':'¥500'
        return {site,id,sku,shop:'示例店'+site,title,stock:'有货',block,main:block,shipping:'包邮',qty:1,complete:true,
          options:[{label:'M8 Pro',picked,safe:true,index:1}],selected:[picked?'M8 Pro':'M8']}
      }
      // On a confirmed resume the adapter checks identity in the tab as well.
      if(typeof arg==='string' && arg.startsWith('https://'))return this.href===arg
      throw Error('unknown helper')
    }
  })
  return tab
}

test('an existing host tab takes precedence and uses the same four-platform comparison rules',async()=>{
  const tab=fakeTab()
  const r=await runComparison(parseArgs(all),{...deny,page:tab})
  assert.equal(r.status,'complete')
  assert.equal(r.browser,'host')
  assert.deepEqual(r.coverage.map(x=>x.checked),[1,2,1])
  assert.deepEqual(r.page.map(x=>x.total),['899.00','909.00'])
  assert.equal(r.conditional[0].total,'859.00')
  assert.equal(r.resale[0].total,'894.00')
  assert.equal(r.resale[0].belowNew,'5.00')
  assert.equal(r.resale[0].belowReference,'-24.05')
  assert.equal(r.distinctShops,2)
  assert.equal(tab.urls.length,7)
  assert.equal(tab.clicks,1)
  assert.deepEqual(tab.eventNames(),[])
  assert.doesNotMatch(JSON.stringify([tab.urls,tab.args]),/86995|869\.95|baseline|ego-browser/)
})

test('read the original link without changing the active SKU or closing the tab',async()=>{
  const tab=fakeTab()
  tab.href=target
  const r=await compareOnPage(tab,inspect)
  assert.equal(r.inspection.displayed,'500.00')
  assert.deepEqual(r.inspection.selected,['M8'])
  assert.equal(tab.clicks,0)
  assert.deepEqual(tab.urls,[])
  assert.deepEqual(tab.eventNames(),[])
  await assert.rejects(compareOnPage(tab,[...inspect,'--browser','edge']),/usage/)
})

test('a host login or verification waits for the caller and can resume on exactly that page',async()=>{
  for (const gate of ['login','verification']) {
    const tab=fakeTab()
    tab.gate=gate
    const first=await compareOnPage(tab,inspect)
    assert.equal(first.status,'manual')
    assert.equal(first.pause.reason,gate)
    assert.deepEqual(tab.args,[['gate',undefined]])
    assert.deepEqual(tab.eventNames(),[])
    tab.gate=null
    const r=await compareOnPage(tab,[...inspect,'--resume'])
    assert.equal(r.status,'complete')
    assert.equal(r.inspection.displayed,'500.00')
    assert.deepEqual(tab.urls,[target])
    assert.equal(tab.clicks,0)
  }
})

test('confirmed interactive handoff keeps prior offers and the current search, refusal stops',async()=>{
  for(const yes of [true,false]) {
    const tab=fakeTab()
    const goto=tab.goto.bind(tab)
    tab.goto=async url=>{await goto(url);if(url.includes('s.taobao.com/'))tab.gate='login'}
    let pauses=0
    const r=await compareOnPage(tab,all,{onPause:async info=>{
      assert.equal(info.reason,'login')
      pauses++
      tab.gate=null
      return yes
    }})
    assert.equal(pauses,1)
    assert.equal(r.status,yes?'complete':'stopped')
    assert.equal(r.page[0].site,'京东')
    assert.equal(tab.urls.length,yes?7:3)
    assert.equal(tab.urls.filter(u=>u.includes('s.taobao.com')).length,1)
  }
})

test('a manual handoff exports only the remaining scope and resumes without reopening completed shops',async()=>{
  const tab=fakeTab()
  const goto=tab.goto.bind(tab)
  tab.goto=async url=>{await goto(url);if(url.startsWith('https://detail.tmall.com/'))tab.gate='verification'}
  const partial=await compareOnPage(tab,all)
  assert.equal(partial.status,'manual')
  assert.equal(partial.page[0].site,'京东')
  assert.equal(partial.pause.pending,'tmall:80000001,taobao:80000002,goofish')
  assert.doesNotMatch(JSON.stringify(partial.pause),/示例|869|https:/)
  tab.gate=null
  const rest=await compareOnPage(tab,[...all,'--resume','--pending',partial.pause.pending])
  assert.equal(rest.status,'complete')
  assert.equal(rest.page.length,1)
  assert.equal(rest.page[0].site,'淘宝')
  assert.equal(rest.resale[0].total,'894.00')
  assert.equal(tab.urls.length,7)
  assert.equal(new Set(tab.urls).size,7)
})

test('a takeover during human confirmation cannot replace a new page with a shopping page',async()=>{
  const tab=fakeTab()
  tab.gate='login'
  const out=await compareOnPage(tab,inspect,{onPause:async()=>{
    tab.href='https://example.invalid/other'
    tab.gate=null
    return true
  }})
  assert.equal(out.status,'stopped')
  assert.deepEqual(tab.urls,[target])
  assert.equal(tab.clicks,0)
})

test('unrelated, replaced and closed tabs never navigate, even during resume',async()=>{
  for (const url of ['https://example.invalid/','https://detail.tmall.com.evil.invalid/item.htm?id=80000001',
    'https://detail.tmall.com/item.htm?id=80000002',target+'&id=80000001',target+'&skuId=30000003',
    target.replace('30000001','30000002'),'https://detail.tmall.com/item.htm?id=80000001']) {
    for (const args of [inspect,[...inspect,'--resume']]) {
      const tab=fakeTab()
      tab.href=url
      const r=await compareOnPage(tab,args)
      assert.equal(r.status,'stopped',url)
      assert.equal(tab.urls.length,0)
      assert.equal(tab.clicks,0)
    }
  }
  const tab=fakeTab()
  tab.closed=true
  assert.equal((await compareOnPage(tab,inspect)).status,'stopped')
})

test('popups, dialogs and file prompts pause before any clicks and remove observers',async()=>{
  for(const event of ['popup','dialog','filechooser']){
    const tab=fakeTab()
    tab.goto=async()=>{tab.emit(event);await new Promise(()=>{})}
    const r=await compareOnPage(tab,inspect)
    assert.equal(r.status,'manual')
    assert.equal(r.pause.reason,'dialog')
    assert.equal(tab.clicks,0)
    assert.deepEqual(tab.eventNames(),[])
  }
})

test('never echo browser diagnostics or treat a redirected page as evidence',async()=>{
  for(const redirect of [true,false]){
    const tab=fakeTab()
    tab.goto=async()=>{if(redirect)tab.href='https://example.invalid/private'
      else throw Error('private-diagnostic')}
    const r=await compareOnPage(tab,inspect)
    if(redirect)assert.ok(r.inspection.reason)
    else assert.equal(r.status,'browser_error')
    assert.equal(r.inspection?.displayed,undefined)
    assert.doesNotMatch(JSON.stringify(r),/private/)
  }
})
