import { useEffect, useMemo, useState } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import { Download, FileArchive, Scissors } from 'lucide-react'
import { call } from '../engine/client.js'
import PageGrid, { SOURCE_COLORS } from '../PageGrid.jsx'
import { baseName, Busy, closeDocs, ErrorNote, messageOf, openPdf, pagesLabel, parsePages, rangesLabel, saveFile, saveFiles, ToolHeader, usePersistent } from '../shared.jsx'

// Separar PDF. The pages can be dragged to another place first, in both modes (2026-12-11): the numbers, the parts and
// the files follow the order on the screen; a page moved shows the page it was ("p. 7"). "Dividir em partes": a click on
// the scissors between two pages cuts there (or "a cada N páginas", or the intervals typed); a page dragged goes into the
// part where it is dropped, the other parts keep their pages; each part is downloaded on its own, or all with one click
// (each in its PDF, 2026-12-12; in one .zip for who prefers it).
// "Extrair páginas": the pages marked (click, or typed as 1-3, 5) become one PDF, in the order on the screen, or one PDF
// per page.
const sequence = (count) => Array.from({ length: count }, (_, index) => index)

export default function SplitTool({ files, onBack, askPassword }) {
  const [doc, setDoc] = usePersistent('pdf.split.doc', null)
  const [mode, setMode] = usePersistent('pdf.split.mode', 'parts')
  const [savedOrder, setOrder] = usePersistent('pdf.split.order', [])
  const [cuts, setCuts] = usePersistent('pdf.split.cuts', [])
  const [picked, setPicked] = usePersistent('pdf.split.picked', [])
  const [started, setStarted] = usePersistent('pdf.split.started', false)
  const [every, setEvery] = useState(''), [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState('')

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => {
      setDoc({ id: opened.id, name: opened.name, pages: opened.info.pages })
      setOrder(sequence(opened.info.pages.length))
      // A PDF of two pages or more starts cut in the middle: the most common "separar em dois".
      if (opened.info.pages.length > 1) setCuts([Math.ceil(opened.info.pages.length / 2) - 1])
    }).catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const count = doc?.pages.length || 0
  // The order on the screen: page indices (a tool opened before the order existed starts as it is).
  const order = savedOrder.length === count ? savedOrder : sequence(count)
  const reordered = order.some((index, position) => index !== position)
  // The parts: [[first, last], …] (positions on the screen, 0-based), from the cuts.
  const parts = useMemo(() => {
    const sorted = [...new Set(cuts)].filter((cut) => cut >= 0 && cut < count - 1).sort((a, b) => a - b)
    const list = []
    let start = 0
    for (const cut of sorted) { list.push([start, cut]); start = cut + 1 }
    if (count) list.push([start, count - 1])
    return list
  }, [cuts, count])
  const partOf = (position) => parts.findIndex(([first, last]) => position >= first && position <= last)
  const pickedSet = useMemo(() => new Set(picked), [picked])
  const items = doc ? order.map((index, position) => ({
    key: `p${index}`, docId: doc.id, index, page: doc.pages[index],
    color: mode === 'parts' ? SOURCE_COLORS[partOf(position) % SOURCE_COLORS.length] : undefined,
    source: index !== position ? `p. ${index + 1}` : undefined,
  })) : []

  // A page dragged: it goes into the part of the page it was dropped on; the other parts keep their pages (a part left
  // empty is gone). The cuts are where two pages next to each other are in different parts.
  function reorder(next, from, to) {
    const labels = items.map((_, position) => partOf(position))
    const moved = arrayMove(labels, from, to)
    moved[to] = labels[to]
    setOrder(next.map((item) => item.index))
    setCuts(moved.slice(0, -1).flatMap((label, position) => label !== moved[position + 1] ? [position] : []))
  }

  function applyEvery() {
    const size = Number(every)
    if (!Number.isInteger(size) || size < 1) { setError('Informe de quantas em quantas páginas dividir.'); return }
    setError('')
    setCuts(Array.from({ length: Math.ceil(count / size) - 1 }, (_, position) => (position + 1) * size - 1))
  }
  function applyTyped() {
    try {
      if (mode === 'parts') {
        // "1-3, 4-8": each interval a part (they must follow each other), by the numbers on the screen.
        const ranges = typed.split(/[,;]+/).map((part) => part.trim()).filter(Boolean).map((part) => parsePages(part, count))
        setCuts(ranges.slice(0, -1).map((range) => Math.max(...range)))
      } else setPicked(parsePages(typed, count).map((position) => order[position]))
      setError('')
    } catch (caught) { setError(caught.message) }
  }
  // The pages at these positions on the screen, as a new PDF.
  async function build(positions) {
    const id = await call('compose', [positions.map((position) => ({ id: doc.id, index: order[position] }))])
    try { return await call('save', [id]) } finally { closeDocs([id]) }
  }
  const range = (first, last) => Array.from({ length: last - first + 1 }, (_, offset) => first + offset)
  const partName = (first, last) => `${baseName(doc.name)} (${first === last ? `página ${first + 1}` : `páginas ${first + 1}-${last + 1}`}).pdf`
  async function run(task) {
    setBusy('Gerando...'); setError(''); setDone('')
    try { setDone(await task()) } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
  }
  const downloadPart = ([first, last]) => run(async () => { const name = partName(first, last); saveFile(await build(range(first, last)), name); return name })
  const downloadAll = (list, zipped = false) => run(async () => {
    const outputs = []
    for (const [position, [first, last]] of list.entries()) {
      setBusy(`Gerando ${position + 1} de ${list.length}...`)
      outputs.push({ name: partName(first, last), bytes: await build(range(first, last)) })
    }
    if (!zipped) return saveFiles(outputs, 'application/pdf', setBusy)
    const zip = await call('zip', [outputs])
    const name = `${baseName(doc.name)} (separado).zip`
    saveFile(zip, name, 'application/zip')
    return `${name} · ${outputs.length} arquivos`
  })
  // The pages marked, in the order on the screen (positions).
  const marked = order.flatMap((index, position) => pickedSet.has(index) ? [position] : [])
  const downloadPicked = () => run(async () => { const name = `${baseName(doc.name)} (páginas ${rangesLabel(marked)}).pdf`; saveFile(await build(marked), name); return name })

  function leave() { closeDocs([doc?.id]); onBack() }
  return <section className="pdf-tool">
    <ToolHeader title="Separar PDF" onBack={leave} note={doc ? `${doc.name} · ${pagesLabel(count)}` : ''}>
      {mode === 'parts' && parts.length > 1 && <>
        <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => downloadAll(parts, true)}><FileArchive size={16} aria-hidden="true" />Em um .zip</button>
        <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={() => downloadAll(parts)}><Download size={16} aria-hidden="true" />Baixar as {parts.length} partes</button>
      </>}
      {mode === 'pick' && marked.length > 0 && <>
        {marked.length > 1 && <>
          <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => downloadAll(marked.map((position) => [position, position]), true)}><FileArchive size={16} aria-hidden="true" />Por página, em .zip</button>
          <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => downloadAll(marked.map((position) => [position, position]))}><Download size={16} aria-hidden="true" />Um PDF por página</button>
        </>}
        <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={downloadPicked}><Download size={16} aria-hidden="true" />Baixar {pagesLabel(marked.length)} em um PDF</button>
      </>}
    </ToolHeader>
    {doc && <>
      <div className="pdf-split-modes" role="tablist" aria-label="Como separar">
        <button type="button" role="tab" aria-selected={mode === 'parts'} onClick={() => { setMode('parts'); setTyped('') }}>Dividir em partes</button>
        <button type="button" role="tab" aria-selected={mode === 'pick'} onClick={() => { setMode('pick'); setTyped('') }}>Extrair páginas</button>
      </div>
      <div className="pdf-split-options">
        {mode === 'parts' ? <>
          <p>Arraste as páginas para mudar a ordem. Clique na tesoura entre duas páginas para cortar ali.</p>
          <form className="pdf-inline-form" onSubmit={(event) => { event.preventDefault(); applyEvery() }}><label>A cada<input type="number" min="1" max={count} value={every} onChange={(event) => setEvery(event.target.value)} aria-label="Dividir a cada quantas páginas" /></label><span>páginas</span><button type="submit" className="admin-tool-button">Dividir</button></form>
          <form className="pdf-inline-form" onSubmit={(event) => { event.preventDefault(); applyTyped() }}><label>Intervalos<input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="1-3, 4-8, 9-" /></label><button type="submit" className="admin-tool-button">Aplicar</button></form>
          {cuts.length > 0 && <button type="button" className="account-release-link" onClick={() => setCuts([])}>Tirar os cortes</button>}
        </> : <>
          <p>Clique nas páginas para marcar. Arraste para mudar a ordem.</p>
          <form className="pdf-inline-form" onSubmit={(event) => { event.preventDefault(); applyTyped() }}><label>Páginas<input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="1, 3, 5-7" /></label><button type="submit" className="admin-tool-button">Marcar</button></form>
          <button type="button" className="account-release-link" onClick={() => setPicked(order)}>Marcar todas</button>
          {picked.length > 0 && <button type="button" className="account-release-link" onClick={() => setPicked([])}>Desmarcar</button>}
        </>}
        {reordered && <button type="button" className="account-release-link" onClick={() => setOrder(sequence(count))}>Voltar à ordem original</button>}
      </div>
      {mode === 'parts' && <ol className="pdf-parts" aria-label="Partes">
        {parts.map(([first, last], position) => <li key={`${first}-${last}`} style={{ borderColor: SOURCE_COLORS[position % SOURCE_COLORS.length] }}>
          <strong>Parte {position + 1}</strong><span>{first === last ? `página ${first + 1}` : `páginas ${first + 1} a ${last + 1}`} · {pagesLabel(last - first + 1)}</span>
          <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => downloadPart([first, last])}><Download size={15} aria-hidden="true" />Baixar</button>
        </li>)}
      </ol>}
    </>}
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    {doc && (mode === 'parts'
      ? <PageGrid items={items} width={130} onReorder={reorder} between={(position) => <button type="button" className={`pdf-cut${cuts.includes(position) ? ' pdf-cut--on' : ''}`} aria-pressed={cuts.includes(position)} title={cuts.includes(position) ? 'Tirar o corte' : 'Cortar aqui'} aria-label={`${cuts.includes(position) ? 'Tirar o corte' : 'Cortar'} entre as páginas ${position + 1} e ${position + 2}`} onClick={() => setCuts(cuts.includes(position) ? cuts.filter((cut) => cut !== position) : [...cuts, position])}><Scissors size={16} aria-hidden="true" /></button>} />
      : <PageGrid items={items} width={130} onReorder={(next) => setOrder(next.map((item) => item.index))} selected={new Set(items.filter((item) => pickedSet.has(item.index)).map((item) => item.key))} onSelect={(item) => setPicked(pickedSet.has(item.index) ? picked.filter((index) => index !== item.index) : [...picked, item.index])} />)}
  </section>
}
