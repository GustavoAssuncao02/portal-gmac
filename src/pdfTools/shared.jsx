import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, LoaderCircle } from 'lucide-react'
import { PayableModal } from '../PayableModal.jsx'
import { call, isCancelled, renderPage } from './engine/client.js'

// Ferramentas PDF: the pieces every tool uses.

// ---- state that outlives the screen -----------------------------------------------------------------------------------
// Going to another screen of the portal and back keeps the work of the tool open (files, page order, edits): the state
// lives here, outside the screen, until the person leaves the tool or reloads the page.
const store = new Map()
const listeners = new Set()
const notify = () => listeners.forEach((listener) => listener())
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener) }
export function usePersistent(key, initial) {
  if (!store.has(key)) store.set(key, typeof initial === 'function' ? initial() : initial)
  const value = useSyncExternalStore(subscribe, () => store.get(key))
  const set = useCallback((next) => {
    const current = store.get(key)
    store.set(key, typeof next === 'function' ? next(current) : next)
    notify()
  }, [key])
  return [value, set]
}
export const peekPersistent = (key) => store.get(key)
export function clearPersistent(prefix) {
  for (const key of [...store.keys()]) if (key.startsWith(prefix)) store.delete(key)
  notify()
}

// ---- files ------------------------------------------------------------------------------------------------------------
export const PDF_ACCEPT = 'application/pdf,.pdf'
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/bmp,.jpg,.jpeg,.png,.webp,.gif,.bmp'
export const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
export const isImage = (file) => /^image\/(jpeg|png|webp|gif|bmp)$/.test(file.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name)
export const isDocx = (file) => /\.docx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const imageMime = (file) => file.type || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }[file.name.split('.').pop().toLowerCase()] || 'image/png')

// The file picker of the system, opened at once (the click that asked for it is the user's gesture).
export function pickFiles({ accept = PDF_ACCEPT, multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    let settled = false
    const done = (files) => { if (settled) return; settled = true; input.remove(); resolve(files) }
    input.addEventListener('change', () => done([...input.files]))
    input.addEventListener('cancel', () => done([]))
    document.body.append(input)
    input.click()
  })
}
export const readBytes = async (file) => new Uint8Array(await file.arrayBuffer())
export const baseName = (name) => String(name || 'documento').replace(/\.[^.]+$/, '') || 'documento'
export function saveFile(data, name, type = 'application/pdf') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
// Several files with one click, each one on its own (2026-12-12: no .zip to open for two parts). One after the other with
// a short wait: a browser drops downloads started all at the same moment. The browser asks once whether the portal may
// download several files, and the page is not told the answer, so the message says what to do when only one arrives.
const SAVE_GAP = 350
export async function saveFiles(files, type, onProgress) {
  for (const [position, file] of files.entries()) {
    if (position) await new Promise((resolve) => setTimeout(resolve, SAVE_GAP))
    onProgress?.(`Baixando ${position + 1} de ${files.length}...`)
    saveFile(file.bytes, file.name, type)
  }
  return files.length === 1 ? files[0].name : `${files.length} arquivos. Se só o primeiro chegou, permita vários downloads no navegador e baixe novamente.`
}
export function sizeLabel(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
}
export const pagesLabel = (count) => `${count} ${count === 1 ? 'página' : 'páginas'}`

// "1-3, 5, 8-" → [0, 1, 2, 4, 7, …] (0-based, in the order written). Throws a message the screen shows.
export function parsePages(text, count) {
  const result = []
  for (const part of String(text).split(/[,;\s]+/).filter(Boolean)) {
    const match = part.match(/^(\d*)\s*[-–]\s*(\d*)$/) || part.match(/^(\d+)$/)
    if (!match) throw new Error(`"${part}" não é uma página ou um intervalo (use, por exemplo, 1-3, 5).`)
    const from = match[1] ? Number(match[1]) : 1
    const to = match.length > 2 ? (match[2] ? Number(match[2]) : count) : from
    if (from < 1 || to < 1 || from > count || to > count) throw new Error(`O PDF tem ${pagesLabel(count)}: "${part}" fica fora dele.`)
    const step = from <= to ? 1 : -1
    for (let page = from; page !== to + step; page += step) result.push(page - 1)
  }
  return result
}
// [0, 1, 2, 4] → "1–3, 5"
export function rangesLabel(indices) {
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  const parts = []
  for (let start = 0; start < sorted.length;) {
    let end = start
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++
    parts.push(end > start ? `${sorted[start] + 1}–${sorted[end] + 1}` : `${sorted[start] + 1}`)
    start = end + 1
  }
  return parts.join(', ')
}

// ---- opening a PDF ----------------------------------------------------------------------------------------------------
// Opens a PDF file in the engine; a protected one asks for its password (`askPassword(name, wrong)` → password or null).
export async function openPdf(file, askPassword) {
  const bytes = await readBytes(file)
  let password = ''
  for (;;) {
    try {
      const id = await call('open', [bytes, password])
      const info = await call('info', [id])
      return { id, info, bytes, name: file.name, size: file.size, password }
    } catch (error) {
      if (error.code !== 'password' || !askPassword) throw error
      const answer = await askPassword(file.name, Boolean(password))
      if (answer == null) { const cancelled = new Error('cancelled'); cancelled.code = 'cancelled'; throw cancelled }
      password = answer
    }
  }
}
export const closeDocs = (ids) => ids.filter(Boolean).forEach((id) => call('close', [id]).catch(() => {}))

