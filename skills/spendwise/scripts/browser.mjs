import * as dom from './dom.mjs'
import { listingFacts } from './goofish.mjs'
import { choose, exclude, itemURL, jdSingleSKU, shortlist } from './offers.mjs'

export const SPACE = '省钱skill 同款价格核对'
const timeout = e => /timed out|timeout/i.test(String(e?.message))
class Manual extends Error {}

async function check(page) {
  const reason = await page.evaluate(dom.gate)
  if (reason) throw new Manual(reason)
}

async function wait(page, predicate, args) {
  try {
    await page.waitForFunction(predicate, args, {timeout: 8000})
    return true
  } catch (e) {
    if (!timeout(e)) throw e
    await check(page)
    return false
  }
}

export function searchURL(site, request) {
  const words = site === 'jd' && /^[A-Za-z0-9-]{6,}$/.test(request.model) ? request.model
    : [request.brand, request.model].filter(Boolean).join(' ')
  if (site === 'goofish') return 'https://www.goofish.com/search?q=' + encodeURIComponent(words)
  return site === 'jd' ? 'https://search.jd.com/Search?keyword=' + encodeURIComponent(words) + '&enc=utf-8'
    : 'https://s.taobao.com/search?q=' + encodeURIComponent(words)
}

async function denyLocalNetwork(page,url) {
  // Deny irrelevant local-network access for this round only. Never grant permissions.
  const { targetInfo } = await page.cdp('Target.getTargetInfo')
  for (const name of ['local-network-access','local-network','loopback-network']) {
    try {
      await page.cdp('Browser.setPermission', {permission: {name}, setting: 'denied',
        origin: new URL(url).origin, browserContextId: targetInfo.browserContextId})
    } catch (e) {
      if (!/unknown permission|invalid permission|not supported/i.test(String(e?.message))) throw e
    }
  }
}

async function navigate(page, url, args) {
  if (page.cdp) await denyLocalNetwork(page,url)
  try { await page.goto(url, {timeout: 15000}) }
  catch (e) {
    if (!timeout(e)) throw e
    // A load event can time out after navigation committed. Never reuse the old page.
    const here = new URL(await page.url())
    await check(page)
    const target = new URL(url)
    const param = args.search ? (args.jd ? 'keyword' : 'q') : 'id'
    if (here.origin !== target.origin || here.pathname !== target.pathname ||
        here.searchParams.get(param) !== target.searchParams.get(param)) return false
  }
  await check(page)
  const loaded = await wait(page, args.goofish ? dom.goofishReady : dom.loaded, args)
  await check(page)
  return loaded
}

export async function detail(page, candidate, model, specs = []) {
  const jd = candidate.site === 'jd'
  let view = await page.evaluate(dom.detailView)
  if (view.id !== candidate.id || view.site !== candidate.site) return {issue:'未能确认目标商品页'}
  const problem = exclude(view.title)
  if (problem) return { ...view, excluded: problem }
  let choice = choose(view.options,model,specs)
  if (jd && view.folded && !choice.option && !jdSingleSKU(view,model)) {
    await page.snapshot?.({scope:'full_page'})
    await check(page)
    const toggle = '.specification-item-nostock--toggle'
    if (await page.evaluate(s => document.querySelector(s)?.innerText.trim() === '查看无货商品',toggle)) {
      if (page.selectControl) {
        if (!await page.selectControl({ ...candidate, toggle:true })) return {issue:'展开控件发生变化'}
      } else await page.click('loc=css:' + toggle)
      await wait(page, s => document.querySelector(s)?.innerText.trim() !== '查看无货商品',toggle)
      await check(page)
      view = await page.evaluate(dom.detailView)
      if (view.id !== candidate.id || view.site !== candidate.site) return {issue:'展开后商品状态改变'}
      choice = choose(view.options,model,specs)
    }
  }
  const selected = choice.option
  if (choice.excluded) return { ...view, excluded:choice.excluded, unavailable:choice.unavailable }
  if (!selected && !(jd && jdSingleSKU(view,model) && choice.missing)) {
    return { ...view, review: choice.review }
  }
  const changed = selected && !selected.picked
  if (changed) {
    if (!selected.safe) return { ...view, review:'规格控件包含其他操作，未自动点击' }
    // Only click the known native variant container, never seller text or arbitrary links.
    await page.snapshot?.({scope:'full_page'})
    await check(page)
    const current = await page.evaluate(dom.detailView)
    const next = choose(current.options || [],model,specs).option
    if (current.id !== view.id || current.site !== view.site || !next?.safe || next.picked ||
        next.index !== selected.index || next.label !== selected.label) return {issue:'规格列表发生变化'}
    const selector = jd ? '.specification-item-sku' : '[class*="valueItem--"]'
    if (page.selectControl) {
      if (!await page.selectControl({ ...candidate, index:selected.index, label:selected.label, sku:current.sku }))
        return {issue:'未确认目标规格控件'}
    } else {
      const receipt = await page.click('loc=css:' + selector + ' >> nth=' + selected.index)
      if (receipt?.dialog || receipt?.popups?.length) throw new Manual('dialog')
    }
    const changedSKU = await wait(page,dom.selectionChanged,{ jd, label:selected.label, oldSKU:view.sku })
    await check(page)
    if (!changedSKU) return {issue:'点击后未确认已选规格及新编号'}
  }
  const state = await page.evaluate(dom.detailView)
  const quiet = await page.evaluate(dom.priceSettled)
  await check(page)
  const final = await page.evaluate(dom.detailView)
  if (final.site !== view.site || !final.id || final.id !== state.id ||
      (final.id !== view.id && !(jd && changed && final.shop && final.shop === view.shop))) return {issue:'切换后店铺或商品不符'}
  if (selected && !final.selected.includes(selected.label)) return {issue:'所选规格发生变化'}
  if (changed && view.block === final.block) return { ...final, review:'选项已切换，价格未见更新' }
  const stable = quiet && state.sku === final.sku && !!final.block &&
    JSON.stringify(state.selected) === JSON.stringify(final.selected)
  return { ...final, stable, switchedFrom: final.id !== candidate.id ? candidate.id : undefined }
}

