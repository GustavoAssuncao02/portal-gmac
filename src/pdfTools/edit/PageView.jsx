import { useEffect, useMemo, useRef, useState } from 'react'
import { ScanText, Trash2 } from 'lucide-react'
import { call, isCancelled, renderPage } from '../engine/client.js'
import LineEditor from './LineEditor.jsx'
import { buildLines, buildShapes, hasOcrLayer, looksScanned } from './lines.js'

// Editar PDF: one page of the editor. The page is drawn by the engine; over it, an invisible layer knows where each line
// of text, picture and box is. "Editar" mode: a click on a line opens it for typing (LineEditor), a click on a picture or on
// a box the editor inserted selects it (drag to move, the corners to resize, Delete to remove). "Texto" mode: a click
// writes a new text there. "Corretivo" mode: drag to cover with a white box.

// Colors of a scanned line, from the drawing: the paper around it (median) and the ink (the darkest pixels).
function sampleColors(canvas, box, pixelsPerPoint) {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const pad = 3
  const x0 = Math.max(0, Math.floor((box[0] - pad) * pixelsPerPoint)), y0 = Math.max(0, Math.floor((box[1] - pad) * pixelsPerPoint))
  const x1 = Math.min(canvas.width, Math.ceil((box[2] + pad) * pixelsPerPoint)), y1 = Math.min(canvas.height, Math.ceil((box[3] + pad) * pixelsPerPoint))
  if (x1 - x0 < 2 || y1 - y0 < 2) return { cover: [255, 255, 255], ink: [0, 0, 0] }
  const { data, width, height } = context.getImageData(x0, y0, x1 - x0, y1 - y0)
  const ring = [], all = []
  const edge = Math.max(1, Math.round(pad * pixelsPerPoint * 0.6))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const pixel = [data[offset], data[offset + 1], data[offset + 2]]
      all.push(pixel)
      if (x < edge || y < edge || x >= width - edge || y >= height - edge) ring.push(pixel)
    }
  }
  const median = (list, channel) => { const values = list.map((pixel) => pixel[channel]).sort((a, b) => a - b); return values[Math.floor(values.length / 2)] ?? 255 }
  const cover = [0, 1, 2].map((channel) => median(ring, channel))
  const light = (pixel) => pixel[0] * 0.299 + pixel[1] * 0.587 + pixel[2] * 0.114
  const dark = [...all].sort((a, b) => light(a) - light(b)).slice(0, Math.max(1, Math.round(all.length * 0.08)))
  const ink = [0, 1, 2].map((channel) => Math.round(dark.reduce((sum, pixel) => sum + pixel[channel], 0) / dark.length))
  return { cover, ink }
}