// The password window of a protected PDF.
export function usePasswordPrompt() {
  const [request, setRequest] = useState(null)
  const ask = useCallback((name, wrong) => new Promise((resolve) => setRequest({ name, wrong, resolve })), [])
  const element = request && <PasswordPrompt key={`${request.name}-${request.wrong}`} {...request} onDone={(value) => { request.resolve(value); setRequest(null) }} />
  return [element, ask]
}
function PasswordPrompt({ name, wrong, onDone }) {
  const [value, setValue] = useState('')
  return <PayableModal title="PDF protegido por senha" onClose={() => onDone(null)} className="pdf-password-modal" footer={<><button type="button" className="admin-tool-button" onClick={() => onDone(null)}>Cancelar</button><button type="submit" form="pdf-password-form" className="admin-tool-button admin-tool-button--primary" disabled={!value}>Abrir</button></>}>
    <form id="pdf-password-form" onSubmit={(event) => { event.preventDefault(); if (value) onDone(value) }}>
      <p><strong>{name}</strong> precisa de senha para abrir.</p>
      <label>Senha<input type="password" autoFocus value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" /></label>
      {wrong && <p className="admin-tool-error" role="alert">Senha incorreta. Tente novamente.</p>}
    </form>
  </PayableModal>
}

// ---- the drawing of a page --------------------------------------------------------------------------------------------
// A page drawn at the width it has on the screen, only when it comes into view (a PDF of 300 pages does not draw 300
// pages at once). `version` changes when the page changed (an edit), so it is drawn again. `rotate`: quarter turns shown
// on top of the page's own (a turn planned and not yet applied).
export function PageCanvas({ docId, index, page, width, version = 0, rotate = 0, priority = 0, className = '', onDrawn, alt }) {
  const canvasRef = useRef(null)
  const [visible, setVisible] = useState(false)
  const [drawn, setDrawn] = useState(false)
  const turned = ((rotate % 4) + 4) % 4
  const sideways = turned % 2 === 1
  const pageWidth = sideways ? page.height : page.width, pageHeight = sideways ? page.width : page.height
  const height = Math.round((width * pageHeight) / pageWidth)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const observer = new IntersectionObserver(([item]) => setVisible(item.isIntersecting), { rootMargin: '400px 0px' })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || docId == null) return
    const ratio = Math.min(3, window.devicePixelRatio || 1)
    const scale = ((width * ratio) / pageWidth)
    const job = renderPage(docId, index, { scale, priority })
    job.promise.then(({ bitmap }) => {
      const canvas = canvasRef.current
      if (!canvas) { bitmap.close(); return }
      const w = sideways ? bitmap.height : bitmap.width, h = sideways ? bitmap.width : bitmap.height
      canvas.width = w; canvas.height = h
      const context = canvas.getContext('2d')
      context.save()
      context.translate(w / 2, h / 2)
      context.rotate((turned * Math.PI) / 2)
      context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
      context.restore()
      bitmap.close()
      setDrawn(true)
      onDrawn?.(canvas)
    }).catch((error) => { if (!isCancelled(error) && error?.code !== 'closed') console.error(error) })
    return () => job.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, docId, index, width, version, turned])
  return <canvas ref={canvasRef} className={`pdf-page-canvas ${drawn ? '' : 'pdf-page-canvas--empty'} ${className}`} style={{ width, height }} role="img" aria-label={alt} />
}

// ---- layout -----------------------------------------------------------------------------------------------------------
export function ToolHeader({ title, onBack, children, note, backLabel = 'Ferramentas' }) {
  return <div className="pdf-tool-header">
    <button type="button" className="admin-tool-button pdf-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{backLabel}</button>
    <div className="pdf-tool-title"><h2>{title}</h2>{note && <p>{note}</p>}</div>
    <div className="pdf-tool-actions">{children}</div>
  </div>
}
export function Busy({ label }) {
  return <div className="pdf-busy" role="status" aria-live="polite"><LoaderCircle size={20} className="pdf-spin" aria-hidden="true" /><span>{label}</span></div>
}
export function ErrorNote({ error, onClose }) {
  if (!error) return null
  return <p className="admin-tool-error pdf-error" role="alert">{error}{onClose && <button type="button" className="account-release-link" onClick={onClose}>Fechar</button>}</p>
}
// Files dropped on an area: `onFiles(files)`; the area shows that it takes them.
export function useDropZone(onFiles) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  return [over, {
    onDragEnter: (event) => { if (![...event.dataTransfer.types].includes('Files')) return; event.preventDefault(); depth.current++; setOver(true) },
    onDragOver: (event) => { if ([...event.dataTransfer.types].includes('Files')) event.preventDefault() },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false) },
    onDrop: (event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); depth.current = 0; setOver(false); onFiles([...event.dataTransfer.files]) },
  }]
}
// An error the person can understand: the engine's messages are in Portuguese already.
export const messageOf = (error) => error?.message || String(error)
