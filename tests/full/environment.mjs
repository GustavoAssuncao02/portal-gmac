import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import mysql from 'mysql2/promise'
import bcrypt from 'bcryptjs'
import { developerCpfs } from '../../server/developers.js'
import { applyTestSchema } from './schema.mjs'

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function start(command, args, env, log) {
  const file = await open(log, 'a')
  try {
    const child = spawn(command, args, { env, windowsHide: true, stdio: ['ignore', file.fd, file.fd] })
    const done = once(child, 'exit').then(([code]) => code)
    done.catch(() => {})
    await once(child, 'spawn')
    return { child, done }
  } finally { await file.close() }
}

async function ready(service, probe, log) {
  const end = Date.now() + 45000
  let reason
  while (Date.now() < end && service.child.exitCode === null && !service.child.signalCode) {
    try { if (await probe()) return } catch (error) { reason = error.message }
    await delay(200)
  }
  throw new Error(`Falha ao iniciar o serviço (${reason || 'consulte o log'}): ${log}`)
}

async function stop(service) {
  if (!service) return
  service.child.kill()
  await service.done
}

// Only operating-system settings and browser locations are inherited. Legacy tests
// import dotenv/config themselves, so point them at an empty file for this run.
export async function testEnvironment(directory) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|userprofile|localappdata|appdata|home|lang|ld_library_path|playwright_browsers_path)$/i.test(key)))
  env.DOTENV_CONFIG_PATH = path.join(directory, 'test.env')
  await writeFile(env.DOTENV_CONFIG_PATH, '')
  return { ...env, DATA_DIR: path.join(directory, 'data'), FISCAL_CATALOG_SYNC: 'off', TZ: 'America/Bahia' }
}

export async function startMysql(directory, env) {
  const data = await mkdtemp(path.join(directory, 'mysql-'))
  const port = await freePort()
  const password = randomBytes(24).toString('hex')
  const initFile = path.join(data, 'set-password.sql')
  const bin = process.env.FULL_TEST_MYSQLD || 'mysqld'
  const log = path.join(directory, 'mysql.log')
  const args = ['--no-defaults', '--console', `--datadir=${data}`, '--skip-log-bin',
    '--innodb-buffer-pool-size=64M', '--innodb-redo-log-capacity=32M']
  if (process.getuid?.() === 0) args.push('--user=root')
  let service, admin
  async function close() {
    try {
      if (admin) {
        await admin.query('SHUTDOWN').catch(() => {})
        admin.destroy()
      }
      if (service && !await Promise.race([service.done.then(() => true), delay(3000, false, { ref: false })])) await stop(service)
    } finally { await rm(data, { recursive: true, force: true, maxRetries: 5 }) }
  }
  try {
    const init = await start(bin, [...args, '--initialize-insecure'], env, log)
    if (await init.done !== 0) throw new Error(`Inicialização do MySQL falhou: ${log}`)
    await writeFile(initFile, `ALTER USER 'root'@'localhost' IDENTIFIED BY '${password}';\n`, { mode: 0o600 })
    service = await start(bin, [...args, '--bind-address=127.0.0.1', `--port=${port}`, '--mysqlx=0',
      '--innodb-flush-log-at-trx-commit=2', `--init-file=${initFile}`], env, log)
    const options = { host: '127.0.0.1', port, user: 'root', password }
    await ready(service, async () => { admin = await mysql.createConnection(options); return true }, log)
    await rm(initFile)
    return { options, close, env: { ...env, DB_HOST: options.host, DB_PORT: String(port), DB_USER: options.user, DB_PASSWORD: password } }
  } catch (error) { await close(); throw error }
}

// A real server with the production routers, a fresh schema and synthetic users.
// Its parent owns the entire MySQL instance and removes it after the run.
export async function startPortal(directory, db, testLogin = false) {
  const data = await mkdtemp(path.join(directory, 'portal-'))
  const database = 'gmac_test_full_' + randomBytes(8).toString('hex')
  const log = path.join(directory, path.basename(data) + '.log')
  const env = { ...db.env, DB_NAME: database, DATA_DIR: data, API_HOST: '127.0.0.1',
    PORT: String(await freePort()), DEMO_ADMIN_CPF: developerCpfs[0], DEMO_ADMIN_PASSWORD: 'admin-teste',
    OPERATOR_USERNAME: '11122233344', OPERATOR_PASSWORD: 'operador-teste', TEST_LOGIN_ENABLED: String(testLogin),
    API_RATE_LIMIT: '10000' } // Many independently tested screens share one loopback IP.
  const connection = await mysql.createConnection({ ...db.options, multipleStatements: true })
  let service
  async function close() {
    try { await stop(service) } finally {
      await connection.end()
      await rm(data, { recursive: true, force: true, maxRetries: 5 })
    }
  }
  try {
    await applyTestSchema(connection, database)
    await connection.execute('INSERT INTO users (name,birth_date,cpf,email,password_hash,role) VALUES (?,?,?,?,?,?)',
      ['Administrador da suíte', birthdayOutsideToday(), env.DEMO_ADMIN_CPF, 'admin@example.invalid', await bcrypt.hash(env.DEMO_ADMIN_PASSWORD, 4), 'admin'])
    const url = 'http://127.0.0.1:' + env.PORT
    async function restart() {
      await stop(service)
      service = await start(process.execPath, ['server/index.js'], env, log)
      await ready(service, async () => (await (await fetch(url + '/api/health')).json()).databaseConnected === true, log)
    }
    await restart()
    return { url, env, restart, close }
  } catch (error) { await close(); throw error }
}

// Avoid the birthday greeting regardless of the calendar day the tests run.
function birthdayOutsideToday() {
  return new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10).replace(/^\d{4}/, '2000')
}
