import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, open, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startMysql, startPortal, testEnvironment } from '../tests/full/environment.mjs'
import { report } from '../tests/full/report.mjs'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const root = path.resolve('test-results/full')
await mkdir(root, { recursive: true })
const directory = await mkdtemp(path.join(root, new Date().toISOString().replace(/[:.]/g, '-') + '-'))
const results = []
const workers = Number(process.env.FULL_TEST_WORKERS || 3)
if (!Number.isInteger(workers) || workers < 1 || workers > 8) throw new Error('FULL_TEST_WORKERS deve estar entre 1 e 8.')
const env = await testEnvironment(directory)
const testFiles = (await readdir('tests')).sort()
const realPortal = ['full/modules.mjs', 'full/workflow.mjs', 'login-format.browser.mjs', 'local-network.browser.mjs',
  'service-deadline.browser.mjs', 'service-progress.browser.mjs']
const available = ['node', 'full/restart.mjs', ...realPortal.slice(0, 2), ...testFiles.filter((name) => /\.(browser|mysql)\.mjs$/.test(name))]
const selected = process.argv.slice(2)
for (const name of selected) if (!available.includes(name)) throw new Error('Etapa desconhecida: ' + name)
const planned = selected.length ? [...new Set(selected)] : available
console.log('Relatório e logs:', directory)
const started = Date.now()
let interrupted = false
const active = new Set()
function terminate(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
    killer.once('error', () => child.kill())
  } else {
    try { process.kill(-child.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
  }
}
function cancel() {
  interrupted = true
  for (const child of active) terminate(child)
}
process.on('SIGINT', cancel)
process.on('SIGTERM', cancel)

async function run(name, args, environment, command = process.execPath) {
  const log = name.replaceAll('/', '-') + '.log'
  const file = await open(path.join(directory, log), 'w')
  const time = Date.now()
  let status = 'falhou'
  let reason, child, timer
  try {
    child = spawn(command, args, { env: environment, stdio: ['ignore', file.fd, file.fd], windowsHide: true, detached: process.platform !== 'win32' })
    active.add(child)
    // The Node suite covers hundreds of cases. Standalone legacy scripts can
    // leave a pool open after an exception, so bound their process lifetime.
    const minutes = name === 'node' ? 60 : 15
    timer = setTimeout(() => { reason = 'Tempo limite de ' + minutes + ' min'; terminate(child) }, minutes * 60000)
    const [code] = await once(child, 'close')
    if (code === 0 && !reason && !interrupted) status = 'passou'
  } catch (error) { await file.writeFile(error.message) }
  finally { clearTimeout(timer); active.delete(child); await file.close() }
  const seconds = Math.round((Date.now() - time) / 1000)
  results.push({ name, status, seconds, log, reason })
  console.log(`[${status}] ${name} (${seconds}s)`)
  return status === 'passou'
}

let db, portal, quickLogin
try {
  const needsBuild = planned.some((name) => name !== 'node' && !name.endsWith('.mysql.mjs'))
  const built = !needsBuild || await run('build', [process.env.npm_execpath, 'run', 'build'], env)
  if (interrupted) throw new Error('Execução interrompida.')
  db = await startMysql(directory, env)
  const input = testFiles.filter((name) => name.endsWith('.test.js')).map((name) => 'tests/' + name)
  if (planned.includes('node')) await run('node', ['--test', '--test-concurrency=' + workers, '--test-reporter=tap', ...input], db.env)
  if (interrupted) throw new Error('Execução interrompida.')
  // These three scripts were written for an already-running portal. Give them
  // an isolated origin and two distinct login modes.
  const setupErrors = {}
  async function portalFor(name, quick) {
    try { return await startPortal(directory, db, quick) } catch (error) {
      setupErrors[name] = error.message
      results.push({ name, status: 'falhou', reason: error.message })
    }
  }
  if (built && realPortal.some((name) => planned.includes(name))) portal = await portalFor('portal', false)
  if (built && planned.includes('test-login.browser.mjs')) quickLogin = await portalFor('login de teste', true)
  const jobs = planned.filter((name) => name !== 'node')
  async function worker() {
    while (jobs.length && !interrupted) {
      const script = jobs.shift()
      const browser = !script.endsWith('.mysql.mjs')
      const blocker = browser && !built ? 'build' : realPortal.includes(script) && !portal ? setupErrors.portal :
        script === 'test-login.browser.mjs' && !quickLogin ? setupErrors['login de teste'] : null
      if (blocker) {
        results.push({ name: script, status: 'bloqueado', reason: blocker })
        continue
      }
      let childEnv = db.env
      if (['full/modules.mjs', 'full/workflow.mjs', 'login-format.browser.mjs', 'local-network.browser.mjs'].includes(script)) {
        childEnv = { ...portal.env, TEST_BASE_URL: portal.url, LAN_URL: portal.url }
      } else if (script === 'test-login.browser.mjs') {
        childEnv = { ...quickLogin.env, TEST_BASE_URL: quickLogin.url }
      } else if (['service-deadline.browser.mjs', 'service-progress.browser.mjs'].includes(script)) {
        childEnv = { ...db.env, PREVIEW_URL: portal.url }
      }
      if (script === 'full/restart.mjs') childEnv = { ...db.env, FULL_TEST_DIRECTORY: directory }
      const pdf = script === 'documents-panel.browser.mjs'
      if (pdf) childEnv = { ...childEnv, DOCUMENT_REVIEW_DIR: path.join(directory, 'documents') }
      const entry = script === 'local-network.browser.mjs' ? 'full/network.mjs' : script
      const ok = await run(script, ['tests/' + entry], childEnv)
      if (pdf && ok) await run('pdf-layout', ['tests/verify-document-layout.py'], childEnv, process.env.FULL_TEST_PYTHON || 'python')
      if (pdf && !ok) results.push({ name: 'pdf-layout', status: 'bloqueado', reason: script })
    }
  }
  await Promise.all(Array.from({ length: workers }, worker))
} catch (error) {
  results.push({ name: 'infraestrutura', status: 'falhou', reason: error.message })
  console.error(error)
} finally {
  for (const resource of [quickLogin, portal, db]) {
    try { await resource?.close() } catch (error) { results.push({ name: 'encerramento', status: 'falhou', reason: error.message }) }
  }
  for (const name of planned) if (!results.some((row) => row.name === name)) {
    results.push({ name, status: 'bloqueado', reason: interrupted ? 'Execução interrompida' : 'Falha de infraestrutura' })
  }
  const failures = await report(directory, started, results)
  console.log(`${results.length - failures.length} etapas passaram; ${failures.length} falharam ou ficaram bloqueadas.`)
  for (const row of failures) console.log(row.name, row.reason || row.log)
  console.log('Relatório:', path.join(directory, 'resumo.md'))
  if (failures.length) process.exitCode = 1
}
