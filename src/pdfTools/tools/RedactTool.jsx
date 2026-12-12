import { useEffect, useMemo, useRef, useState } from 'react'
import { EyeOff, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { PayableModal } from '../../PayableModal.jsx'
import { call } from '../engine/client.js'
import { apply, invert } from '../engine/geometry.js'
import { DETECTORS, findIn, searchPattern } from '../redact/findText.js'
import { baseName, Busy, closeDocs, ErrorNote, messageOf, openPdf, PageCanvas, pagesLabel, saveFile, ToolHeader, usePersistent } from '../shared.jsx'

// Ocultar informações: black bars that remove for good what is under them (the letters leave the file, the pictures get
// black pixels, drawings under them go away), not a black box over text that can still be copied. Marks are drawn by
// dragging on the page, found by a search or by the detectors (CPF, CNPJ, valores, dados bancários, e-mails, telefones);
// each can be turned off before applying. The PDF downloaded is checked: nothing readable may remain under the bars.
let markSerial = 1

function displayBox(rect, matrix) {
  const a = apply(matrix, rect[0], rect[1]), b = apply(matrix, rect[2], rect[3])
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
}

function RedactPage({ doc, index, page, width, marks, onAdd, onToggle }) {
  const rootRef = useRef(null)
  const [sketch, setSketch] = useState(null)
  const scale = width / page.width
  const point = (event) => { const box = rootRef.current.getBoundingClientRect(); return [(event.clientX - box.left) / scale, (event.clientY - box.top) / scale] }
  function up() {
    if (!sketch) return
    const box = sketch
    setSketch(null)
    const l = Math.min(box.x0, box.x1), t = Math.min(box.y0, box.y1), r = Math.max(box.x0, box.x1), b = Math.max(box.y0, box.y1)
    if (r - l < 2 || b - t < 2) return
    const toPage = invert(page.matrix)
    const p1 = apply(toPage, l, t), p2 = apply(toPage, r, b)
    onAdd([Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])])
  }
  return <div ref={rootRef} className="pdf-redact-page" style={{ width, height: (page.height * width) / page.width }} data-page={index}>
    <PageCanvas docId={doc.id} index={index} page={page} width={width} alt={`Página ${index + 1}`} />
    <div className="pdf-redact-layer" onPointerDown={(event) => { if (event.button) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); const [x, y] = point(event); setSketch({ x0: x, y0: y, x1: x, y1: y }) }}
      onPointerMove={(event) => { if (sketch) { const [x, y] = point(event); setSketch({ ...sketch, x1: x, y1: y }) } }} onPointerUp={up}>
      {marks.flatMap((mark) => mark.rects.map((rect, part) => {
        const [l, t, r, b] = displayBox(rect, page.matrix)
        return <button key={`${mark.id}-${part}`} type="button" className={`pdf-mark${mark.on ? '' : ' pdf-mark--off'}`} title={mark.on ? `${mark.label}: clique para não tarjar` : `${mark.label}: clique para tarjar`} aria-label={`${mark.label} ${mark.text || ''}: ${mark.on ? 'será tarjado' : 'não será tarjado'}`}
          style={{ left: l * scale, top: t * scale, width: (r - l) * scale, height: (b - t) * scale }} onPointerDown={(event) => event.stopPropagation()} onClick={() => onToggle(mark.id)} />
      }))}
      {sketch && <div className="pdf-mark pdf-mark--sketch" style={{ left: Math.min(sketch.x0, sketch.x1) * scale, top: Math.min(sketch.y0, sketch.y1) * scale, width: Math.abs(sketch.x1 - sketch.x0) * scale, height: Math.abs(sketch.y1 - sketch.y0) * scale }} />}
    </div>
  </div>
}

