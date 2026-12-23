// Run with Node 18+. No third-party modules, saved sessions, or paid API requests.
import { pageDriver, targetURL } from './page.mjs'
import { egoRound } from './ego.mjs'
import { browserNames, discover, runLocal } from './local.mjs'
// Compatibility for integrations that explicitly used the old Ego adapter.
export { egoRound as browserRound }
import { existsSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { money, norm, itemURL, platforms, inspectOffer, report } from './offers.mjs'
import { SPACE } from './browser.mjs'

const usage = [
  '省钱skill · 比较单件商品报价（人民币），闲鱼挂牌与全新店铺分列。',
  'node scripts/compare.mjs --model "X27A5" --brand "示例" [--baseline 1800] [--limit 4]',
  '优先使用 AI 已获授权的浏览器。--browser host 离线生成入口清单，交给客户端逐页核对。',
  '--browsers               列出可用本机浏览器，不启动、不联网。',
  '--browser auto|chrome|edge|chromium|brave   在已安装的浏览器中打开临时窗口，默认 auto。',
  '--browser ego            仅明确选择时使用已配置的 Ego Lite。',
  '--inspect tmall:80000001:30000001  只读一条商品页的当前规格，未知型号时单独用。亦可用 jd:10000001 或 goofish:90000001。',
  '闲鱼也可传不带跟踪参数的公开链接 https://www.goofish.com/item?id=90000001。',
  '--sites jd,taobao,tmall,goofish  同款找低价时加查闲鱼。只查闲鱼用 --sites goofish。',
  '不指定站点默认只查京东、淘宝和天猫。淘宝与天猫共用一次搜索。',
  '--limit 1..5            每个搜索入口最多核实几条，默认 4。',
  '--spec "256GB"          需要在已选规格中核实的属性，可重复，最多 3 项。',
  '--item jd:123456789     只查指定公开商品编号，可重复，最多 5 条。',
  '--resume                只在确认后恢复原客户端或 Ego 任务，可用 --pending 限定剩余项。',
  '本机临时窗口登录后，在原进程输入 continue 继续，输入 stop 或关闭窗口停止。',
  '只传公开型号、品牌、平台和商品编号。参考价留在本地，不要传密钥或私人链接。'
].join('\n')

// Accept a clean public Goofish URL as a convenience. Never forward the original string.
const publicRef = token => token.replace(/^https:\/\/(?:www\.)?goofish\.com\/item\?id=(\d{6,18})$/, 'goofish:$1')

export function parseArgs(args) {
  const values = {}, items = [], specs = []
  const options = ['brand','model','limit','baseline','sites','item','spec','resume','pending','inspect','browser']
  const invalid = () => { throw new Error('usage') }
  for (let i = 0; i < args.length; i++) {
    const name = args[i].slice(2)
    if (!args[i].startsWith('--') || !options.includes(name) || Object.hasOwn(values,name)) invalid()
    if (name === 'resume') { values.resume = true; continue }
    const value = args[++i]
    if (!value || value.startsWith('--')) invalid()
    if (name === 'spec') {
      if (specs.length >= 3) invalid()
      specs.push(norm(value))
    } else if (name === 'item') {
      const m = /^(jd|taobao|tmall|goofish):(\d{6,18})$/.exec(publicRef(value))
      if (!m || !itemURL(m[1],m[2]) || items.length >= 5) invalid()
      if (!items.some(i=>i.site===m[1] && i.id===m[2])) items.push({site:m[1],id:m[2]})
    } else values[name] = value
  }
  const browser=values.browser || 'auto'
  if (!['auto','host','ego',...browserNames].includes(browser)) invalid()
  delete values.browser
  if (values.inspect) {
    if (items.length || specs.length || Object.keys(values).some(k=>!['inspect','resume'].includes(k))) invalid()
    const m = /^(jd|taobao|tmall|goofish):(\d{6,18})(?::(\d{6,18}))?$/.exec(publicRef(values.inspect))
    if (!m || (['jd','goofish'].includes(m[1]) && m[3]) || !itemURL(m[1],m[2],m[3])) invalid()
    const inspect = {site:m[1], id:m[2]}
    if (m[3]) inspect.sku = m[3]
    return { browser, inspect, resume:!!values.resume }
  }
  const model = norm(values.model), brand = norm(values.brand)
  const valid = s => /^[\p{Script=Han}A-Za-z0-9][\p{Script=Han}A-Za-z0-9 +./&-]{0,39}$/u.test(s) &&
    !/https?|www\.|\d{7}|订单|地址|路\d|街道|电话|手机号|密钥|sk-|token|[a-z0-9]\.(com|cn|net|org)\b/i.test(s)
  if (!valid(model) || !/\d/.test(model) || !/[a-z\p{Script=Han}]/iu.test(model) || (brand && !valid(brand)) || specs.some(s=>!valid(s))) invalid()
  const sites = [...new Set(values.sites ? values.sites.split(',') :
    items.length ? items.map(c=>c.site) : ['jd','taobao','tmall'])]
  if (sites.some(s => !Object.hasOwn(platforms,s)) || items.some(c => !sites.includes(c.site))) invalid()
  if (values.limit && !/^[1-5]$/.test(values.limit)) invalid()
  const baseline = values.baseline ? money(values.baseline) : null
  if (values.baseline && !baseline) invalid()
  let pending
  if (values.pending) {
    if (!values.resume) invalid()
    const parts = [...new Set(values.pending.split(','))]
    const remaining = [], search = []
    for (const part of parts) {
      if (sites.includes(part) && !items.length) { search.push(part); continue }
      const match = /^(jd|taobao|tmall|goofish):(\d{6,18})$/.exec(part)
      if (!match || !sites.includes(match[1]) || remaining.length >= 5) invalid()
      const [,site,id] = match
      if (items.length && !items.some(c=>c.site===site && c.id===id)) invalid()
      remaining.push({site,id})
    }
    if (remaining.some(c=>search.includes(c.site))) invalid()
    pending = {items:remaining, sites:search}
  }
  return { browser, model, brand, specs, limit: Number(values.limit || 4), sites, baseline, items, resume: !!values.resume, pending }
}

function batches(request) {
  const queue = []
  const remaining = request.pending?.items ?? request.items
  const sites = request.pending?.sites ?? (request.items.length ? [] : request.sites)
  if (remaining.length) queue.push({items:remaining, sites:[...new Set(remaining.map(c=>c.site))]})
  if (sites.includes('jd')) queue.push({site:'jd',sites:['jd']})
  const ali = sites.filter(site=>site==='taobao' || site==='tmall')
  if (ali.length) queue.push({site:'taobao',sites:ali})
  if (sites.includes('goofish')) queue.push({site:'goofish',sites:['goofish']})
  return queue
}

// No credentials, baseline or untrusted URLs in instructions sent to a host browser.
export function hostPlan(request) {
  const steps=request.inspect ? [{type:'inspect',candidate:request.inspect}] :
    batches(request).flatMap(batch=>batch.items
      ? batch.items.map(candidate=>({type:'detail',candidate}))
      : [{type:'search',site:batch.site,sites:batch.sites,request}])
  const entries=steps.map(s=>({type:s.type,sites:s.sites || [s.candidate.site],url:targetURL(s),
    ...(s.type==='search' ? {limit:request.limit} : {})}))
  return {status:'host_required',browser:'host',entries}
}

// One workflow for synchronous compatibility calls and asynchronous browser pages.
function* workflow(request) {
  if (request.inspect) {
    const candidate = request.inspect
    const result = yield {type:'inspect', site:candidate.site, candidate, first:true, resume:request.resume}
    if (result.status === 'manual') {
      return { status:'manual', pause:{space:SPACE, site:platforms[candidate.site], reason:result.reason} }
    }
    if (result.status !== 'ok') return {status:result.status}
    const inspection = inspectOffer(candidate,result.page)
    const done = yield {finish:true}
    return { status:done.status === 'finished' ? 'complete' : done.status, inspection }
  }
  const coverage = [], observations = []
  const {brand,model,limit,specs} = request
  const queue = batches(request)
  let first = true
  const nextStep = step => {
    const result = {...step,request:{brand,model,limit,specs},first,resume:first && request.resume}
    first = false
    return result
  }
  function output(result, site, left = []) {
    const data = report(request,observations,coverage)
    return { status:result.status, ...(result.status === 'manual' ?
      {pause:{space:SPACE,site:platforms[site],reason:result.reason,pending:left.join(',')}} : {}), ...data }
  }
  for (const [index,batch] of queue.entries()) {
    const following = queue.slice(index+1).flatMap(q=>q.sites)
    const stats = { scope:batch.sites.map(s=>platforms[s]), checked:0 }
    coverage.push(stats)
    let items = batch.items
    if (!items) {
      const search = yield nextStep({type:'search',site:batch.site,sites:batch.sites})
      if (search.status !== 'ok') return output(search,batch.site,[...batch.sites,...following])
      items = search.items
      Object.assign(stats,{scanned:search.scanned,rejected:search.rejected,issue:search.issue})
    }
    stats.planned = items.length
    for (const c of items) {
      const result = yield nextStep({type:'detail',site:c.site,candidate:{site:c.site,id:c.id}})
      if (result.status !== 'ok') {
        const left = items.slice(stats.checked).map(item=>item.site+':'+item.id)
        return output(result,c.site,[...left,...following])
      }
      stats.checked++
      const page = result.page
      const candidate = c.site === 'jd' && page.site === 'jd' && page.id && c.id === page.switchedFrom
        ? { ...c,id:page.id,fromID:c.id } : c
      observations.push({candidate,page})
    }
  }
  const finished = yield {finish:true}
  return output(finished.status === 'finished' ? {status:'complete'} : finished)
}

// A caller may supply a synchronous round (legacy) or an asynchronous adapter.
export function compare(request,round) {
  if (!round) return runComparison(request)
  const task=workflow(request)
  function advance(answer) {
    let step=task.next(answer)
    while (!step.done) {
      const result=round(step.value)
      if (result?.then) return result.then(advance)
      step=task.next(result)
    }
    return step.value
  }
  return advance()
}

// Use one authorized tab from an existing browser. Never close the caller's browser.
export async function compareOnPage(page,args,{onPause}={}) {
  const request=parseArgs(args)
  if (!['host','auto'].includes(request.browser)) throw new Error('usage')
  if (!page) throw new Error('usage')
  return runComparison(request,{page,onPause})
}

async function withTab(page,request,options) {
  const {round,dispose}=pageDriver(page,options)
  try { return {...await compare(request,round),browser:options.browser} }
  finally { dispose() }
}

export async function runComparison(request,{page,onPause,find=discover,local=runLocal,ego=egoRound}={}) {
  const choice=request.browser || 'auto'
  if (page && (choice==='auto' || choice==='host')) return withTab(page,request,{browser:'host',onPause})
  if (choice==='host') return hostPlan(request)
  if (choice==='ego') return {...await compare(request,ego),browser:'ego'}
  // A new process cannot own a paused temporary window. Do not restart or switch.
  if (request.resume) return {status:'stopped',reason:'original_process_required'}
  const selected=find(choice==='auto' ? {} : {preference:'',only:choice}).find(b=>choice==='auto' || b.name===choice)
  if (!selected) return {status:'unavailable',browser:choice,entries:hostPlan(request).entries}
  return local(selected,(tab,confirm)=>withTab(tab,request,{onPause:confirm,browser:selected.name}))
}

if (process.argv[1] && existsSync(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--help') console.log(usage)
  else if (args.length===1 && args[0]==='--browsers') {
    const installed=discover().map(b=>b.name)
    console.log(JSON.stringify({installed,automatic:installed[0]||null}))
  } else {
    try {
      const result = await runComparison(parseArgs(args))
      console.log(JSON.stringify(result,null,2))
      if (!['complete','host_required'].includes(result.status)) process.exitCode = result.status === 'manual' ? 3 : 1
    } catch (e) {
      console.log(JSON.stringify({status:e.message === 'usage' ? 'invalid_input' : 'error'}))
      process.exitCode = 2
    }
  }
}
