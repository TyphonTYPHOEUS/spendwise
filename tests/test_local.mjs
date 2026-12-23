// Local adapter tests use fake installation paths, streams and first-party page fixtures only.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {browserEnv,discover,launchOptions,confirmInTerminal,runLocal} from '../skills/spendwise/scripts/local.mjs'
import {connect} from '../skills/spendwise/scripts/pipe.mjs'
import {selectControl} from '../skills/spendwise/scripts/dom.mjs'

test('prefer the available default browser across system and per-user installs',()=>{
  const mac={os:'darwin',home:'/example',preference:'Microsoft Edge.app',
    available:path=>path==='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ||
      path==='/example/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'}
  const names=opts=>discover(opts).map(b=>b.name)
  assert.deepEqual(names(mac),['edge','chrome'])
  assert.deepEqual(names({...mac,preference:'Safari.app'}),['chrome','edge'])
  assert.deepEqual(names({...mac,only:'brave'}),[])
  const win={os:'win32',env:{ProgramFiles:'C:\\Example',LOCALAPPDATA:'D:\\Example','ProgramFiles(x86)':'\\\\share\\apps'},
    preference:'ProgId    REG_SZ    BraveHTML',available:path=>{
      assert.ok(!path.startsWith('\\\\'))
      return ['C:\\Example\\Microsoft\\Edge\\Application\\msedge.exe',
        'D:\\Example\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'].includes(path)
    }}
  assert.deepEqual(names(win),['brave','edge'])
  assert.deepEqual(names({...win,preference:'MSEdgeHTM'}),['edge','brave'])
  assert.deepEqual(names({os:'linux',preference:'chromium.desktop',
    available:p=>['/usr/bin/chromium','/usr/local/bin/google-chrome'].includes(p)}),['chromium','chrome'])
  assert.deepEqual(names({os:'other',preference:'',available:()=>true}),[])
})

test('a local check launches a disposable profile with a private pipe and a limited environment',()=>{
  const opts=launchOptions('/temporary test')
  assert.ok(opts.includes('--remote-debugging-pipe'))
  assert.ok(opts.includes('--user-data-dir=/temporary test'))
  assert.ok(opts.includes('--disable-extensions'))
  assert.doesNotMatch(opts.join(' '),/--remote-debugging-port|--profile-directory|https?:|no-sandbox/)
  const env={HOME:'test',Path:'test',localappdata:'test',TEMP:'test',SystemRoot:'test',DISPLAY:'test'}
  assert.deepEqual(browserEnv({...env,HAINA_API_KEY:'redacted',GITHUB_TOKEN:'redacted',NODE_OPTIONS:'unsafe',
    LD_PRELOAD:'unsafe',BROWSER:'arbitrary'}),env)
})

test('a disappeared executable gives a clean error and does not leave signal handlers',async()=>{
  const before=process.listenerCount('SIGINT')
  const result=await runLocal({name:'edge',path:join(tmpdir(),'does-not-exist-spendwise','missing.exe')},()=>assert.fail())
  assert.deepEqual(result,{status:'browser_error',browser:'edge'})
  assert.equal(process.listenerCount('SIGINT'),before)
})

test('a terminal pause requires an explicit continue and never echoes input',async()=>{
  for (const answer of ['continue','stop','yes','something-private','closed','no-tty','eof']) {
    const input=new PassThrough()
    input.isTTY=answer!=='no-tty'
    let stop,log=''
    const closed=new Promise(resolve=>{stop=resolve})
    const wait=confirmInTerminal({site:'示例',reason:'login'},closed,input,{write:s=>{log+=s}})
    if (answer==='closed') stop()
    else if (answer==='eof') input.end()
    else input.write(answer+'\n')
    assert.equal(await wait,answer==='continue')
    assert.doesNotMatch(log,/something-private/)
    if (input.isTTY) assert.equal(JSON.parse(log.split('\n')[0]).pause.resume,'same_process')
    else assert.equal(log,'')
    stop()
    input.destroy()
  }
})

// Send synthetic messages in two pieces, including splits inside a UTF-8 character.
function fakeBrowser() {
  const child=new EventEmitter(), commands=[]
  const input=new PassThrough(),output=new PassThrough()
  child.stdio=[null,null,null,input,output]
  const reply=data=>{
    const bytes=Buffer.from(JSON.stringify(data)+'\0')
    const split=bytes.indexOf('测')+1 || 3
    output.write(bytes.subarray(0,split))
    output.write(bytes.subarray(split))
  }
  let current='about:blank'
  input.on('data',chunk=>{
    const {id,method,params,sessionId}=JSON.parse(chunk.toString().slice(0,-1))
    commands.push({method,params,sessionId})
    if (method==='Page.navigate') current=params.url
    if (method==='Runtime.callFunctionOn' && params.arguments[0]?.value==='pending') return
    const data={
      'Target.createBrowserContext':{browserContextId:'private'},
      'Target.createTarget':{targetId:'task'},
      'Target.attachToTarget':{sessionId:'attached'},
      'Page.getFrameTree':{frameTree:{frame:{id:'main',loaderId:'loader',url:current}}},
      'Page.navigate':{loaderId:'loader'},
      'Page.createIsolatedWorld':{executionContextId:7},
      'Runtime.callFunctionOn':{result:{value:params.arguments?.[0]?.value || true}}
    }
    reply({id,result:data[method]||{}})
  })
  return {browser:connect(child),commands,reply}
}