export default function RedactTool({ files, onBack, askPassword }) {
  const [doc, setDoc] = usePersistent('pdf.redact.doc', null)
  const [marks, setMarks] = usePersistent('pdf.redact.marks', [])
  const [chars, setChars] = usePersistent('pdf.redact.chars', null)
  const [started, setStarted] = usePersistent('pdf.redact.started', false)
  const [kinds, setKinds] = usePersistent('pdf.redact.kinds', ['cpf', 'cnpj', 'money', 'bank'])
  const [query, setQuery] = useState('')
  const [metadata, setMetadata] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState(''), [info, setInfo] = useState('')
  const [viewerWidth, setViewerWidth] = useState(700)
  const viewerRef = useRef(null)

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => setDoc({ id: opened.id, name: opened.name, pages: opened.info.pages, password: opened.password }))
      .catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const observer = new ResizeObserver(() => setViewerWidth(viewer.clientWidth))
    observer.observe(viewer)
    return () => observer.disconnect()
  }, [Boolean(doc)])

  // The letters of every page, read once (for the search and the detectors).
  async function letters() {
    if (chars) return chars
    const list = []
    for (let index = 0; index < doc.pages.length; index++) {
      setBusy(`Lendo o texto: página ${index + 1} de ${doc.pages.length}...`)
      list.push((await call('pageChars', [doc.id, index])).chars)
    }
    setChars(list)
    setBusy('')
    return list
  }
  function addMarks(found, label, kind) {
    const known = new Set(marks.map((mark) => `${mark.page}:${mark.rects.map((rect) => rect.map(Math.round).join(',')).join(';')}`))
    const fresh = found.filter((item) => !known.has(`${item.page}:${item.rects.map((rect) => rect.map(Math.round).join(',')).join(';')}`))
    setMarks([...marks, ...fresh.map((item) => ({ id: markSerial++, page: item.page, rects: item.rects, text: item.text, label: item.label || label, kind, on: true }))])
    return fresh.length
  }
  async function detect() {
    setError(''); setInfo('')
    try {
      const pages = await letters()
      const found = []
      for (const detector of DETECTORS.filter((item) => kinds.includes(item.key))) pages.forEach((pageChars, page) => findIn(pageChars, detector.pattern).forEach((item) => found.push({ ...item, page, label: detector.label })))
      const added = addMarks(found, '', 'auto')
      const textless = pages.every((page) => !page.some((item) => item.char.trim()))
      setInfo(textless ? 'Este PDF não tem texto (parece digitalizado): use “Reconhecer texto (OCR)” antes, ou desenhe as tarjas à mão.' : added ? `${added} ${added === 1 ? 'trecho marcado' : 'trechos marcados'}. Clique numa marca para não tarjar.` : 'Nada novo encontrado.')
    } catch (caught) { setError(messageOf(caught)); setBusy('') }
  }
  async function search(event) {
    event.preventDefault()
    if (!query.trim()) return
    setError(''); setInfo('')
    try {
      const pages = await letters()
      const found = []
      pages.forEach((pageChars, page) => findIn(pageChars, searchPattern(query)).forEach((item) => found.push({ ...item, page })))
      const added = addMarks(found, `“${query.trim()}”`, 'search')
      setInfo(found.length ? `${found.length} ${found.length === 1 ? 'ocorrência' : 'ocorrências'} de “${query.trim()}”${added < found.length ? ' (algumas já estavam marcadas)' : ''}.` : `“${query.trim()}” não foi encontrado.`)
    } catch (caught) { setError(messageOf(caught)); setBusy('') }
  }

  const active = marks.filter((mark) => mark.on)
  async function apply() {
    setConfirming(false)
    setBusy('Aplicando as tarjas...'); setError(''); setDone('')
    let copy = null, check = null
    try {
      // The tarjas go on a copy: the open document stays as it was (more marks can still be added).
      copy = await call('open', [await call('save', [doc.id]), doc.password || ''])
      const byPage = new Map()
      for (const mark of active) byPage.set(mark.page, [...(byPage.get(mark.page) || []), ...mark.rects])
      const pages = [...byPage].map(([page, rects]) => ({ page, rects }))
      await call('redact', [copy, pages, { metadata }])
      const bytes = await call('save', [copy])
      setBusy('Conferindo o resultado...')
      check = await call('open', [bytes, doc.password || ''])
      const left = await call('textInRects', [check, pages])
      if (left.length) throw new Error(`Ainda há texto legível sob ${left.length === 1 ? 'uma tarja' : `${left.length} tarjas`} (${left.slice(0, 3).map((item) => `página ${item.page + 1}: “${item.text}”`).join('; ')}). O arquivo não foi baixado.`)
      const name = `${baseName(doc.name)} (tarjado).pdf`
      saveFile(bytes, name)
      setDone(`${name}: ${active.length} ${active.length === 1 ? 'tarja aplicada' : 'tarjas aplicadas'} e conferidas, nada legível sob elas.`)
    } catch (caught) { setError(messageOf(caught)) } finally {
      closeDocs([copy, check])
      setBusy('')
    }
  }
  function leave() { closeDocs([doc?.id]); onBack() }

  const pageWidth = Math.min(900, Math.max(280, viewerWidth - 32))
  const grouped = useMemo(() => {
    const groups = new Map()
    for (const mark of marks) groups.set(mark.label, [...(groups.get(mark.label) || []), mark])
    return [...groups]
  }, [marks])
  const goTo = (page) => viewerRef.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'center' })
  return <section className="pdf-tool pdf-redact">
    <ToolHeader title="Ocultar informações" onBack={leave} note={doc ? `${doc.name} · ${pagesLabel(doc.pages.length)}` : ''}>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy) || !active.length} onClick={() => setConfirming(true)}><EyeOff size={16} aria-hidden="true" />Aplicar {active.length || ''} {active.length === 1 ? 'tarja' : 'tarjas'} e baixar</button>
    </ToolHeader>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status"><ShieldCheck size={16} aria-hidden="true" />Baixado: {done}</p>}
    {doc && <div className="pdf-redact-body">
      <aside className="pdf-redact-panel" aria-label="Marcar o que ocultar">
        <p className="pdf-panel-hint">Arraste sobre a página para desenhar uma tarja, ou procure abaixo.</p>
        <fieldset className="pdf-detectors"><legend>Procurar automaticamente</legend>
          {DETECTORS.map((detector) => <label key={detector.key} className="pdf-check"><input type="checkbox" checked={kinds.includes(detector.key)} onChange={() => setKinds(kinds.includes(detector.key) ? kinds.filter((kind) => kind !== detector.key) : [...kinds, detector.key])} />{detector.label}</label>)}
          <button type="button" className="admin-tool-button" disabled={Boolean(busy) || !kinds.length} onClick={detect}><Search size={15} aria-hidden="true" />Procurar e marcar</button>
        </fieldset>
        <form className="pdf-redact-search" onSubmit={search}><label>Buscar um texto<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome, número…" /></label><button type="submit" className="admin-tool-button" disabled={Boolean(busy) || !query.trim()}>Marcar</button></form>
        {info && <p className="pdf-panel-info" role="status">{info}</p>}
        {marks.length > 0 && <div className="pdf-mark-list">
          <header><strong>{active.length} de {marks.length} {marks.length === 1 ? 'marca' : 'marcas'} para tarjar</strong><button type="button" className="account-release-link" onClick={() => setMarks([])}>Limpar</button></header>
          {grouped.map(([label, list]) => <section key={label}><h3>{label} <span>{list.length}</span></h3><ul>
            {list.map((mark) => <li key={mark.id}>
              <label className="pdf-check"><input type="checkbox" checked={mark.on} onChange={() => setMarks(marks.map((other) => other.id === mark.id ? { ...other, on: !other.on } : other))} /><span title={mark.text}>{mark.text || 'Área desenhada'}</span></label>
              <button type="button" className="account-release-link" onClick={() => goTo(mark.page)}>p. {mark.page + 1}</button>
              <button type="button" className="payable-icon" title="Tirar a marca" aria-label="Tirar a marca" onClick={() => setMarks(marks.filter((other) => other.id !== mark.id))}><Trash2 size={14} /></button>
            </li>)}
          </ul></section>)}
        </div>}
        <label className="pdf-check pdf-metadata"><input type="checkbox" checked={metadata} onChange={(event) => setMetadata(event.target.checked)} />Apagar também as propriedades do arquivo (autor, título, programa)</label>
      </aside>
      <div ref={viewerRef} className="pdf-redact-viewer">
        {doc.pages.map((page, index) => <RedactPage key={index} doc={doc} index={index} page={page} width={pageWidth} marks={marks.filter((mark) => mark.page === index)}
          onAdd={(rect) => setMarks([...marks, { id: markSerial++, page: index, rects: [rect], text: '', label: 'Áreas desenhadas', kind: 'area', on: true }])}
          onToggle={(id) => setMarks(marks.map((mark) => mark.id === id ? { ...mark, on: !mark.on } : mark))} />)}
      </div>
    </div>}
    {confirming && <PayableModal title="Aplicar as tarjas" onClose={() => setConfirming(false)} footer={<><button type="button" className="admin-tool-button" onClick={() => setConfirming(false)}>Voltar</button><button type="button" className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" onClick={apply}><EyeOff size={16} aria-hidden="true" />Aplicar e baixar</button></>}>
      <p>{active.length === 1 ? 'A tarja apaga' : `As ${active.length} tarjas apagam`} de verdade o que está embaixo: o texto sai do arquivo, as imagens ficam pretas naquela parte e os desenhos somem. Quem receber o PDF não consegue recuperar.</p>
      <p>O PDF original no seu computador continua igual; o tarjado é baixado como um arquivo novo.</p>
    </PayableModal>}
  </section>
}
