// Synthetic listings only. Never launch a real browser, contact a seller or use buyer data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs, compare, browserRound } from '../skills/spendwise/scripts/compare.mjs'
import { searchURL, runRound, SPACE } from '../skills/spendwise/scripts/browser.mjs'
import { itemURL, report, shortlist } from '../skills/spendwise/scripts/offers.mjs'
import { checkPicture, delivery, listingFacts } from '../skills/spendwise/scripts/goofish.mjs'
import * as dom from '../skills/spendwise/scripts/dom.mjs'

const query = ['--brand','示例','--model','M8 Pro']
const all = [...query,'--sites','jd,taobao,tmall,goofish']
const request = parseArgs(all)
const item = {site:'goofish', id:'90000001'}
const url = 'https://www.goofish.com/item?id=90000001'
const base = { ...item, title:'示例 M8 Pro 256GB', description:'闲置 九五成新，箱说齐全，配件齐全，仍在保，有发票',
  block:'￥889', shipping:'包邮', stock:'在售', stable:true }
const facts = (changes={},req=request) => listingFacts({...base,...changes},req)
const idle = (changes={},id=item.id) => ({candidate:{...item,id},page:{...item,id,resale:facts(changes)}})
const retail = (block='¥899', id='80000001') => ({candidate:{site:'taobao',id},page:{
  site:'taobao',id,sku:'30000001',title:'示例 M8 Pro',shop:'甲店',selected:['M8 Pro'],
  stock:'有货',complete:true,qty:1,stable:true,shipping:'包邮',block }})

test('public Goofish references use a numeric item id, no SKU, userinfo, tracking, redirect or private input',()=>{
  assert.equal(itemURL('goofish',item.id),url)
  assert.equal(itemURL('goofish',item.id,'10000000'),null)
  for (const ref of ['goofish:90000001',url,url.replace('www.','')]) {
    assert.deepEqual(parseArgs(['--inspect',ref]).inspect,item)
    assert.deepEqual(parseArgs([...query,'--item',ref]).items,[item])
  }
  for (const bad of ['goofish:12','goofish:90000001:40000002',url+'&id=90000002',url+'&spm=private',
    url+'#data',url.replace('www.','user@'),url.replace('.com','.com.example'),url.replace('https:','http:'),
    url.replace('/item','/order'),url.replace('/item','/redirect/../item'),url.replace('?id=', '?orderId=')]) {
    assert.throws(()=>parseArgs(['--inspect',bad]),/usage/)
    assert.throws(()=>parseArgs([...query,'--item',bad]),/usage/)
  }
  assert.throws(()=>parseArgs([...query,'--sites','jd','--item','goofish:90000001']),/usage/)
})

test('a separate search follows retail, and a Goofish-only request never opens retail',()=>{
  assert.equal(searchURL('goofish',request),'https://www.goofish.com/search?q='+encodeURIComponent('示例 M8 Pro'))
  for (const [args,sites] of [[all,['jd','taobao','goofish']],[[...query,'--sites','goofish'],['goofish']]]) {
    const calls=[]
    const result=compare(parseArgs([...args,'--baseline','925.19']),step=>{
      calls.push(step)
      if (step.finish) return {status:'finished'}
      if (step.type==='search') return {status:'ok',items:step.site==='goofish'?[item]:[]}
      return {status:'ok',page:idle().page}
    })
    assert.deepEqual(calls.filter(s=>s.type==='search').map(s=>s.site),sites)
    const ali=calls.find(s=>s.site==='taobao')
    if(ali) assert.deepEqual(ali.sites,['taobao','tmall'])
    assert.deepEqual(result.coverage.at(-1).scope,['闲鱼'])
    assert.equal(result.resale[0].belowReference,'36.19')
    assert.doesNotMatch(JSON.stringify(calls),/92519|925\.19|baseline/)
    assert.equal(result.page.length,0)
    assert.equal(result.distinctShops,0)
  }
})

test('only match usable search leads, not offers to buy, broken units, parts, rentals or deposits',()=>{
  const card = (title,n) => ({...item,title:'示例 M8 Pro '+title,id:String(90000001+n),price:'￥999',used:true,shop:'do-not-print'})
  const ads = ['求购','闲置 95新','已拆封','高价回收','租赁','仅售配件','定金','已售出','故障机','全新未拆封']
  const out = shortlist([...ads.map(card),card('重复',1),{...card('',12),title:'M8 Pro Max'}],request,['goofish'])
  assert.deepEqual(out.items.map(c=>c.id),['90000002','90000003','90000010'])
  assert.doesNotMatch(JSON.stringify(out),/do-not-print|title|shop/)
  assert.equal(shortlist([card('闲置',0)],request,['taobao']).items.length,0)
})

