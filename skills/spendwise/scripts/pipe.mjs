// A private DevTools pipe to the newly launched process. No remote endpoints, cookies,
// stored profiles, page dumps, console output, credential APIs or user-supplied script.
import { setTimeout as delay } from 'node:timers/promises'

export function connect(child) {
  const input=child.stdio[3], output=child.stdio[4], pending=new Map()
  let next=0,closed=false,interrupted=false,buffer='',sessionId,frameId
  let done
  const disconnected=new Promise(resolve=>{done=resolve})
  function rejectPending(message) {
    for (const {reject} of pending.values()) reject(new Error(message))
    pending.clear()
  }
  function end() {
    if (closed) return
    closed=true
    done()
    rejectPending('closed')
  }
  child.once('error',end)
  child.once('exit',end)
  input.on('error',end)
  output.on('error',end).on('end',end)
  output.setEncoding('utf8')
  output.on('data',chunk=>{
    if (closed) return
    buffer+=chunk
    if (buffer.length>4*1024*1024) return end()
    let pos
    while ((pos=buffer.indexOf('\0'))!==-1) {
      const packet=buffer.slice(0,pos)
      buffer=buffer.slice(pos+1)
      let msg
      try { msg=JSON.parse(packet) } catch { return end() }
      if (msg.id) {
        const call=pending.get(msg.id)
        if (!call) continue
        pending.delete(msg.id)
        if (msg.error) call.reject(new Error('browser command failed'))
        else call.resolve(msg.result)
      } else if (sessionId && msg.sessionId===sessionId) {
        if (['Page.javascriptDialogOpening','Page.windowOpen','Page.fileChooserOpened'].includes(msg.method)) {
          interrupted=true
          // A modal can block the in-flight command. Pause before its timeout and
          // ignore a late response, without ever answering the prompt ourselves.
          rejectPending('dialog')
        }
        if (msg.method==='Inspector.detached' || msg.method==='Inspector.targetCrashed') end()
      } else if (msg.method==='Target.detachedFromTarget' && msg.params.sessionId===sessionId) end()
    }
  })

  function send(method,params={},target,timeout=8000) {
    if (closed) return Promise.reject(new Error('closed'))
    if (interrupted && target) return Promise.reject(new Error('dialog'))
    const id=++next
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},timeout)
      pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}})
      input.write(JSON.stringify({id,method,params,sessionId:target})+'\0')
    })
  }
  const call=(method,params,timeout)=>send(method,params,sessionId,timeout)
  const frame=async ()=>(await call('Page.getFrameTree')).frameTree.frame

  async function evaluate(fn,arg) {
    // Only trusted bundled DOM helpers reach this closure. Pass arguments as data.
    const {executionContextId}=await call('Page.createIsolatedWorld',{frameId,worldName:'SpendWise'})
    const {result,exceptionDetails}=await call('Runtime.callFunctionOn',{
      executionContextId,functionDeclaration:fn.toString(),arguments:arg===undefined?[]:[{value:arg}],
      returnByValue:true,awaitPromise:true
    })
    if (exceptionDetails || !result) throw new Error('page unavailable')
    return result.value
  }
  async function goto(url,{timeout}) {
    const start=Date.now()
    const {loaderId,errorText,isDownload}=await call('Page.navigate',{url},timeout)
    if (errorText || isDownload) throw new Error('navigation failed')
    do {
      const current=await frame()
      if (!loaderId || current.loaderId===loaderId) {
        frameId=current.id
        try {
          if (await evaluate(()=>document.readyState!=='loading')) return
        } catch (e) {
          if (closed || interrupted) throw e
        }
      }
      await delay(100)
    } while (Date.now()-start<timeout)
    throw new Error('timeout')
  }
  async function page() {
    // Get a private context explicitly, so permissions and download denial are scoped
    // to this comparison, even if the browser displays a welcome or policy page.
    const {browserContextId}=await send('Target.createBrowserContext',{disposeOnDetach:true})
    await send('Browser.setDownloadBehavior',{behavior:'deny',browserContextId})
    for (const name of ['local-network-access','local-network','loopback-network','geolocation','notifications']) {
      // Older versions do not recognize every name. Never grant a permission.
      try { await send('Browser.setPermission',{permission:{name},setting:'denied',browserContextId}) }
      catch (error) { if (closed || error.message==='timeout') throw error }
    }
    const {targetId}=await send('Target.createTarget',{url:'about:blank',browserContextId,newWindow:true})
    const attached=await send('Target.attachToTarget',{targetId,flatten:true})
    sessionId=attached.sessionId
    await call('Page.enable',{enableFileChooserOpenedEvent:true})
    frameId=(await frame()).id
    return {evaluate,goto,url:async()=>(await frame()).url,isClosed:()=>closed,
      interrupted:()=>interrupted,acknowledge:()=>{interrupted=false}}
  }
  return {page,disconnected,close:async()=>{if (!closed) await send('Browser.close',{},undefined,1500)}}
}
