import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The icon package exports almost two thousand icons and the portal uses a few hundred. The build read every one of them
// only to throw them away. The hosting builds the interface before the server starts, in a node of 512 MB, and a slow build
// is time with the site down (2026-12-12). In the build, the package's index has only the icons that some file of src/
// imports. An icon that does not exist is still an error of the build.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE_INDEX = /[\\/]lucide-react[\\/]dist[\\/]esm[\\/]lucide-react\.(mjs|js)$/

function sources(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? sources(file) : /\.(jsx?|mjs)$/.test(entry.name) ? [file] : []
  })
}

// The names imported from the package, or null when a file uses it in some way other than "import { A, B as C } from"
// (the whole index is then kept).
export function importedIcons(texts) {
  const names = new Set()
  for (const text of texts) {
    const mentions = (text.match(/['"]lucide-react['"]/g) || []).length
    const imports = [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)]
    if (imports.length !== mentions) return null
    for (const [, list] of imports) for (const item of list.split(',')) { const name = item.trim().split(/\s+as\s+/)[0]; if (name) names.add(name) }
  }
  return names
}

// Only the lines of the index that export a name in use.
export function smallIndex(index, names) {
  return index.split('\n').filter((line) => {
    const exported = line.match(/^export \{(.*)\} from /)
    return Boolean(exported) && exported[1].split(',').some((item) => names.has(item.trim().split(/\s+as\s+/).pop()))
  }).join('\n')
}

export default function iconPackagePlugin() {
  return {
    name: 'gmac-icon-package',
    apply: 'build',
    load(id) {
      if (!PACKAGE_INDEX.test(id)) return null
      const names = importedIcons(sources(path.join(root, 'src')).map((file) => readFileSync(file, 'utf8')))
      return names ? { code: smallIndex(readFileSync(id, 'utf8'), names), map: null, moduleSideEffects: false } : null
    },
  }
}