test('sealed and used listings never win a retail rank or change retail shop counts',()=>{
  const result=report(request,[retail(),retail('会员价 ¥799','80000002'),
    retail('¥900\n已享受：\n立减90元','80000003'),
    idle({description:'全新未拆封',block:'¥898.99'}),
    idle({block:'¥799.95',shipping:'运费 10.05 元'},'90000002'),
    idle({block:'¥899',shipping:'运费 6 元'},'90000003')],[])
  assert.deepEqual(result.page.map(r=>r.total),['899.00'])
  assert.equal(result.distinctShops,1)
  assert.equal(result.conditional[0].total,'799.00')
  assert.equal(result.estimate[0].total,'810.00')
  assert.deepEqual(result.resale.map(r=>r.belowNew),['89.00','0.01','-6.00'])
  assert.equal(result.resale[1].condition,'未拆封')
  assert.match(result.resale[1].reminder,/购买凭证.*保修.*转移.*验货.*退换/)
  assert.match(result.resale[2].reminder,/没有价格优势/)
  assert.equal(report(request,[idle(),retail('券后价 ¥800')],[]).resale[0].belowNew,undefined)
})

test('conflicting prices or availability on one listing go to review',()=>{
  for (const patch of [{block:'￥888'},{stock:'已售出'}]) {
    const out=report(request,[idle(),idle(patch),idle()],[])
    assert.equal(out.resale.length,0)
    assert.equal(out.review.length,1)
  }
})

test('read declared condition, box, accessories, proof and warranty with negative qualifiers',()=>{
  const good=facts()
  assert.equal(good.condition,'九五成新')
  assert.equal(good.box,'箱说齐全')
  assert.equal(good.accessories,'配件齐全')
  assert.match(good.warranty,/声称在保/)
  assert.match(good.proof,/声称有凭证/)
  const other=facts({description:'已拆封，仅主机，无原箱，配件不全，无票，不在保，不退不换，有划痕'})
  assert.match(other.condition,/已拆封/)
  assert.match(other.box,/缺包装/)
  assert.match(other.accessories,/缺配件/)
  assert.match(other.warranty,/过保/)
  assert.match(other.proof,/缺凭证/)
  assert.equal(other.concerns.length,2)
  assert.match(facts({description:'未过保'}).warranty,/声称在保/)
  assert.equal(facts({description:'二手 95新'}).condition,'95新')
  assert.equal(facts({description:'闲置'}).warranty,'未说明')
  assert.equal(facts({description:'闲置'}).condition,'未说明')
})

test('delivered totals require unambiguous freight, never assuming free collection or postage',()=>{
  for (const [label,mode] of [['运费到付','到付'],['自提','仅自提'],['仅限同城自提','仅自提'],
    ['邮费自理','邮费自理'],['不包邮','邮费自理'],['不支持包邮','邮费自理'],['','运费未说明']]) {
    const r=facts({shipping:label})
    assert.equal(r.kind,'review',label)
    assert.equal(r.shippingMode,mode)
    assert.equal(r.displayed,'889.00')
    assert.equal(r.total,undefined)
    assert.equal(r.shipping,null)
  }
  for (const label of ['运费20元起','运费12至18元','江浙沪包邮','包邮，偏远另算','运费待定','满一千包邮','运费 1.009 元',
    '邮费到付 20元','可自提','运费12元 运费20元','不议价包邮']) assert.equal(delivery(label).shipping,null,label)
  assert.equal(delivery('包邮','不包邮').shipping,null)
  assert.equal(delivery('包邮','只自提').shipping,null)
  assert.equal(delivery('包邮','邮费到付').shipping,null)
  for (const text of ['外加 15 元快递','另加15元运费','邮费另付15元','另收运费15元','外加15块快递费']) {
    assert.equal(delivery(text).shipping,'15.00',text)
    assert.equal(facts({description:text,shipping:''}).total,'904.00',text)
  }
  assert.equal(facts({description:'外加 15 元包装费'}).total,undefined)
  assert.equal(facts({description:'盒说齐全，有包装盒'}).kind,'resale')
  assert.equal(delivery('运费 12.50 元').shipping,'12.50')
  assert.equal(delivery('邮费自理，邮费￥15').shipping,'15.00')
  assert.equal(delivery('包邮').shipping,'0.00')
})

