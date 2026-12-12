import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import devNetworkPlugin from './scripts/dev-network.mjs'
import iconPackagePlugin from './scripts/icon-package.mjs'
import interfaceVersionPlugin from './scripts/interface-version.mjs'
import pdfToolsAssetsPlugin, { pdfToolsLibraries } from './scripts/pdf-tools-assets.mjs'

// True when a module is reached only from the Ferramentas PDF (src/pdfTools/), directly or through other such libraries.
const pdfToolsOnly = new Map()
function onlyForPdfTools(id, getModuleInfo, seen = new Set()) {
  if (/[\\/]src[\\/]pdfTools[\\/]/.test(id)) return true
  if (pdfToolsOnly.has(id)) return pdfToolsOnly.get(id)
  if (seen.has(id)) return true
  seen.add(id)
  const info = getModuleInfo(id)
  const importers = [...(info?.importers || []), ...(info?.dynamicImporters || [])]
  const result = importers.length > 0 && importers.every((importer) => onlyForPdfTools(importer, getModuleInfo, seen))
  pdfToolsOnly.set(id, result)
  return result
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'PORT')
  const apiPort = Number(process.env.PORT || env.PORT || 3002)
  return {
    plugins: [react(), devNetworkPlugin(), interfaceVersionPlugin(), pdfToolsAssetsPlugin(), pdfToolsLibraries(), iconPackagePlugin()],
    // The PDF engine runs in a worker of its own, built as a module (it imports the engine and the fonts).
    worker: { format: 'es', plugins: () => [pdfToolsLibraries()] },
    build: {
      // Memory: the hosting builds the interface with little of it (scripts/icon-package.mjs, scripts/pdf-tools-assets.mjs).
      reportCompressedSize: false,
      rollupOptions: {
        output: {
          // Libraries change far less often than the portal itself; in their own files they stay in the browser cache across deploys.
          manualChunks(id, { getModuleInfo }) {
            if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id) || id.includes('commonjsHelpers')) return 'react'
            // Ferramentas PDF: a library only they use (docx, docx-preview and its JSZip, tesseract.js…) loads when the
            // screen opens, never with the rest of the portal.
            if (id.includes('node_modules')) return onlyForPdfTools(id, getModuleInfo) ? undefined : 'interface'
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 5174,
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${apiPort}`,
          configure(proxy) {
            proxy.on('proxyReq', (proxyRequest, request) => {
              // Replace client-supplied forwarding headers with the real LAN address.
              proxyRequest.setHeader('X-Forwarded-For', request.socket.remoteAddress)
            })
          },
        },
      },
    },
  }
})
