import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

// Ferramentas PDF (2026-12-10): the files of the OCR (tesseract.js) are published by the portal itself, never fetched from
// a CDN: the worker, the engine (WebAssembly, the three builds the browser picks from: relaxed SIMD, SIMD or neither) and
// the Portuguese model (src/pdfTools/ocr/por.traineddata.gz, tessdata_fast, Apache 2.0). They go under assets/ with the
// version or the content in the folder name, so the browser keeps them for good (server/webServer.js) and they are only
// downloaded the first time someone recognizes a scanned page. The screens learn the addresses from virtual:pdf-tools-ocr.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(path.join(root, file))
const versionOf = (name) => JSON.parse(read(`node_modules/${name}/package.json`)).version

export function ocrFiles() {
  const tesseract = versionOf('tesseract.js'), core = versionOf('tesseract.js-core')
  const lang = createHash('sha256').update(read('src/pdfTools/ocr/por.traineddata.gz')).digest('hex').slice(0, 10)
  const files = {
    [`assets/ocr/worker-${tesseract}/worker.min.js`]: 'node_modules/tesseract.js/dist/worker.min.js',
    [`assets/ocr/lang-${lang}/por.traineddata.gz`]: 'src/pdfTools/ocr/por.traineddata.gz',
  }
  for (const build of ['relaxedsimd-lstm', 'simd-lstm', 'lstm']) files[`assets/ocr/core-${core}/tesseract-core-${build}.wasm.js`] = `node_modules/tesseract.js-core/tesseract-core-${build}.wasm.js`
  return {
    files,
    paths: { workerPath: `/assets/ocr/worker-${tesseract}/worker.min.js`, corePath: `/assets/ocr/core-${core}`, langPath: `/assets/ocr/lang-${lang}` },
  }
}

const VIRTUAL = 'virtual:pdf-tools-ocr'

// The big libraries only the Ferramentas PDF use. With them in the build of the whole interface, it needed more memory and
// went from half a minute to two to four minutes on the hosting, before the server starts (2026-12-12). In the build each
// one is bundled on its own by esbuild (outside this process and with far less memory) into
// assets/lib/<name>-<version>.js, and the screens import that address when they need it.
const LIBRARIES = {
  docx: "export * from 'docx'",
  'docx-preview': "export { renderAsync } from 'docx-preview'",
  'tesseract.js': "export { createWorker } from 'tesseract.js'",
  '@embedpdf/pdfium': "export * from '@embedpdf/pdfium'",
}
const libraryFile = (name) => `assets/lib/${name.replace(/^@/, '').replace(/[^a-z0-9]+/gi, '-')}-${versionOf(name)}.js`

// Also given to the build of the worker, which is a separate one (vite.config.js).
export function pdfToolsLibraries() {
  return {
    name: 'gmac-pdf-tools-libraries',
    apply: 'build',
    enforce: 'pre',
    resolveId: (id) => Object.hasOwn(LIBRARIES, id) ? { id: `/${libraryFile(id)}`, external: 'absolute' } : null,
  }
}

async function bundledLibrary(name) {
  const result = await build({
    stdin: { contents: LIBRARIES[name], resolveDir: root, loader: 'js' },
    bundle: true, minify: true, write: false, format: 'esm', platform: 'browser', target: 'es2020', legalComments: 'inline', logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  })
  return result.outputFiles[0].contents
}

export default function pdfToolsAssetsPlugin() {
  const { files, paths } = ocrFiles()
  return {
    name: 'gmac-pdf-tools-assets',
    resolveId: (id) => id === VIRTUAL ? `\0${VIRTUAL}` : null,
    load: (id) => id === `\0${VIRTUAL}` ? `export default ${JSON.stringify(paths)}` : null,
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files[String(request.url || '').split('?')[0].replace(/^\//, '')]
        if (!file) return next()
        response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        response.end(read(file))
      })
    },
    async generateBundle() {
      for (const name of Object.keys(LIBRARIES)) this.emitFile({ type: 'asset', fileName: libraryFile(name), source: await bundledLibrary(name) })
      for (const [fileName, file] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: read(file) })
    },
  }
}