test('stale, mismatched, negotiated, promotional and multi-item offers cannot enter comparisons',()=>{
  for (const patch of [{stable:false},{stock:'未知'},{stock:'已下架'},{special:true},{title:'示例 M8 Pro Max'},
    {title:'示例 M8 / M8 Pro'},{title:'其他 M8 Pro'},{description:'两台打包价'},{description:'已售出'},
    {description:'2件起购'},{description:'定金'},{description:'标价仅供参考'},{description:'另收包装费'},
    {block:'¥100起'},{block:'¥900-1200'},{block:'¥8.88 每期'},{block:'¥0'},{block:'¥889 ¥999'},
    {block:'¥1,89'},{truncated:true}]) assert.equal(facts(patch).total,undefined,JSON.stringify(patch))
  assert.equal(facts({}, {...request,specs:['128GB']}).total,undefined)
  assert.equal(facts({}, {...request,specs:['256GB']}).total,'889.00')
})

test('screenshot transcriptions run locally, keep shipping uncertainty and do not echo arbitrary text',()=>{
  const script=fileURLToPath(new URL('../skills/spendwise/scripts/goofish.mjs',import.meta.url))
  const input={model:'M8 Pro',details:'M8 Pro 仅拆封 配件齐全 有发票 未过保 示例说明',price:'¥1,299.90',shipping:'运费 10.15元',newTotal:'1310'}
  const cli=patch=>spawnSync(process.execPath,[script],{encoding:'utf8',input:JSON.stringify({...input,...patch})})
  const proc=cli({})
  assert.equal(proc.status,0)
  const out=JSON.parse(proc.stdout)
  assert.equal(out.projectedTotal,'1310.05')
  assert.equal(out.belowNew,'-0.05')
  assert.match(out.reminder,/没有价格优势/)
  assert.match(out.stock,/未核/)
  assert.equal(out.total,undefined)
  assert.doesNotMatch(proc.stdout,/示例说明|details|description/)
  for (const patch of [{shipping:'仅自提'},{shipping:null},{shipping:'邮费自理'},{price:'￥10起'},
    {details:'M8 仅拆封'},{details:'M8 Pro 押金'},{details:'M8 Pro 已卖出'}]) {
    const data=checkPicture({...input,...patch})
    assert.equal(data.projectedTotal,undefined)
    assert.equal(data.belowNew,undefined)
  }
  for (const patch of [{link:url},{details:'M8 Pro 微信 sample'},{details:'https://example.invalid'},
    {price:{value:10}},{newTotal:'800.778'}]) {
    const proc=cli(patch)
    assert.equal(proc.status,2)
    assert.deepEqual(JSON.parse(proc.stdout),{status:'invalid_input'})
  }
})

test('locked Goofish leg retains retail results and resumes just the pending listing',()=>{
  const log=[]
  const out=compare(request,step=>{
    log.push(step)
    if (step.type==='search') return {status:'ok',items:step.site==='goofish'?[item]:
      step.site==='taobao'?[retail().candidate]:[]}
    return step.site==='goofish' ? {status:'manual',reason:'login'} : {status:'ok',page:retail().page}
  })
  assert.equal(out.status,'manual')
  assert.equal(out.pause.pending,'goofish:90000001')
  assert.equal(out.pause.site,'闲鱼')
  assert.equal(out.page[0].total,'899.00')
  assert.ok(!log.some(step=>step.finish))
  const resumed=[]
  const later=compare(parseArgs([...all,'--resume','--pending',out.pause.pending]),s=>{
    resumed.push(s)
    return s.finish ? {status:'finished'} : {status:'ok',page:idle().page}
  })
  assert.deepEqual(resumed.map(s=>s.type||'finish'),['detail','finish'])
  assert.equal(resumed[0].resume,true)
  assert.equal(later.resale[0].total,'889.00')
  assert.equal(later.resale[0].belowNew,undefined)
  assert.throws(()=>parseArgs([...query,'--sites','jd','--resume','--pending','goofish']),/usage/)
  const early=compare(request,()=>({status:'manual',reason:'login'}))
  assert.equal(early.pause.pending,'jd,taobao,tmall,goofish')
})

