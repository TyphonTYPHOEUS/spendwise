// All merchants, IDs, offers and models in this suite are synthetic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { matches, exclude, choose, money, yuan, firstPrice, postage, parsePrice, evaluateOffer,
  itemURL, report, shortlist } from '../skills/spendwise/scripts/offers.mjs'

const request = {brand:'示例', model:'M8 Pro', baseline:89900, limit:2}
const card = {site:'taobao',id:'80000001',hint:59900}
const detail = {site:'taobao',id:card.id,sku:'30000001',title:'示例 M8 / M8 Pro',
  shop:'甲店',selected:['M8 Pro','官方标配'],stock:'有货',complete:true,qty:1,
  stable:true,shipping:'快递: 免运费',block:'￥899'}
const offer = (changes={},candidate=card) => evaluateOffer(candidate,{...detail,...changes},request)

test('model boundaries preserve suffixes, revisions and internal punctuation', () => {
  for (const label of ['Ｍ８ ＰＲＯ【标准】', '示例M8 pro 官方标配','(M8 Pro)']) assert.ok(matches(label,'M8 Pro'))
  for (const label of ['M8 Pro+','M8 Pro-B','M8 Pro Max','M8 Pro2','M8 Pro/WW','M8 Pro升级版','XM8 Pro']) {
    assert.ok(!matches(label,'M8 Pro'),label)
  }
  assert.equal(matches('M8 Pro','M8'),false)
  assert.equal(matches('Q27W5','Q27W5X'),false)
  assert.equal(matches('Q27W5X','Q27W5'),false)
  assert.equal(matches('AB-10','AB10'),false)
  assert.ok(matches('Q27W5X/4K专业设计','Q27W5X'))
  assert.equal(matches('Q27W5X/WW','Q27W5X'),false)
  assert.ok(choose([{label:'Q27W5X/4K专业设计', disabled:true}], 'Q27W5X').excluded)
})

test('misleading accessories, opened products and bundles stay out', () => {
  for (const label of ['【95成新】M8 Pro','二手','M8 Pro 样机','底座','M8 Pro+AB500支架套装','预售定金','仅售配件','翻新机']) {
    assert.ok(exclude(label),label)
  }
  assert.equal(exclude('全新官方标配 M8 Pro'),null)
})

test('only exact enabled single-unit choice, not arbitrary first result', () => {
  const alt = {label:'M8',picked:true}, one = {label:'M8 Pro'}, two = {label:'M8 Pro 套装'}
  assert.equal(choose([alt,two,one],request.model).option,one)
  assert.ok(choose([alt,{...one,disabled:true},two],request.model).excluded)
  assert.ok(choose([one,{label:'M8 Pro 黑色'}],request.model).review)
  assert.ok(choose([alt],request.model).review)
})

test('shortlist keeps different stores, one official comparator and canonical item links', () => {
  const c = (id,shop,price,title='示例 M8 Pro') => ({site:'jd',id:'1000000'+id,shop,price:'￥'+price,title})
  const rows = [c(1,'甲店',600), c(2,'甲店',620), c(3,'乙店',700), c(4,'丙官方旗舰店',800),
    c(5,'丁店',200,'M8 Pro 展示机'),c(6,'戊店',300,'示例 M8'),c(1,'甲店',650)]
  const list = shortlist(rows,request,['jd'])
  assert.equal(list.scanned,6)
  assert.equal(list.rejected,2)
  assert.deepEqual(list.items.map(i=>i.shop),['甲店','丙官方旗舰店'])
  assert.equal(itemURL('other','10000000'),null)
  assert.equal(itemURL('jd','10000000?from=x'),null)
  assert.equal(itemURL('taobao','10000000','10000000&redirect=https://test.invalid'),null)
  assert.equal(itemURL('tmall','10000000','10000001'),'https://detail.tmall.com/item.htm?id=10000000&skuId=10000001')
})

test('extract decimal amounts without merging unrelated numbers', () => {
  assert.equal(firstPrice('￥\n899\n.\n9\n10人付款'),89990)
  assert.equal(firstPrice('¥\n599\n6人付款'),59900)
  assert.equal(firstPrice('¥9.888'),null)
  assert.equal(firstPrice('¥1,000'),100000)
  assert.equal(money('2.345'),null)
  assert.equal(yuan(money('0.01') + money('0.29')),'0.30')
  assert.equal(yuan(-126),'-1.26')
})

test('conditional shipping or return insurance never imply free delivery', () => {
  for (const s of ['包邮','顺丰包邮','免运费','快递：免运费']) assert.equal(postage(s),0)
  for (const s of [undefined,'退货包运费','满100包邮','会员包邮','需选择地区','运费待定','运费10元起']) assert.equal(postage(s),null)
  assert.equal(postage('快递: 10.50元'),1050)
})

