import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bold, Check, GripVertical, Italic, Trash2, X } from 'lucide-react'
import { familyCss, FONT_FAMILIES } from '../engine/fonts.js'

// Editar PDF: the line being edited, typed right where it is on the page, with the PDF's look (the free font with the same
// letter widths, its size and color). Enter finishes, Shift+Enter breaks the line, Esc gives up; a click outside also
// finishes. The bar above changes the font, size, bold, italic and color of the whole line, moves it (drag the grip) or
// removes it.
const hex = (color = [0, 0, 0]) => `#${color.slice(0, 3).map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`
const rgb = (value) => [1, 3, 5].map((offset) => parseInt(value.slice(offset, offset + 2), 16))

// The text of each run, read from the editable area: what the browser typed outside the runs goes to the run before it.
function readRuns(root, count) {
  const texts = Array(count).fill('')
  let current = 0
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) { texts[current] += child.textContent; continue }
      if (child.nodeName === 'BR') { texts[current] += '\n'; continue }
      const run = child.dataset?.run
      if (run != null) current = Number(run)
      else if (/^(DIV|P)$/.test(child.nodeName) && texts.some(Boolean)) texts[current] += '\n'
      walk(child)
    }
  }
  walk(root)
  return texts.map((text) => text.replace(/ /g, ' ').replace(/\n$/, ''))
}