test('inspect compares two stable reads, never clicks and never returns the seller document',async()=>{
  for(const patch of [{},{shipping:'运费 12 元'},{description:'other'},{id:'90000002'},{stock:'已下架'},{block:'¥800'}]) {
    const calls=[]
    let reads=0
    const page={
      cdp:async()=>({targetInfo:{}}),
      goto:async u=>{calls.push(u)},
      waitForFunction:async fn=>{assert.equal(fn,dom.goofishReady)},
      evaluate:async fn=>{
        if(fn===dom.gate)return null
        if(fn===dom.priceSettled)return true
        assert.equal(fn,dom.goofishView)
        return { ...base, description:'仅拆封 原箱原说 私人内容不应显示', seller:'private',...(reads++ ? patch : {}) }
      }
    }
    const task={tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>page}
    const api={listTaskSpaces:async()=>[],createTaskSpace:async()=>task}
    const r=await runRound(api,{first:true,type:'inspect',site:'goofish',candidate:item})
    assert.deepEqual(calls,[url])
    assert.equal(reads,2)
    assert.doesNotMatch(JSON.stringify(r),/private|私人内容|description|seller|block/)
    const {inspection}=compare(parseArgs(['--inspect',url]),s=>s.finish?{status:'finished'}:r)
    assert.equal(inspection.site,'闲鱼')
    assert.equal(inspection.url,url)
    if (Object.keys(patch).length) {
      assert.ok(inspection.reason)
      assert.equal(inspection.total,undefined)
    } else {
      assert.deepEqual(inspection.modelHints,['M8 Pro'])
      assert.equal(inspection.total,'889.00')
      assert.equal(inspection.priceKind,'resale')
    }
  }
})

test('a visible Goofish login iframe pauses the detail workflow, hidden frames do not',async()=>{
  const saved=[globalThis.document,globalThis.location]
  let visible=true
  try {
    const frame={getBoundingClientRect:()=>({height:400,width:400}),closest:()=>null,checkVisibility:()=>visible}
    globalThis.location=new URL(url)
    globalThis.document={title:'示例商品',querySelectorAll:selector=>selector.includes('passport.goofish.com')?[frame]:[]}
    const trace=[]
    const page={goto:async()=>{},cdp:async()=>({targetInfo:{}}),
      evaluate:async fn=>{assert.equal(fn,dom.gate); return fn()}}
    const task={tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>page,handOff:async()=>trace.push('manual')}
    const api={listTaskSpaces:async()=>[],createTaskSpace:async()=>task}
    const step={first:true,type:'detail',site:'goofish',candidate:item,request}
    assert.deepEqual(await runRound(api,step),{status:'manual',reason:'login'})
    assert.deepEqual(trace,['manual'])
    visible=false
    assert.equal(dom.gate(),null)
    api.listTaskSpaces=async()=>[{name:SPACE,ownership:'agentDelegatedToUser'}]
    assert.deepEqual(await runRound(api,step),{status:'manual',reason:'control'})
  } finally {
    ;[globalThis.document,globalThis.location]=saved
  }
})

function visibleNode(innerText,extra={}) {
  return {innerText,getBoundingClientRect:()=>({height:20,width:120}),checkVisibility:()=>true,closest:()=>null,...extra}
}

test('search cards canonicalize item links, validate query and only expose public product fields',()=>{
  const saved=[globalThis.document,globalThis.location]
  try {
    const card=(href,title='示例 M8 Pro 99成新')=>visibleNode('私人内容',{
      href,querySelector:s=>s.includes('price-wrap--') ? visibleNode('¥\n759\n.9') :
        s.includes('price') ? visibleNode('¥759.9 12人想要') : visibleNode(title)})
    globalThis.location=new URL(searchURL('goofish',request))
    globalThis.document={querySelectorAll:()=>[card(url+'&spm=private'),card(url+'&id=90000002'),
      card(url.replace('www.','foo.')),card(url.replace('www.','buyer@')),card(url.replace('/item','/user')),
      card(url.replace('https','http')),card(url,'M8 Pro 联系电话'),card(url.replace('.com','.com.other'))]}
    const cards=dom.goofishCards('示例 M8 Pro')
    assert.equal(cards.length,1)
    assert.equal(cards[0].id,item.id)
    assert.equal(cards[0].price,'¥759.9')
    assert.doesNotMatch(JSON.stringify(cards),/private|spm|私人内容/)
    assert.equal(dom.goofishCards('其他'),null)
    globalThis.location=new URL('https://example.invalid/search?q=M8')
    assert.equal(dom.goofishCards('M8'),null)
  } finally {
    ;[globalThis.document,globalThis.location]=saved
  }
})

