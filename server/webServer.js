import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import compression from 'compression'
import express from 'express'
import { seasonOn } from '../src/loginThemes/calendar.js'
import { seasonIcons } from '../src/loginThemes/seasonIcons.js'
import { todayBahia } from './payableRules.js'

const DAY = 86400

// Behind the hosting balancer the client address arrives in X-Forwarded-For. Only the configured hops are trusted,
// otherwise every visitor would share the balancer's address (and its request limit) or could forge their own.
export function trustProxySetting(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'loopback'
  if (/^\d+$/.test(text)) return Number(text)
  if (text === 'true' || text === 'false') return text === 'true'
  return text
}

// The interface only loads files from its own address, so these restrictions do not change how the portal works.
// Script and navigation directives (script-src, default-src, frame-src...) are left out on purpose: blob previews and the
// sandboxed AI report inherit this policy and must keep running. object-src 'none' is safe to add — the portal has no
// <object>, <embed> or <applet> — and it closes a plugin-based injection vector without touching the previews.
function securityHeaders(request, response, next) {
  response.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  })
  if (request.secure) response.set('Strict-Transport-Security', 'max-age=15552000')
  next()
}

// API data belongs to the signed-in user and changes all the time: the browser may keep a copy, but always
// confirms it with the server (ETag, answered with 304 when nothing changed), and no shared cache stores it.
// Routes that already forbid any copy ("no-store") keep their own header.
function privateApiCache(_request, response, next) {
  response.set('Cache-Control', 'private, no-cache')
  next()
}

// The body of a request has to keep arriving: one that stalls (less than 8 KB in a minute, before it is complete) is
// dropped, so nobody holds the server's connections by sending a body a few bytes at a time (server.requestTimeout is
// off, in index.js, for the uploads). Uploads still have no total time: a big file on a slow line takes as long as it
// needs, since even a very slow line sends far more than 8 KB a minute. Only the arrival of the body counts, never the
// time the portal takes to answer. Requests without a body are not watched.
export function bodyProgressGuard({ windowMs = 60000, minBytes = 8192 } = {}) {
  return (request, response, next) => {
    if (!request.headers['transfer-encoding'] && !(Number(request.headers['content-length']) > 0)) return next()
    const socket = request.socket
    let last = socket.bytesRead
    const timer = setInterval(() => {
      if (request.complete || response.writableEnded) return clearInterval(timer)
      if (socket.bytesRead - last < minBytes) { clearInterval(timer); socket.destroy(); return }
      last = socket.bytesRead
    }, windowMs)
    timer.unref()
    response.once('close', () => clearInterval(timer))
    next()
  }
}

export function configureWeb(app) {
  app.disable('x-powered-by')
  app.use(bodyProgressGuard())
  app.use(securityHeaders)
  // JSON, JavaScript and CSS travel compressed (Brotli or gzip); images, videos, PDFs and spreadsheets are left as they are.
  // Brotli level 5 beats gzip on this portal's files (the library default, 4, does not) at a similar cost.
  app.use(compression({ brotli: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } } }))
  app.use('/api', privateApiCache)
}

function cachePolicy(file) {
  // Vite names these files after their content: a new build changes the name, so the old copy never goes stale.
  if (file.startsWith('assets/')) return `public, max-age=${365 * DAY}, immutable`
  // Entry points must be confirmed on every visit, so a new build or new login media shows up at once. version.json is
  // what an open page compares with its own version to ask for a reload after a deploy.
  if (file === 'index.html' || file === 'manifest.webmanifest' || file === 'login-media/manifest.json' || file === 'version.json') return 'no-cache'
  if (file.startsWith('fonts/')) return `public, max-age=${30 * DAY}`
  // Logos and login media keep their names when replaced: one day fresh, then shown while a new copy is fetched.
  return `public, max-age=${DAY}, stale-while-revalidate=${7 * DAY}`
}

// The app manifest of the day: in a commemorative season its icons are that season's ones, otherwise the file as it is.
export function seasonalManifest(text, day = todayBahia()) {
  const icons = seasonIcons(seasonOn(new Date(`${day}T12:00:00`)))
  return icons ? JSON.stringify({ ...JSON.parse(text), icons: icons.manifest }, null, 2) : text
}

// Publishes the built interface (npm run build) from the same address as the API. Returns false when there is no build.
export function serveInterface(app, directory) {
  if (!existsSync(path.join(directory, 'index.html'))) return false
  // The installed app's icon follows the commemorative looks of the login, by the day in Bahia (seasonIcons.js).
  app.get('/manifest.webmanifest', (_request, response, next) => {
    readFile(path.join(directory, 'manifest.webmanifest'), 'utf8').then((text) => {
      response.set('Cache-Control', 'no-cache').type('application/manifest+json').send(seasonalManifest(text))
    }).catch(() => next())
  })
  app.use(express.static(directory, {
    setHeaders(response, file) {
      response.set('Cache-Control', cachePolicy(path.relative(directory, file).split(path.sep).join('/')))
    },
  }))
  return true
}