// `runs`: [{ text, family, bold, italic, size (display points), color }]; `x`, `baseline` (display points) or `top` for a
// new text; `scale`: screen pixels per point; `angle` of the line; `cover`: background of a scanned line.
export default function LineEditor({ runs, x, baseline, top, angle = 0, scale, cover, isNew = false, onCommit, onCancel, onMove, onDelete }) {
  const wrapperRef = useRef(null), editableRef = useRef(null), probeRef = useRef(null), barRef = useRef(null)
  const [style, setStyle] = useState({})
  const [offset, setOffset] = useState(null)
  const [drag, setDrag] = useState(null)
  const done = useRef(false)
  // The runs are drawn once: after that the browser owns the typed text (React drawing them again would undo the typing).
  const spans = useRef(null)
  const biggest = runs.reduce((best, run) => run.size > best.size ? run : best, runs[0])
  const cssOf = (run) => ({
    fontFamily: `"${familyCss(style.family && style.family !== 'original' ? style.family : run.family)}"`,
    fontWeight: (style.bold ?? run.bold) ? 700 : 400,
    fontStyle: (style.italic ?? run.italic) ? 'italic' : 'normal',
    fontSize: `${(style.size || run.size) * scale}px`,
    color: hex(style.color || run.color),
  })

  if (!spans.current) spans.current = runs.map((run, index) => <span key={index} data-run={index} style={cssOf(run)}>{run.text}</span>)

  // Where the baseline is inside the editor, once its font is loaded: the editor is placed so that it falls on the line.
  useLayoutEffect(() => {
    let active = true
    const css = cssOf(biggest)
    const measure = () => { if (active && probeRef.current) setOffset(probeRef.current.offsetTop) }
    document.fonts?.load(`${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`).then(measure, measure)
    measure()
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style.family, style.size, style.bold, style.italic, scale])

  useEffect(() => {
    const editable = editableRef.current
    editable.focus()
    // The caret at the end of the line (a new text is empty).
    const range = document.createRange()
    range.selectNodeContents(editable)
    range.collapse(false)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }, [])

  function commit() {
    if (done.current) return
    done.current = true
    const texts = readRuns(editableRef.current, runs.length)
    onCommit({ texts, style, baselineOffset: offset == null ? null : offset / scale })
  }
  function cancel() { if (done.current) return; done.current = true; onCancel() }

  // A click outside the editor and its bar finishes the edit.
  useEffect(() => {
    const outside = (event) => {
      if (wrapperRef.current?.contains(event.target) || barRef.current?.contains(event.target)) return
      commit()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, offset])

  // Style changes apply to every run at once (the spans are not rendered again: React does not own the typed text).
  useEffect(() => {
    const editable = editableRef.current
    if (!editable) return
    for (const span of editable.querySelectorAll('[data-run]')) Object.assign(span.style, cssOf(runs[Number(span.dataset.run)]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, scale])

  function keyDown(event) {
    if (event.key === 'Escape') { event.preventDefault(); cancel() }
    else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); commit() }
    else if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); document.execCommand('insertLineBreak') }
  }
  function paste(event) {
    event.preventDefault()
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'))
  }
  function startMove(event) {
    if (!onMove) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ x0: event.clientX, y0: event.clientY, dx: 0, dy: 0 })
  }
  const moving = (event) => { if (drag) setDrag({ ...drag, dx: event.clientX - drag.x0, dy: event.clientY - drag.y0 }) }
  function endMove() {
    if (!drag) return
    const { dx, dy } = drag
    setDrag(null)
    if (Math.abs(dx) + Math.abs(dy) > 1) onMove(dx / scale, dy / scale)
  }

  const left = x * scale + (drag?.dx || 0)
  const topPx = (baseline != null ? baseline * scale - (offset || 0) : top * scale) + (drag?.dy || 0)
  const anyRun = runs[0]
  const current = { family: style.family || 'original', size: style.size || Math.round(biggest.size * 10) / 10, bold: style.bold ?? anyRun.bold, italic: style.italic ?? anyRun.italic, color: style.color || anyRun.color }
  return <>
    <div ref={barRef} className="pdf-line-bar" style={{ left, top: Math.max(0, topPx - 44) }} onPointerDown={(event) => event.stopPropagation()}>
      {onMove && <button type="button" className="pdf-bar-button pdf-bar-grip" title="Arrastar para mover" aria-label="Mover a linha" onPointerDown={startMove} onPointerMove={moving} onPointerUp={endMove} onPointerCancel={() => setDrag(null)}><GripVertical size={16} /></button>}
      <select aria-label="Fonte" value={current.family} onChange={(event) => setStyle({ ...style, family: event.target.value })}>
        {!isNew && <option value="original">Fonte do PDF</option>}
        {FONT_FAMILIES.map((family) => <option key={family.key} value={family.key}>{family.label}</option>)}
      </select>
      <input type="number" aria-label="Tamanho" title="Tamanho (pontos)" min="4" max="200" step="0.5" value={current.size} onChange={(event) => { const size = Number(event.target.value); if (size >= 4 && size <= 200) setStyle({ ...style, size }) }} />
      <button type="button" className="pdf-bar-button" aria-pressed={Boolean(current.bold)} title="Negrito" aria-label="Negrito" onClick={() => setStyle({ ...style, bold: !current.bold, family: style.family || (isNew ? 'sans' : 'original') })}><Bold size={15} /></button>
      <button type="button" className="pdf-bar-button" aria-pressed={Boolean(current.italic)} title="Itálico" aria-label="Itálico" onClick={() => setStyle({ ...style, italic: !current.italic, family: style.family || (isNew ? 'sans' : 'original') })}><Italic size={15} /></button>
      <input type="color" aria-label="Cor" title="Cor" value={hex(current.color)} onChange={(event) => setStyle({ ...style, color: rgb(event.target.value) })} />
      {onDelete && <button type="button" className="pdf-bar-button pdf-bar-button--danger" title="Apagar a linha" aria-label="Apagar a linha" onClick={() => { done.current = true; onDelete() }}><Trash2 size={15} /></button>}
      <button type="button" className="pdf-bar-button" title="Cancelar (Esc)" aria-label="Cancelar" onClick={cancel}><X size={15} /></button>
      <button type="button" className="pdf-bar-button pdf-bar-button--ok" title="Concluir (Enter)" aria-label="Concluir" onClick={commit}><Check size={15} /></button>
    </div>
    <div ref={wrapperRef} className="pdf-line-editor" style={{ left, top: topPx, transform: angle ? `rotate(${angle}rad)` : undefined, transformOrigin: `0 ${offset || 0}px` }}>
      <div aria-hidden="true" className="pdf-baseline-measure" style={cssOf(biggest)}><span ref={probeRef} className="pdf-baseline-probe" />X</div>
      <div ref={editableRef} className={`pdf-line-editable${cover ? ' pdf-line-editable--cover' : ''}`} style={{ ...cssOf(biggest), ...(cover ? { background: hex(cover) } : {}) }} contentEditable suppressContentEditableWarning spellCheck="false" role="textbox" aria-label="Texto da linha" aria-multiline="true" onKeyDown={keyDown} onPaste={paste}>
        {spans.current}
      </div>
    </div>
  </>
}