test('product scope and visibility exclude crossed-out prices, seller contact fields and unrelated listings',()=>{
  const saved=[globalThis.document,globalThis.location]
  try {
    const price=visibleNode('899',{closest:s=>s.includes('tips--')?{}:null})
    const old=visibleNode('¥ 1599',{closest:s=>s.includes('del')?{}:null})
    const desc=visibleNode('示例 M8 Pro 九成新，微信 sampleprivate，电话 123456789，配件齐全')
    const note=visibleNode('')
    const action=visibleNode('立即购买')
    let extra=[]
    const panel=visibleNode('',{querySelectorAll:sel=>{
      if (sel.includes('price--')) return [price,old,...extra]
      if (sel.includes('tips--')) return [note]
      if (sel.includes('post--')) return [visibleNode('包邮')]
      return []
    }})
    const rec=visibleNode('推荐低价',{closest:sel=>sel.includes('recommend')?{}:null})
    const root=visibleNode('',{querySelectorAll:sel=>{
      if (sel.includes('item-main-info')) return [panel,rec]
      if (sel.includes('item-desc')) return [desc]
      if (sel.includes('buy--')) return [action]
      return []
    }})
    globalThis.document={querySelectorAll:sel=>sel.includes('item-main-container')?[root]:[]}
    globalThis.location=new URL(url+'&spm=private')
    const data=dom.goofishView()
    assert.equal(data.block,'899')
    assert.equal(data.stock,'在售')
    assert.doesNotMatch(JSON.stringify(data),/1599|sampleprivate|123456789|微信|电话|spm/)
    assert.equal(listingFacts({...data,stable:true},request).total,'899.00')
    desc.innerText='示例 M8 Pro，收货地址另算运费，微信 sampleprivate'
    const redacted=dom.goofishView()
    assert.doesNotMatch(JSON.stringify(redacted),/收货地址|sampleprivate/)
    assert.equal(listingFacts({...redacted,stable:true},request).kind,'review')
    action.innerText='已售出'
    assert.equal(dom.goofishView().stock,'已售出')
    note.innerText='砍价后，直接买 ¥999'
    assert.equal(dom.goofishView().special,true)
    extra=[visibleNode('¥ 599')]
    assert.equal(dom.goofishView().block,'')
    for(const bad of [url+'&id=90000002',url.replace('www.','x.'),url.replace('/item','/profile')]) {
      globalThis.location=new URL(bad)
      assert.deepEqual(dom.goofishView(),{})
    }
  } finally {
    ;[globalThis.document,globalThis.location]=saved
  }
})

test('the real Node bridge sends only allowed fields and returns only reviewed Goofish facts',()=>{
  function fakeBrowser() {
    const page={
      cdp:async()=>({targetInfo:{}}),
      goto:async u=>{if (!/^https:\/\/www\.goofish\.com\/(?:item\?id=90000001|search\?q=M8%20Pro)$/.test(u)) throw Error('wrong page')},
      waitForFunction:async fn=>{if (fn.name!=='goofishReady') throw Error('unexpected wait')},
      evaluate:async(fn,arg)=>{
        if(fn.name==='gate')return null
        if(fn.name==='priceSettled')return true
        if(fn.name==='goofishCards' && arg==='M8 Pro')return [
          {site:'goofish',id:'90000001',title:'M8 Pro 九成新',price:'¥700',shop:'private-seller',used:true}]
        if(fn.name==='goofishView')return {site:'goofish',id:'90000001',title:'M8 Pro',
          description:'九成新 箱说齐全 在保 无票 do-not-print',shipping:'运费 12元',stock:'在售',block:'¥715'}
        throw Error('unexpected operation')
      }
    }
    const task={tabs:async()=>[{label:'p1',openedBy:'agent'}],page:()=>page,finish:async()=>{}}
    return {listTaskSpaces:async()=>[{name:'省钱skill 同款价格核对',ownership:'agent'}],
      createTaskSpace:async()=>task,useTaskSpace:async()=>task,takeOverTaskSpace:async()=>{throw Error('unexpected')}}
  }
  const prefix='const {listTaskSpaces,useTaskSpace,createTaskSpace,takeOverTaskSpace}=('+fakeBrowser.toString()+')()\n'
  const calls=[]
  const req=parseArgs(['--model','M8 Pro','--sites','goofish','--baseline','899.95'])
  const r=compare(req,step=>browserRound(step,(_exe,_args,opts)=>{
    calls.push(step.type||'finish')
    assert.doesNotMatch(opts.input,/89995|899\.95|baseline/)
    const proc=spawnSync(process.execPath,['--input-type=module'],{input:prefix+opts.input,encoding:'utf8'})
    assert.equal(proc.status,0,proc.stderr)
    assert.doesNotMatch(proc.stdout,/private-seller|do-not-print|description/)
    return proc
  }))
  assert.deepEqual(calls,['search','detail','finish'])
  assert.equal(r.status,'complete')
  assert.equal(r.page.length,0)
  assert.equal(r.resale[0].listing,'700.00')
  assert.equal(r.resale[0].total,'727.00')
  assert.equal(r.resale[0].belowReference,'172.95')
})

