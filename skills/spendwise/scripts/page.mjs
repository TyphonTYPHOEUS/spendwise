// Adapter for an authorized, dedicated page (e.g. a Playwright Page). No browser discovery,
// session import, permission changes or tab closing here. The caller owns the page.
import { setTimeout as delay } from 'node:timers/promises'
import { readStep, searchURL, SPACE } from './browser.mjs'
import { itemURL, platforms } from './offers.mjs'
import * as dom from './dom.mjs'

export function targetURL(step) {
  const c=step.candidate
  return step.type==='search' ? searchURL(step.site,step.request) : itemURL(c.site,c.id,c.sku)
}

function samePage(href, expected, allowJDChange) {
  let here
  try { here=new URL(href) } catch { return false }
  const target=new URL(expected)
  if (here.origin!==target.origin || here.username || here.password) return false
  if (allowJDChange && here.hostname==='item.jd.com') return /^\/\d{6,18}\.html$/.test(here.pathname)
  if (here.pathname!==target.pathname) return false
  for (const key of ['id','skuId','keyword','q']) {
    if (target.searchParams.has(key) && (here.searchParams.getAll(key).length!==1 ||
        here.searchParams.get(key)!==target.searchParams.get(key))) return false
  }
  return here.searchParams.getAll('skuId').length<=1
}

// A legitimate interstitial can move the tab off the product URL. Only check gates
// on first-party domains. Never navigate an unrelated tab, even after a resume.
function platformPage(href) {
  try {
    const u=new URL(href)
    return u.protocol==='https:' && !u.username && !u.password && !u.port &&
      /(^|\.)(jd|taobao|tmall|goofish)\.com$/.test(u.hostname)
  } catch { return false }
}

class Interrupted extends Error {}
class Mismatch extends Error {}

// Process one task on a caller-owned tab. A gate always stops reads until a human confirms.
// If no callback is supplied, return control and the public pending list to the host.
export function pageDriver(tab,{browser='host',onPause}={}) {
  let interrupted=false,previousURL,interrupt
  const dialog=()=>{interrupted=true; interrupt?.(new Interrupted('dialog'))}
  const events=['dialog','popup','filechooser']
  if (tab.on && tab.off) for (const name of events) tab.on(name,dialog)
  const dispose=()=>{if (tab.on && tab.off) for (const name of events) tab.off(name,dialog)}
  const check=()=>{
    if (tab.isClosed?.()) throw new Interrupted('stopped')
    if (interrupted || tab.interrupted?.()) throw new Interrupted('dialog')
  }

  async function stepOnce(step) {
    const target=targetURL(step)
    let allowJDChange=false
    async function guarded(action) {
      check()
      // A JS dialog can leave a navigation or page evaluation pending indefinitely.
      try {
        return await Promise.race([new Promise((_,reject)=>{interrupt=reject}),action()])
      } finally { interrupt=undefined }
    }
    async function evaluate(fn,arg) {
      check()
      const here=await tab.url()
      if (!platformPage(here)) throw new Mismatch()
      if (fn!==dom.gate && !samePage(here,target,allowJDChange)) throw new Mismatch()
      const value=await guarded(()=>tab.evaluate(fn,arg))
      check()
      return value
    }
    const page={
      evaluate,
      url:()=>tab.url(),
      goto:async url=>{
        if (url!==target) throw new Mismatch()
        check()
        await guarded(()=>tab.goto(url,{waitUntil:'domcontentloaded',timeout:15000}))
        check()
      },
      selectControl:async args=>{
        const clicked=await evaluate(dom.selectControl,args)
        if (clicked && step.site==='jd' && !args.toggle) allowJDChange=true
        return clicked
      },
      waitForFunction:async (fn,args,{timeout})=>{
        const deadline=Date.now()+timeout
        do {
          if (await evaluate(dom.gate) || await evaluate(fn,args)) return
          await delay(200)
        } while (Date.now()<deadline)
        throw new Error('timeout')
      }
    }
    try {
      check()
      const current=await tab.url()
      if (step.resume && !samePage(current,target,false)) {
        if (platformPage(current) && /^(?:passport|login|auth|verify|captcha|sec|safe)\./.test(new URL(current).hostname)) {
          const reason=await evaluate(dom.gate)
          if (reason) return {status:'manual',reason}
        }
        return {status:'stopped'}
      }
      if (!step.first && !step.resume && current!==previousURL) return {status:'stopped'}
      if (step.first && !step.resume && current!=='about:blank') {
        // Do not hijack a task the user has open. Reuse an exact matching landing page.
        if (!samePage(current,target,false)) return {status:'stopped'}
        step={...step,resume:true}
      }
      const result=await readStep(page,step)
      check()
      if (result.status==='ok') {
        previousURL=await tab.url()
        if (!samePage(previousURL,target,allowJDChange)) throw new Mismatch()
      }
      return result
    } catch (error) {
      if (tab.isClosed?.() || (error instanceof Interrupted && error.message==='stopped')) return {status:'stopped'}
      if (error instanceof Interrupted || interrupted || tab.interrupted?.()) return {status:'manual',reason:'dialog'}
      if (error instanceof Mismatch) {
        previousURL=undefined
        const issue='页面跳转或与目标不符'
        return step.type==='search' ? {status:'ok',items:[],issue} : {status:'ok',page:{issue}}
      }
      return {status:'browser_error'}
    }
  }

  const round=async step=>{
    if (step.finish) return {status:tab.isClosed?.() ? 'stopped' : 'finished'}
    for (;;) {
      const result=await stepOnce(step)
      if (result.status!=='manual') return result
      const pause={space:SPACE,site:platforms[step.site],reason:result.reason,browser}
      if (!onPause) return {...result,browser}
      if (await onPause(pause)!==true || tab.isClosed?.()) return {status:'stopped'}
      interrupted=false
      tab.acknowledge?.()
      step={...step,resume:true}
    }
  }
  return {round,dispose}
}