test('previously discounted prices never have a coupon subtracted twice', () => {
  const p = parsePrice('taobao','店铺优惠后\n￥\n849\n优惠前\n￥\n859\n已享受:\n券满199减10\n可再享:\n3期免息 每期￥283')
  assert.equal(p.kind,'conditional')
  assert.equal(p.price,84900)
  assert.equal(p.included,1000)
  assert.ok(p.conditions.length)
  assert.deepEqual(p.reductions,[])
  const already = parsePrice('tmall','活动价￥849\n已享受：\n立减100元\n可再享：\n会员省50元')
  assert.equal(already.kind,'page')
  assert.equal(already.price,84900)
})

test('JD subsidy stays conditional, rewards and future benefits are ignored', () => {
  const p = parsePrice('jd','¥809.1\n补贴领后价\n¥899\n补贴价\n累计评价 1万+\n已享受：\n政府补贴｜领后减￥89.9\n可再享：\n最高返99京豆','¥809.1')
  assert.equal(p.kind,'conditional')
  assert.deepEqual(p.conditions,['补贴资格'])
  assert.equal(p.included,8990)
  assert.equal(p.price,80910)
  assert.ok(parsePrice('jd','¥809.1\n补贴领后价\n¥899\n已享受：\n政府补贴｜领后减￥50','¥809.1').review)
  const ordinary = parsePrice('jd','¥849\n累计评价 100+\n可再享：\n最高返20京豆','￥849')
  assert.equal(ordinary.kind,'page')
})

test('only explicit applied discounts produce an estimate, never a confirmed page price', () => {
  const p = parsePrice('tmall','￥1000\n已享受:\n官方立减15%省150元\n限时立减20.20元\n领政府补贴省82.98\n新增商品价格解释功能\n可再享:\n3期免息')
  assert.deepEqual(p.reductions,[15000,2020,8298])
  assert.equal(p.price,74682)
  assert.equal(p.kind,'estimate')
  assert.ok(p.conditions.includes('补贴资格'))
  for (const block of ['￥1000\n已享受:\n85折','￥1000\n已享受:\n满两件减100','￥1000\n已享受:\n立减1300元']) {
    assert.ok(parsePrice('tmall',block).review)
  }
})

test('range, deposit, missing, stale or conflicting prices are held for review', () => {
  for (const block of ['','尚未开售','￥100起','￥100元起','￥100-￥200','每期¥100','¥9.99/月','￥0','￥100 ¥125','预估￥100','定金￥100']) {
    assert.ok(parsePrice('taobao',block).review,block)
  }
  assert.ok(parsePrice('jd','￥899','￥799').review)
})

test('listing price never enters the total and the gap uses the verified item plus postage', () => {
  const result = offer({block:'¥849',shipping:'快递: 10.50元'})
  assert.equal(result.kind,'page')
  assert.equal(result.listing,'599.00')
  assert.equal(result.total,'859.50')
  assert.equal(result.belowReference,'39.50')
  assert.equal(result.listingDiffers,true)
  assert.ok(result.url.endsWith('&skuId=30000001'))
})

test('wrong variant, no SKU, unstable price, ambiguous quantity or fees cannot rank', () => {
  for (const fields of [{selected:['M8']},{sku:null},{stable:false},{qty:2},{complete:false},
    {shipping:''},{stock:'未知'},{extra:true},{title:'别家 M8 Pro'},{site:'tmall'},{id:'80000002'}]) {
    const r = offer(fields)
    assert.equal(r.kind,'review',JSON.stringify(fields))
    assert.equal(r.total,undefined)
  }
  for (const fields of [{stock:'无货'},{disabled:true},{selected:['M8 Pro 支架套装']},{title:'示例 M8 Pro 展示机'}]) {
    assert.equal(offer(fields).kind,'excluded')
  }
})

test('generic JD selection needs a SKU-specific title, matching traits and no competing model', () => {
  const candidate = {site:'jd',id:'10000002'}
  const page = {...candidate,sku:candidate.id,shop:'示例店',title:'示例 27英寸4K 144Hz HDR400 Q27W5X',
    selected:['27英寸4K 144Hz HDR400'],stock:'可购买',complete:true,qty:1,stable:true,shipping:'包邮',block:'¥888',main:'¥888'}
  const assess = fields => evaluateOffer(candidate,{...page,...fields},{brand:'示例',model:'Q27W5X'})
  assert.equal(assess({}).kind,'page')
  assert.equal(assess({title:'示例 Q27W5 27英寸4K 144Hz HDR400 Q27W5X'}).kind,'review')
  assert.equal(assess({selected:['27英寸']}).kind,'review')
  assert.equal(assess({selected:['27英寸4K 144Hz HDR400 Q27W5']}).kind,'review')
})

test('report separates gated and estimated totals, deduplicates and counts distinct sellers', () => {
  const add = (n,block,shop='甲店') => {
    const id='1000000'+n
    return {candidate:{...card,id},page:{...detail,id,block,shop}}
  }
  const rows = [add(1,'￥899'),add(1,'￥899'),add(2,'¥849','乙店'),add(3,'券后价 ¥799'),
    add(4,'¥899\n已享受:\n立减151元'),add(5,'￥858','乙店'),add(6,'¥769'),add(6,'¥758')]
  const out = report(request,rows,[])
  assert.deepEqual(out.page.map(o=>o.total),['849.00','858.00','899.00'])
  assert.equal(out.conditional[0].total,'799.00')
  assert.equal(out.estimate[0].total,'748.00')
  assert.equal(out.review.length,1)
  assert.equal(out.distinctShops,2)
})