test('distinguish outgoing postage, return policies, optional pickup and seller preconditions',()=>{
  for (const text of ['退货包邮','退货免邮','七天无理由包邮退','退货运费由卖家承担']) {
    assert.equal(delivery('',text).shipping,null,text)
  }
  assert.equal(delivery('包邮 可自提').shipping,'0.00')
  assert.equal(delivery('包邮','仅限当面交易').shippingMode,'仅自提')
  assert.equal(delivery('运费 15 元','退货包邮').shipping,'15.00')
  assert.equal(delivery('免运费','退货运费买家承担').shipping,'0.00')
  for (const text of ['不联系不发货','未确认请先联系再发货','拍前务必咨询']) {
    const r=delivery('包邮 可自提',text)
    assert.equal(r.shippingMode,'发货需另行确认')
    assert.equal(r.shipping,null)
  }
})

test('long accessory ads and a non-purchasable price do not crowd out the matching device',()=>{
  const rows=['显示器 原包装箱 只有箱子','原装支架和底座 个人闲置','原装纸箱 适合搬家',
    '显示器包装带泡沫 自提','不需要拍 价格有波动','显示器 配件齐全 有原箱'].map((title,n)=>({
      site:'goofish',title:'示例 M8 Pro '+title, price:'￥'+(2+n), id:String(90000001+n)
    }))
  const r=shortlist(rows,{...request,limit:1},['goofish'])
  assert.equal(r.rejected,5)
  assert.equal(r.items[0].id,'90000006')
})

test('negations, dispatch times and parcel weights are not postage quotes',()=>{
  for(const text of ['非包邮','不能包邮','不一定包邮','不保证包邮','是否包邮','包邮吗','无法免邮',
    '快递3天到','快递 24 小时内发出','快递15公斤','快递10kg','快递24h','运费不明']) {
    assert.equal(delivery(text).shipping,null,text)
    assert.equal(facts({shipping:text}).total,undefined,text)
  }
  assert.equal(delivery('包邮','不能包邮').shipping,null)
  assert.equal(delivery('包邮','不支持到付').shipping,'0.00')
  assert.equal(delivery('包邮','快递24小时内发出').shipping,'0.00')
  assert.equal(delivery('快递15元').shipping,'15.00')
  assert.equal(delivery('快递费 15.99').shipping,'15.99')
})

test('similar model suffixes and multiple storage choices cannot substantiate one offer',()=>{
  for(const description of ['另有 M8 Pro Max','M8 Pro Plus','M8 Pro-B','128G/256G','128GB 或 256GB','128、256GB']) {
    const f=facts({description})
    assert.equal(f.kind,'review',description)
    assert.equal(f.total,undefined)
  }
  for(const description of ['配件齐全，原装支架和底座','有支架和底座','带原装支架和底座','8GB + 256GB']) {
    assert.equal(facts({description}).kind,'resale',description)
  }
})

test('malformed resale records cannot contribute to store prices or shop counts',()=>{
  for(const bad of [{kind:'page',total:'9.00'},{kind:'conditional'},{kind:'resale',total:null},{}]) {
    const result=report(request,[retail(),{candidate:item,page:{...item,resale:bad}}],[])
    assert.equal(result.page.length,1)
    assert.equal(result.distinctShops,1)
    assert.equal(result.resale.length,0)
    assert.equal(result.review.length,1)
  }
})
