// Optional compatibility adapter, selected only via --browser ego.
import { spawnSync } from 'node:child_process'

export function egoRound(step, spawn = spawnSync, parentEnv = process.env) {
  // No shell expansion or raw browser logs. Only explicit inspection returns a filtered product title.
  const url = new URL('./browser.mjs',import.meta.url).href
  const input = [
    'const {runRound}=await import(' + JSON.stringify(url) + ')',
    'const result=await runRound({listTaskSpaces,createTaskSpace,useTaskSpace,takeOverTaskSpace},' + JSON.stringify(step) + ')',
    'console.log("SW_RESULT "+JSON.stringify(result))'
  ].join('\n')
  // Windows environment names are case-insensitive. A plain object copy is not.
  const env = { ...parentEnv }
  for (const name of Object.keys(env)) {
    if (name.toUpperCase() === 'SPENDWISE_HAINA_API_KEY') delete env[name]
  }
  const proc = spawn('ego-browser',['nodejs'],{input,encoding:'utf8',env,timeout:65000,maxBuffer:1024*1024})
  if (proc.error?.code === 'ENOENT') return { status:'unavailable' }
  const diag = (proc.stderr || '') + '\n' + (proc.stdout || '')
  const line = diag.split(/\r?\n/).find(line=>line.startsWith('SW_RESULT '))
  if (!proc.error && proc.status === 0 && line) {
    try { return JSON.parse(line.slice(10)) } catch { /* Fall through without exposing output. */ }
  }
  if (/user_control|agentDelegatedToUser|USER_CONTROL|permission prompt|handed off|权限弹窗/i.test(diag))
    return {status:'manual',reason:'control'}
  if (/USER_TAKEN_OVER|TASK_SPACE_CLOSED|TASK_ENDED|user took|已接管/i.test(diag)) return {status:'stopped'}
  return {status:'browser_error'}
}
