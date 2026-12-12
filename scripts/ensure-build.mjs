import { execFileSync, execSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { enabled, isProduction } from '../server/envFlags.js'
import { interfaceVersion } from './interface-version.mjs'

// dist/ and node_modules/ are not in the repository: on the hosting, a deploy from GitHub brings the sources only, and
// the hosting does not always run "npm install". In production (or with BUILD_ON_START=true, for a hosted test
// environment that keeps the test login) the dependencies are installed when they are not the ones of package-lock.json,
// and the interface is rebuilt when its sources are not the ones of the last build, before the server starts. Both look at
// the content, never at the dates: an update of the hosting rewrites the date of every file, also with nothing new, and
// the next start then rebuilt everything with the site down (2026-12-12).
// Locally nothing happens: development uses Vite and the tests build on their own.
// A build interrupted or that fails never takes the published interface away: the new one is built in a folder of its own
// and only takes its place when it is complete, and the server starts either way; the next start tries again.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }

// npm writes node_modules/.package-lock.json, what is installed, at the end of every install. The development packages are
// left out of the hosting, and the optional ones are only the files of the machine (Linux, Windows...).
export function dependenciesOutdated(base = root) {
  const wanted = readJson(path.join(base, 'package-lock.json'))?.packages, installed = readJson(path.join(base, 'node_modules', '.package-lock.json'))?.packages
  if (!wanted || !installed) return true
  return Object.entries(wanted).some(([name, item]) => {
    if (!name || item.dev) return false
    const found = installed[name]
    return found ? found.version !== item.version : !item.optional
  })
}

// The build publishes the version of its sources in dist/version.json (interface-version.mjs).
export function interfaceOutdated(base = root) {
  if (!existsSync(path.join(base, 'dist', 'index.html'))) return true
  return readJson(path.join(base, 'dist', 'version.json'))?.version !== interfaceVersion(base)
}

// The same as "npm run build", without npm in between (it stays in memory the whole time), into the folder given.
function buildInto(directory) {
  execFileSync(process.execPath, [path.join('scripts', 'build-dark-theme.mjs')], { cwd: root, stdio: 'inherit' })
  execFileSync(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', directory, '--emptyOutDir'], { cwd: root, stdio: 'inherit' })
}

// Builds in "dist-next" and puts it in the place of "dist". Returns false, with "dist" as it was, when the build fails.
export function publishInterface(base = root, build = buildInto) {
  const published = path.join(base, 'dist'), next = path.join(base, 'dist-next'), previous = path.join(base, 'dist-previous')
  const remove = (directory) => rmSync(directory, { recursive: true, force: true })
  try {
    remove(next)
    build(next)
    if (!existsSync(path.join(next, 'index.html'))) throw new Error('a geração terminou sem o index.html')
  } catch (error) {
    console.error(`ATENCAO: a interface não foi gerada (${String(error.message).split('\n')[0]}${error.signal ? `, ${error.signal}` : ''}). ${existsSync(path.join(published, 'index.html')) ? 'O portal continua com a interface anterior' : 'O portal sobe sem a interface'}; a próxima partida tenta de novo. Se faltou memória, aumente o limite do nó Node.js.`)
    try { remove(next) } catch { /* the next start clears it */ }
    return false
  }
  remove(previous)
  if (existsSync(published)) renameSync(published, previous)
  renameSync(next, published)
  try { remove(previous) } catch { /* the next build clears it */ }
  return true
}

export function ensureInterfaceBuild({ env = process.env } = {}) {
  if (!isProduction(env) && !enabled(env.BUILD_ON_START)) return false
  // The build tools are regular dependencies, so the development ones (browser tests) are left out.
  if (dependenciesOutdated()) {
    console.log('Instalando as dependências (npm install)...')
    execSync('npm install --omit=dev --no-audit --no-fund', { cwd: root, stdio: 'inherit' })
  }
  if (!interfaceOutdated()) return false
  console.log('Gerando a interface...')
  return publishInterface()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) ensureInterfaceBuild()
