import { useEffect, useRef, useState } from 'react'
import { Eraser, Upload } from 'lucide-react'
import { PayableModal } from '../../PayableModal.jsx'
import { IMAGE_ACCEPT, pickFiles } from '../shared.jsx'

// Editar PDF › Assinatura: drawn with the mouse, a finger or a pen (smooth strokes, pressure when the pen gives it), or a
// picture of the signature. The result is a PNG with a transparent background, cut to the ink, placed on the page like a
// picture. The last signature stays for the next one while the page is open (never saved anywhere).
let lastSignature = null
const INKS = [['Azul', '#1d3f91'], ['Preta', '#111111']]

export default function SignaturePad({ onClose, onDone }) {
  const canvasRef = useRef(null)
  const strokes = useRef([])
  const [ink, setInk] = useState(INKS[0][1])
  const [empty, setEmpty] = useState(true)
  const drawing = useRef(null)

  function redraw() {
    const canvas = canvasRef.current
    const context = canvas.getContext('2d')
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.lineCap = 'round'; context.lineJoin = 'round'
    for (const stroke of strokes.current) {
      context.strokeStyle = stroke.ink
      for (let index = 1; index < stroke.points.length; index++) {
        const [x0, y0, p0] = stroke.points[index - 1], [x1, y1, p1] = stroke.points[index]
        context.lineWidth = 2.2 + 2.6 * ((p0 + p1) / 2)
        context.beginPath()
        if (index > 1) {
          const [xb, yb] = stroke.points[index - 2]
          context.moveTo((xb + x0) / 2, (yb + y0) / 2)
          context.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2)
        } else { context.moveTo(x0, y0); context.lineTo(x1, y1) }
        context.stroke()
      }
    }
  }
  useEffect(() => {
    const canvas = canvasRef.current
    const box = canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(box.width * ratio); canvas.height = Math.round(box.height * ratio)
    canvas.getContext('2d').scale(ratio, ratio)
  }, [])
  const at = (event) => {
    const box = canvasRef.current.getBoundingClientRect()
    return [event.clientX - box.left, event.clientY - box.top, event.pointerType === 'pen' && event.pressure ? event.pressure : 0.5]
  }
  function down(event) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drawing.current = { ink, points: [at(event)] }
    strokes.current.push(drawing.current)
  }
  function move(event) {
    if (!drawing.current) return
    for (const sample of event.nativeEvent.getCoalescedEvents?.() || [event.nativeEvent]) drawing.current.points.push(at(sample))
    redraw()
    setEmpty(false)
  }
  const up = () => { drawing.current = null }
  function clear() { strokes.current = []; redraw(); setEmpty(true) }

  // The ink cut out of the canvas (the empty margins go away), as PNG.
  async function finish() {
    const canvas = canvasRef.current
    const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    let left = width, top = height, right = 0, bottom = 0
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 10) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y) }
    if (right <= left) return
    const pad = 6
    const cut = document.createElement('canvas')
    cut.width = right - left + pad * 2; cut.height = bottom - top + pad * 2
    cut.getContext('2d').drawImage(canvas, left - pad, top - pad, cut.width, cut.height, 0, 0, cut.width, cut.height)
    const blob = await new Promise((resolve) => cut.toBlob(resolve, 'image/png'))
    const result = { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', width: cut.width, height: cut.height }
    lastSignature = result
    onDone(result)
  }
  async function fromPicture() {
    const [file] = await pickFiles({ accept: IMAGE_ACCEPT })
    if (file) onDone({ file })
  }
  return <PayableModal title="Assinatura" onClose={onClose} className="pdf-signature-modal" footer={<>
    {lastSignature && <button type="button" className="admin-tool-button" onClick={() => onDone(lastSignature)}>Usar a última assinatura</button>}
    <button type="button" className="admin-tool-button" onClick={fromPicture}><Upload size={15} aria-hidden="true" />Usar uma imagem</button>
    <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={empty} onClick={finish}>Inserir assinatura</button>
  </>}>
    <p className="pdf-signature-hint">Assine no quadro abaixo com o mouse, o dedo ou a caneta. Depois, arraste a assinatura para o lugar certo na página.</p>
    <div className="pdf-signature-tools">
      <span>Tinta</span>{INKS.map(([label, color]) => <button key={color} type="button" className="pdf-ink" aria-pressed={ink === color} onClick={() => setInk(color)}><span style={{ background: color }} aria-hidden="true" />{label}</button>)}
      <button type="button" className="admin-tool-button" disabled={empty} onClick={clear}><Eraser size={15} aria-hidden="true" />Limpar</button>
    </div>
    <canvas ref={canvasRef} className="pdf-signature-canvas" aria-label="Quadro da assinatura" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
  </PayableModal>
}
