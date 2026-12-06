import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { serveInterface } from '../server/webServer.js'

// Address of the built interface (npm run build) for the browser tests that answer every /api call themselves:
// PREVIEW_URL when given (npm run test:full gives one), otherwise the dist folder served here, on a free port.
export async function previewServer() {
  if (process.env.PREVIEW_URL) return { url: process.env.PREVIEW_URL, close: async () => {} }
  const app = express()
  if (!serveInterface(app, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'))) throw new Error('Interface sem build: rode npm run build.')
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)) })
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }),
  }
}