// Goofish listings have no shop SKU to switch. Never click purchase, chat or seller controls.
async function readResale(page, candidate, ready, request) {
  const first = await page.evaluate(dom.goofishView)
  if (first.id!==candidate.id || first.site!=='goofish') return {issue:'未能确认闲鱼商品页'}
  const quiet = ready && await page.evaluate(dom.priceSettled)
  await check(page)
  const last = await page.evaluate(dom.goofishView)
  await check(page)
  if (last.id!==candidate.id || last.site!=='goofish') return {issue:'读取时闲鱼商品发生变化'}
  const stable = quiet && JSON.stringify(first)===JSON.stringify(last)
  return {site:'goofish', id:first.id, resale:listingFacts({...last,stable},request), checkedAt:new Date().toISOString()}
}

// Read the buyer's exact landing page. No selection changes, even on a multi-model page.
async function inspect(page, candidate, ready) {
  const initial = await page.evaluate(dom.detailView)
  if (initial.id !== candidate.id || initial.site !== candidate.site) return {issue:'未能确认目标商品页'}
  const quiet = ready && await page.evaluate(dom.priceSettled)
  await check(page)
  const final = await page.evaluate(dom.detailView)
  await check(page)
  const unchanged = k => JSON.stringify(initial[k]) === JSON.stringify(final[k])
  if (!['site','id','sku','shop','title','selected'].every(unchanged)) return {issue:'读取时商品或已选规格发生变化'}
  const stable = quiet && ['qty','stock','disabled','complete','block','main','shipping','promo','extra'].every(unchanged)
  if (!stable) {
    // A settled identity can guide a model search even when the price panel is unavailable.
    const {site,id,sku,title,selected} = final
    return {site,id,sku,title,selected,stable:false}
  }
  return { ...final, stable:true }
}

function publicFields(view) {
  const { site, id, sku, shop, promo, title, selected, complete, qty, stock, disabled, extra,
    shipping, main, block, stable, switchedFrom, unavailable, excluded, review, issue } = view
  return { site, id, sku, shop, promo, title, selected, complete, qty, stock, disabled, extra,
    shipping, main, block, stable, switchedFrom, unavailable, excluded, review, issue, checkedAt:new Date().toISOString() }
}

// A browser round reads a single search or product. The parent keeps progress in memory.
export async function runRound(api, step) {
  const entry = (await api.listTaskSpaces()).find(s => s.name === SPACE)
  if (entry?.ownership === 'agentDelegatedToUser' && !step.resume) return { status:'manual', reason:'control' }
  if ((entry && !['agent','agentDelegatedToUser'].includes(entry.ownership)) ||
      (!entry && (!step.first || step.resume))) return {status:'stopped'}
  const task = !entry ? await api.createTaskSpace(SPACE) : entry.ownership === 'agentDelegatedToUser' ?
    await api.takeOverTaskSpace(SPACE) : await api.useTaskSpace(SPACE)
  if (step.finish) {
    await task.finish({keep:[]})
    return {status:'finished'}
  }
  const ours = (await task.tabs()).find(t => t.openedBy === 'agent' && t.label)
  if (!ours) return {status:'stopped'}
  const result = await readStep(task.page(ours.label),step)
  if (result.status==='manual') await task.handOff()
  return result
}

// Only the adapter owns the tab. All browsers use identical evidence and ranking rules.
export async function readStep(page, step) {
  try {
    const search = step.type === 'search', { candidate, request } = step
    const jd = step.site === 'jd', goofish = step.site === 'goofish'
    const url = search ? searchURL(step.site,request) : itemURL(candidate.site,candidate.id,candidate.sku)
    if (!url) return {status:'stopped'}
    // After explicit confirmation, preserve any selection the buyer just completed.
    let onTarget = false
    if (step.resume) {
      await check(page)
      onTarget = await page.evaluate(expected => {
        const u = new URL(expected)
        const param = u.searchParams.has('q') ? 'q' : u.searchParams.has('keyword') ? 'keyword' : 'id'
        return location.origin === u.origin && location.pathname === u.pathname &&
          new URL(location.href).searchParams.get(param) === u.searchParams.get(param)
      },url)
    }
    const ready = onTarget ? await wait(page,goofish ? dom.goofishReady : dom.loaded,{jd,search}) :
      await navigate(page,url,{jd,search,goofish})
    if (onTarget) await check(page)
    if (search) {
      const cards = ready && (goofish ? await page.evaluate(dom.goofishCards,new URL(url).searchParams.get('q')) :
        await page.evaluate(dom.searchCards,{jd,model:request.model}))
      await check(page)
      if (!cards) return {status:'ok',issue:'无法读取搜索页',items:[]}
      return {status:'ok', ...shortlist(cards,request,step.sites)}
    }
    if (goofish) return {status:'ok',page:await readResale(page,candidate,ready,request)}
    let view
    if (step.type === 'inspect') view = await inspect(page,candidate,ready)
    else if (!ready) view = {issue:'商品页未提供可读的规格和价格'}
    else view = await detail(page,candidate,request.model,request.specs)
    return { status:'ok', page: publicFields(view) }
  } catch (e) {
    if (e instanceof Manual) return { status:'manual', reason:e.message }
    throw e
  }
}
