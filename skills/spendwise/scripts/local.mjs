// Installed Chromium-family browsers only. No package installation, PATH guessing,
// attachment to a personal profile, TCP listeners, or implicit switch to another browser.
import { execFileSync, spawn } from 'node:child_process'
import { accessSync, constants, mkdtempSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { posix, win32, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { connect } from './pipe.mjs'

export const browserNames=['chrome','edge','chromium','brave']
const apps=['Google Chrome','Microsoft Edge','Chromium','Brave Browser']
const binaries=['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe',
  'Chromium/Application/chrome.exe','BraveSoftware/Brave-Browser/Application/brave.exe']
const linux=[['google-chrome-stable','google-chrome'],['microsoft-edge-stable','microsoft-edge'],
  ['chromium','chromium-browser'],['brave-browser','brave-browser-stable']]

export function browserEnv(env) {
  const publicVars=/^(?:home|path|lang|lc_all|tmpdir|temp|tmp|systemroot|windir|localappdata|appdata|userprofile|programfiles(?:\(x86\))?|display|wayland_display|xdg_runtime_dir|xauthority|dbus_session_bus_address)$/i
  return Object.fromEntries(Object.entries(env).filter(([key])=>publicVars.test(key)))
}

// Query only the registered HTTPS handler. This never opens a URL.
function defaultApp(os,env) {
  const read=(exe,args)=>execFileSync(exe,args,{encoding:'utf8',env:browserEnv(env),windowsHide:true,
    stdio:['ignore','pipe','ignore'],timeout:1800,maxBuffer:8192})
  try {
    if (os==='darwin') return read('/usr/bin/osascript',['-l','JavaScript','-e',
      'ObjC.import("AppKit"); ObjC.unwrap($.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.invalid")).lastPathComponent)'])
    if (os==='win32' && env.SystemRoot) return read(win32.join(env.SystemRoot,'System32','reg.exe'),
      ['query','HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice','/v','ProgId'])
    if (os==='linux') return read('/usr/bin/xdg-settings',['get','default-web-browser'])
  } catch { /* Limited desktop session; use conventional locations. */ }
  return ''
}

function executable(path) {
  try { accessSync(path,constants.X_OK); return statSync(path).isFile() }
  catch { return false }
}

export function discover({os=process.platform,env=process.env,home=homedir(),only,available=executable,
  preference=defaultApp(os,env)}={}) {
  const preferred=[/google[ -]chrome|chromehtml/i,/microsoft[ -]edge|msedge/i,/chromium/i,/brave/i]
    .findIndex(re=>re.test(preference))
  const found=[]
  for (const [i,name] of browserNames.entries()) {
    if (only && only!==name) continue
    let paths=[]
    if (os==='darwin') paths=['/Applications',posix.join(home,'Applications')].map(dir=>
      posix.join(dir,apps[i]+'.app','Contents','MacOS',apps[i]))
    if (os==='win32') paths=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA]
      .filter(root=>root && win32.isAbsolute(root) && !root.startsWith('\\\\'))
      .map(root=>win32.join(root,binaries[i]))
    if (os==='linux') paths=['/usr/bin','/usr/local/bin','/snap/bin'].flatMap(dir=>
      linux[i].map(bin=>posix.join(dir,bin)))
    const path=paths.find(available)
    if (path) {
      if (preferred===i) found.unshift({name,path})
      else found.push({name,path})
    }
  }
  return found
}

export function launchOptions(profile) {
  return ['--remote-debugging-pipe','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',
    '--disable-sync','--disable-background-networking','--disable-extensions',
    '--no-startup-window']
}

export function confirmInTerminal(pause,closed,input=process.stdin,output=process.stderr) {
  if (!input.isTTY) return Promise.resolve(false)
  output.write(JSON.stringify({status:'manual',pause:{...pause,resume:'same_process'}})+'\n')
  output.write('请本人在此临时窗口处理登录、验证或弹窗。确认后在原进程输入 continue，停止输入 stop。请勿输入账号、密码或验证码。\n')
  return new Promise(resolve=>{
    const lines=createInterface({input,terminal:false})
    let settled=false
    const timer=setTimeout(()=>done(false),5*60*1000)
    function done(yes) {
      if (settled) return
      settled=true
      clearTimeout(timer)
      lines.removeAllListeners()
      lines.close()
      input.pause()
      resolve(yes)
    }
    lines.once('line',line=>done(line.trim()==='continue'))
    lines.once('close',()=>done(false))
    closed.then(()=>done(false))
  })
}

// A visible, disposable session lasts exactly one comparison. No profile files are
// shared across runs. Close only the process we launched, even on errors or Ctrl+C.
export async function runLocal(browser,run) {
  const profile=mkdtempSync(join(tmpdir(),'spendwise-'))
  let child,connection,closed,result
  const stop=()=>{child?.kill()}
  try {
    child=spawn(browser.path,launchOptions(profile),{
      stdio:['ignore','ignore','ignore','pipe','pipe'],env:browserEnv(process.env)})
    closed=new Promise(resolve=>child.once('close',()=>resolve(true)))
    process.once('SIGINT',stop)
    process.once('SIGTERM',stop)
    connection=connect(child)
    const tab=await connection.page()
    const onPause=process.stdin.isTTY ? info=>confirmInTerminal(info,connection.disconnected) : undefined
    result=await run(tab,onPause)
    if (result.status==='manual') result.pause.resume='window_closed'
  } catch {
    result={status:'browser_error',browser:browser.name}
  } finally {
    if (child) {
      try { await connection?.close() } catch { /* The window may already be closed. */ }
      if (!await Promise.race([closed,delay(1800,false,{ref:false})])) {
        stop()
        if (!await Promise.race([closed,delay(1500,false,{ref:false})])) child.kill('SIGKILL')
        await closed
      }
      process.removeListener('SIGINT',stop)
      process.removeListener('SIGTERM',stop)
    }
    try { rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:150}) }
    catch { result={...result,cleanup:'incomplete'} }
  }
  return result
}