export default function PageView({ item, docId, page, version, scale, mode, position, newTextStyle, onOp, onCurrent, onNotice, onOcr, ocrState, selectRequest }) {
  const rootRef = useRef(null), canvasRef = useRef(null)
  const [visible, setVisible] = useState(false)
  const [data, setData] = useState(null)
  const [editing, setEditing] = useState(null)
  const [selected, setSelected] = useState(null)
  const [drag, setDrag] = useState(null)
  const [sketch, setSketch] = useState(null)
  const [drawnKey, setDrawnKey] = useState('')
  const width = Math.round(page.width * scale), height = Math.round(page.height * scale)
  const ratio = Math.min(3, window.devicePixelRatio || 1)
  const hidden = editing?.line?.indices || []

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '600px 0px' })
    observer.observe(rootRef.current)
    return () => observer.disconnect()
  }, [])
  // What is on the page (lines, pictures), read again after every change of the page.
  useEffect(() => {
    if (!visible || docId == null) return
    let active = true
    call('pageObjects', [docId, item.index]).then((result) => {
      if (!active) return
      setData({ ...result, lines: buildLines(result), shapes: buildShapes(result), scanned: looksScanned(result), ocr: hasOcrLayer(result) })
    }).catch((error) => console.error(error))
    return () => { active = false }
  }, [visible, docId, item.index, version])
  // The drawing; while a line is edited, without that line (the editor shows it instead).
  const hideKey = hidden.join(',')
  useEffect(() => {
    if (!visible || docId == null) return
    const job = renderPage(docId, item.index, { scale: scale * ratio, hide: hidden, priority: editing ? 5 : 1 })
    job.promise.then(({ bitmap }) => {
      const canvas = canvasRef.current
      if (!canvas) { bitmap.close(); return }
      canvas.width = bitmap.width; canvas.height = bitmap.height
      canvas.getContext('2d').drawImage(bitmap, 0, 0)
      bitmap.close()
      setDrawnKey(`${version}:${hideKey}:${scale}`)
    }).catch((error) => { if (!isCancelled(error)) console.error(error) })
    return () => job.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, docId, item.index, version, scale, hideKey])
  // A picture just inserted comes selected.
  useEffect(() => {
    if (!selectRequest || !data) return
    const last = [...data.shapes].reverse().find((shape) => shape.added && shape.type === selectRequest.type)
    if (last) setSelected(last.index)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectRequest?.nonce, data])
  useEffect(() => { if (mode !== 'edit') setSelected(null) }, [mode])

  const point = (event) => {
    const box = rootRef.current.getBoundingClientRect()
    return [(event.clientX - box.left) / scale, (event.clientY - box.top) / scale]
  }

  // ---- lines ------------------------------------------------------------------------------------------------------
  function openLine(line) {
    onCurrent?.()
    setSelected(null)
    let colors = null
    if (line.scanned && canvasRef.current) colors = sampleColors(canvasRef.current, line.box, canvasRef.current.width / page.width)
    setEditing({ line, colors, shift: [0, 0] })
  }
  async function commitLine({ texts, style }) {
    const { line, colors } = editing
    const styled = Object.keys(style).length > 0
    const runs = line.runs.map((run, index) => {
      let text = texts[index] ?? ''
      if (run.gapAfter && text.endsWith(' ')) text = text.slice(0, -1)
      const runStyle = {}
      for (const key of ['family', 'bold', 'italic', 'size', 'color']) if (style[key] != null) runStyle[key] = style[key]
      if (line.scanned && colors) { runStyle.cover = colors.cover; runStyle.color = runStyle.color || colors.ink }
      return { indices: run.indices, text, changed: styled || text !== run.text, style: runStyle }
    })
    setEditing(null)
    if (!runs.some((run) => run.changed)) return
    try {
      const result = await onOp({ kind: 'editLine', page: item.index, runs })
      if (result?.missing?.length) onNotice(`Os caracteres ${result.missing.map((char) => `“${char}”`).join(' ')} não existem nas fontes do editor e ficaram de fora.`)
      else if (result?.fonts?.some((font) => font !== 'original')) onNotice('A fonte do PDF não tinha todas as letras do texto novo: a linha foi escrita com a fonte equivalente do editor.', 'info')
    } catch (error) { onNotice(error.message) }
  }
  async function commitNew({ texts, style, baselineOffset }) {
    const { x, top } = editing
    setEditing(null)
    const text = texts.join('').replace(/\s+$/, '')
    if (!text.trim()) return
    const spec = { left: x, baseline: top + (baselineOffset ?? newTextStyle.size * 0.92), text, family: style.family || newTextStyle.family, bold: style.bold ?? newTextStyle.bold, italic: style.italic ?? newTextStyle.italic, size: style.size || newTextStyle.size, color: style.color || newTextStyle.color, lineHeight: 1.2 }
    try {
      const result = await onOp({ kind: 'addText', page: item.index, spec })
      if (result?.missing?.length) onNotice(`Os caracteres ${result.missing.map((char) => `“${char}”`).join(' ')} não existem nas fontes do editor e ficaram de fora.`)
    } catch (error) { onNotice(error.message) }
  }
  async function moveLine(dx, dy) {
    const { line } = editing
    try {
      await onOp({ kind: 'transform', page: item.index, indices: line.indices, spec: { dx, dy } })
      setEditing((current) => current && { ...current, shift: [current.shift[0] + dx, current.shift[1] + dy] })
    } catch (error) { onNotice(error.message) }
  }
  async function deleteLine() {
    const { line } = editing
    setEditing(null)
    try { await onOp({ kind: 'remove', page: item.index, indices: line.indices }) } catch (error) { onNotice(error.message) }
  }

  // ---- pictures and boxes -------------------------------------------------------------------------------------------
  const selectedShape = data?.shapes.find((shape) => shape.index === selected)
  function startShapeDrag(event, shape, corner = null) {
    event.preventDefault(); event.stopPropagation()
    onCurrent?.()
    setSelected(shape.index)
    event.currentTarget.setPointerCapture(event.pointerId)
    const [x, y] = point(event)
    setDrag({ index: shape.index, corner, x0: x, y0: y, dx: 0, dy: 0, box: shape.box, keepRatio: shape.type === 'image' })
  }
  function dragging(event) {
    if (!drag) return
    const [x, y] = point(event)
    setDrag({ ...drag, dx: x - drag.x0, dy: y - drag.y0 })
  }
  // The box while it is dragged: moved, or resized from a corner (pictures keep their proportion).
  function draggedBox(state) {
    const [l, t, r, b] = state.box
    if (!state.corner) return [l + state.dx, t + state.dy, r + state.dx, b + state.dy]
    const right = state.corner.includes('e'), bottom = state.corner.includes('s')
    let nl = l, nt = t, nr = r, nb = b
    if (right) nr = Math.max(l + 4, r + state.dx); else nl = Math.min(r - 4, l + state.dx)
    if (bottom) nb = Math.max(t + 4, b + state.dy); else nt = Math.min(b - 4, t + state.dy)
    if (state.keepRatio) {
      const factor = Math.max((nr - nl) / (r - l), (nb - nt) / (b - t))
      const w = (r - l) * factor, h = (b - t) * factor
      if (right) nr = l + w; else nl = r - w
      if (bottom) nb = t + h; else nt = b - h
    }
    return [nl, nt, nr, nb]
  }
  async function endShapeDrag() {
    if (!drag) return
    const state = drag
    setDrag(null)
    if (Math.abs(state.dx) + Math.abs(state.dy) < 0.5) return
    const [l, t, r, b] = state.box
    const [nl, nt, nr, nb] = draggedBox(state)
    const spec = state.corner
      ? { sx: (nr - nl) / (r - l), sy: (nb - nt) / (b - t), ax: state.corner.includes('e') ? l : r, ay: state.corner.includes('s') ? t : b, dx: 0, dy: 0 }
      : { dx: state.dx, dy: state.dy }
    // Resizing from a corner keeps the opposite corner in place; the anchor already accounts for it.
    if (state.corner) { spec.dx = (state.corner.includes('e') ? nl - l : nr - r) ; spec.dy = (state.corner.includes('s') ? nt - t : nb - b) }
    try { await onOp({ kind: 'transform', page: item.index, indices: [state.index], spec }) } catch (error) { onNotice(error.message) }
  }
  async function removeSelected() {
    if (selected == null) return
    const index = selected
    setSelected(null)
    try { await onOp({ kind: 'remove', page: item.index, indices: [index] }) } catch (error) { onNotice(error.message) }
  }
  useEffect(() => {
    if (selected == null) return
    const key = (event) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeSelected() }
      if (event.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  // ---- clicks on the page -------------------------------------------------------------------------------------------
  function pagePointerDown(event) {
    if (event.button !== 0 || editing) return
    onCurrent?.()
    const [x, y] = point(event)
    if (mode === 'text') { event.preventDefault(); setEditing({ isNew: true, x, top: y - newTextStyle.size * 0.6 }); return }
    if (mode === 'whiteout') { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setSketch({ x0: x, y0: y, x1: x, y1: y }); return }
    setSelected(null)
  }
  function pagePointerMove(event) { if (sketch) { const [x, y] = point(event); setSketch({ ...sketch, x1: x, y1: y }) } }
  async function pagePointerUp() {
    if (!sketch) return
    const box = sketch
    setSketch(null)
    const left = Math.min(box.x0, box.x1), top = Math.min(box.y0, box.y1), w = Math.abs(box.x1 - box.x0), h = Math.abs(box.y1 - box.y0)
    if (w < 3 || h < 3) return
    try { await onOp({ kind: 'addRect', page: item.index, spec: { left, top, width: w, height: h, color: [255, 255, 255] } }) } catch (error) { onNotice(error.message) }
  }

  const editorRuns = useMemo(() => editing?.line ? editing.line.runs.map((run) => ({ text: run.text + (run.gapAfter ? ' ' : ''), family: run.font?.family || 'sans', bold: Boolean(run.font?.bold), italic: Boolean(run.font?.italic), size: run.size, color: editing.line.scanned && editing.colors ? editing.colors.ink : run.color })) : null, [editing])
  const ready = drawnKey.startsWith(`${version}:`)
  const showOcr = data?.scanned && !data.ocr
  return <div ref={rootRef} className={`pdf-edit-page pdf-edit-page--${mode}`} style={{ width, height }} data-position={position} aria-label={`Página ${position + 1}`}>
    <canvas ref={canvasRef} className={`pdf-edit-canvas${ready ? '' : ' pdf-page-canvas--empty'}`} style={{ width, height }} />
    <div className="pdf-edit-layer" onPointerDown={pagePointerDown} onPointerMove={pagePointerMove} onPointerUp={pagePointerUp}>
      {mode === 'edit' && data?.lines.map((line) => editing?.line?.key === line.key ? null : <div key={line.key} className={`pdf-edit-line${line.scanned ? ' pdf-edit-line--scanned' : ''}`} role="button" tabIndex={0} aria-label={`Editar: ${line.text}`} title="Clique para editar"
        style={{ left: line.box[0] * scale - 2, top: line.box[1] * scale - 2, width: (line.box[2] - line.box[0]) * scale + 4, height: (line.box[3] - line.box[1]) * scale + 4 }}
        onPointerDown={(event) => { event.stopPropagation(); event.preventDefault(); openLine(line) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); openLine(line) } }} />)}
      {mode === 'edit' && data?.shapes.map((shape) => shape.index === selected ? null : <div key={`s${shape.index}`} className={`pdf-edit-shape${shape.added ? ' pdf-edit-shape--added' : ''}`} role="button" tabIndex={0} aria-label={shape.type === 'image' ? 'Selecionar imagem' : 'Selecionar caixa'}
        style={{ left: shape.box[0] * scale, top: shape.box[1] * scale, width: (shape.box[2] - shape.box[0]) * scale, height: (shape.box[3] - shape.box[1]) * scale }}
        onPointerDown={(event) => startShapeDrag(event, shape)} onPointerMove={dragging} onPointerUp={endShapeDrag} onKeyDown={(event) => { if (event.key === 'Enter') setSelected(shape.index) }} />)}
      {mode === 'edit' && selectedShape && (() => {
        const box = drag?.index === selectedShape.index ? draggedBox(drag) : selectedShape.box
        return <div className="pdf-selection" style={{ left: box[0] * scale, top: box[1] * scale, width: (box[2] - box[0]) * scale, height: (box[3] - box[1]) * scale }}
          onPointerDown={(event) => startShapeDrag(event, selectedShape)} onPointerMove={dragging} onPointerUp={endShapeDrag}>
          {['nw', 'ne', 'sw', 'se'].map((corner) => <span key={corner} className={`pdf-handle pdf-handle--${corner}`} onPointerDown={(event) => startShapeDrag(event, selectedShape, corner)} onPointerMove={dragging} onPointerUp={endShapeDrag} />)}
          <button type="button" className="pdf-selection-delete" title="Remover (Delete)" aria-label="Remover" onPointerDown={(event) => event.stopPropagation()} onClick={removeSelected}><Trash2 size={14} /></button>
        </div>
      })()}
      {sketch && <div className="pdf-sketch" style={{ left: Math.min(sketch.x0, sketch.x1) * scale, top: Math.min(sketch.y0, sketch.y1) * scale, width: Math.abs(sketch.x1 - sketch.x0) * scale, height: Math.abs(sketch.y1 - sketch.y0) * scale }} />}
    </div>
    {editing && (editing.isNew
      ? <LineEditor key="new" isNew runs={[{ text: '', ...newTextStyle }]} x={editing.x} top={editing.top} scale={scale} onCommit={commitNew} onCancel={() => setEditing(null)} />
      : <LineEditor key={editing.line.key} runs={editorRuns} x={editing.line.x + editing.shift[0]} baseline={editing.line.y + editing.shift[1]} angle={editing.line.angle} scale={scale} cover={editing.line.scanned ? editing.colors?.cover : null} onCommit={commitLine} onCancel={() => setEditing(null)} onMove={moveLine} onDelete={deleteLine} />)}
    {showOcr && <div className="pdf-ocr-banner" onPointerDown={(event) => event.stopPropagation()}>
      <ScanText size={16} aria-hidden="true" />
      {ocrState?.running ? <span>Reconhecendo o texto... {Math.round((ocrState.progress || 0) * 100)}%</span> : <><span>Página digitalizada.</span><button type="button" className="admin-tool-button" onClick={() => onOcr(item)}>Reconhecer o texto para editar</button></>}
    </div>}
  </div>
}