test('private browser context scopes permissions, blocks downloads and passes data separately',async()=>{
  const {browser,commands}=fakeBrowser()
  const tab=await browser.page()
  assert.equal(await tab.url(),'about:blank')
  await tab.goto('https://item.jd.com/10000001.html',{timeout:1000})
  assert.equal(await tab.url(),'https://item.jd.com/10000001.html')
  const sample='测试 " ) ('
  assert.equal(await tab.evaluate(x=>x,sample),sample)
  assert.equal(commands.find(c=>c.method==='Page.enable').params.enableFileChooserOpenedEvent,true)
  const permission=commands.filter(c=>c.method==='Browser.setPermission')
  assert.ok(permission.some(c=>c.params.permission.name==='local-network-access'))
  assert.ok(permission.every(c=>c.params.setting==='denied' && c.params.browserContextId==='private'))
  assert.deepEqual(commands.find(c=>c.method==='Browser.setDownloadBehavior').params,
    {behavior:'deny',browserContextId:'private'})
  assert.deepEqual(commands.find(c=>c.method==='Target.createTarget').params,
    {url:'about:blank',browserContextId:'private',newWindow:true})
  const last=commands.at(-1)
  assert.equal(last.method,'Runtime.callFunctionOn')
  assert.equal(last.sessionId,'attached')
  assert.equal(last.params.executionContextId,7)
  assert.ok(!last.params.functionDeclaration.includes(sample))
  assert.ok(!commands.some(c=>/cookie|storage|history/i.test(c.method)))
  await browser.close()
  assert.equal(commands.at(-1).method,'Browser.close')
})

test('only the task tab can interrupt the comparison and disconnect rejects pending reads',async()=>{
  const {browser,reply}=fakeBrowser()
  const tab=await browser.page()
  reply({sessionId:'another',method:'Page.javascriptDialogOpening'})
  assert.equal(tab.interrupted(),false)
  for (const method of ['Page.javascriptDialogOpening','Page.fileChooserOpened','Page.windowOpen']) {
    const blocked=tab.evaluate(x=>x,'pending')
    await new Promise(resolve=>setImmediate(resolve))
    reply({sessionId:'attached',method})
    assert.equal(tab.interrupted(),true)
    await assert.rejects(blocked,/dialog/)
    await assert.rejects(tab.evaluate(()=>true),/dialog/)
    tab.acknowledge()
    assert.equal(tab.interrupted(),false)
    assert.equal(await tab.evaluate(x=>x,'ok'),'ok')
  }
  const reading=tab.evaluate(x=>x,'pending')
  await new Promise(resolve=>setImmediate(resolve))
  reply({method:'Target.detachedFromTarget',params:{sessionId:'attached'}})
  await assert.rejects(reading,/closed/)
  await browser.disconnected
  assert.equal(tab.isClosed(),true)
})

test('before a SKU click, recheck exact item, control type, label and visibility in the same page',()=>{
  let clicks=0
  const restore=Object.fromEntries(['location','document','getComputedStyle'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  const args={site:'tmall',id:'80000001',sku:'30000001',index:0,label:'M8 Pro'}
  const url='https://detail.tmall.com/item.htm?id=80000001&skuId=30000001'
  const el={tagName:'DIV',innerText:args.label,closest:()=>null,querySelector:()=>null,checkVisibility:()=>true,
    getBoundingClientRect:()=>({height:20}),click:()=>clicks++}
  let item
  try {
    globalThis.location={href:url}
    globalThis.document={querySelectorAll:()=>[item]}
    globalThis.getComputedStyle=()=>({cursor:'pointer',pointerEvents:'auto'})
    item=el
    assert.equal(selectControl(args),true)
    for (const changes of [{tagName:'BUTTON'},{innerText:'M8'},{innerText:'M8 Pro\n去购买'},
      {checkVisibility:()=>false},{closest:()=>({})},{querySelector:()=>({})},{className:'isDisabled'}]) {
      item={...el,...changes}
      assert.equal(selectControl(args),false)
    }
    item=el
    for (const changes of [{index:1},{site:'goofish'},{id:'80000002'},{sku:'30000002'},{toggle:true}])
      assert.equal(selectControl({...args,...changes}),false)
    for (const href of [url+'&id=80000001',url+'&skuId=30000001',url.replace('.com/','.com.invalid/')]) {
      globalThis.location.href=href
      assert.equal(selectControl(args),false)
    }
    assert.equal(clicks,1)
  } finally {
    for (const [key,descriptor] of Object.entries(restore)) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor)
      else delete globalThis[key]
    }
  }
})