test('require an explicit matching capacity and colour on the selected option', () => {
  const options = [{label:'M8 Pro 128GB'},{label:'M8 Pro 256GB'}]
  const specs = ['256GB','蓝色']
  assert.equal(choose(options,request.model,specs).option,options[1])
  assert.ok(choose([options[0],{...options[1],disabled:true}],request.model,specs).excluded)
  const assess = selected => evaluateOffer(card,{...detail,selected},{...request,specs})
  assert.equal(assess(['M8 Pro 256GB','蓝色']).kind,'page')
  assert.equal(assess(['M8 Pro 128GB','蓝色']).kind,'review')
  assert.equal(assess(['M8 Pro 256GB','红色']).kind,'review')
})

test('unresolved subsidy and listing discrepancies cannot create an ordinary discounted offer',()=>{
  const r = offer({promo:'补贴',block:'￥899'})
  assert.equal(r.promotionUnverified,true)
  assert.equal(r.total,'899.00')
  assert.equal(offer({promo:'补贴',block:'￥599'}).kind,'review')
  const excluded = offer({unavailable:'M8 Pro',selected:['M8'],excluded:'目标规格不可选或无货'})
  assert.equal(excluded.stock,'目标规格不可选')
  assert.equal(excluded.kind,'excluded')
})

test('freight, reference and discounts remain distinct when no baseline is supplied',()=>{
  const r = evaluateOffer(card,{...detail,block:'￥899\n已享受:\n立减50元',shipping:'快递: 10元'}, {model:'M8 Pro'})
  assert.equal(r.kind,'estimate')
  assert.equal(r.total,'859.00')
  assert.equal(r.belowReference,undefined)
})

test('two model codes on the same selector are unresolved even if the last one matches',()=>{
  assert.ok(choose([{label:'Q27W5 / Q27W5X'}],'Q27W5X').review)
  assert.equal(offer({selected:['M8 / M8 Pro']}).kind,'review')
})

test('a third observation cannot silently erase a conflicting quote',()=>{
  const obs = block => ({candidate:card,page:{...detail,block}})
  const r=report(request,[obs('￥700'),obs('￥895'),obs('￥700')],[])
  assert.equal(r.page.length,0)
  assert.equal(r.review.length,1)
})

test('grouped amounts keep the selected price and never substitute the crossed-out one',()=>{
  assert.equal(firstPrice('￥1，299\n.\n5'),129950)
  assert.equal(firstPrice('¥1,234,567.89'),123456789)
  const p = parsePrice('jd','券后价 ¥1,299.00 优惠前 ¥1,599','¥1299')
  assert.equal(p.kind,'conditional')
  assert.equal(p.price,129900)
  assert.equal(p.reference,159900)
  for (const token of ['1,29','1,,299','1,2999','1.555','1,299.009','10,000,000','1, 299','1.299,00']) {
    const block = '券后价 ¥' + token + ' 优惠前 ¥1599'
    assert.ok(parsePrice('tmall',block).review,block)
    assert.equal(firstPrice(block),null,block)
  }
})

test('a multi-buy unit price must not win a one-piece comparison',()=>{
  const observation = (id,shop,block,shipping) => ({
    candidate:{...card,id}, page:{...detail,id,shop,block,shipping}
  })
  const r=report({brand:'示例',model:'M8 Pro'},[
    observation('80000001','甲店','¥1,299','包邮'),
    observation('80000002','乙店','¥1,269','快递: 20元'),
    observation('80000003','丙店','2 件起购 每件 ¥1,199','包邮')
  ],[])
  assert.deepEqual(r.page.map(o=>[o.shop,o.total]),[['乙店','1289.00'],['甲店','1299.00']])
  assert.equal(r.review[0].shop,'丙店')
  assert.equal(r.review[0].total,undefined)
  assert.equal(r.distinctShops,2)
})

test('quantity requirements apply to the active offer, not a limit or an optional promotion',()=>{
  for(const block of ['2件起购 ¥759','买两件每件¥759','满 2 件到手价 ¥759','第2件半价 ¥759',
    '¥759 最少购买2件','¥759 2台起批','¥759 10件装','折合单价¥759/件','¥759 两件起','¥759 两件9折',
    '2件减50 ¥759','两件可享 ¥759','3件组合价 ¥759','购买数量≥2件 ¥759','限购3件 2件起送 ¥759','¥759\n已享受:\n买三件每件减20元']) {
    const r=offer({block})
    assert.equal(r.kind,'review',block)
    assert.equal(r.total,undefined,block)
  }
  assert.equal(offer({title:'示例 M8 Pro 2台起购'}).kind,'review')
  assert.equal(offer({selected:['M8 Pro','至少 2 件']}).kind,'review')
  for (const block of ['¥759 限购2件','¥759 每人最多买2件','¥759 1件起购','单买价¥759\n可再享:\n满2件立减30元','¥759 近30天已售2件']) {
    assert.equal(offer({block}).kind,'page',block)
  }
})
