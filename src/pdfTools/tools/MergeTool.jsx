import { useEffect, useState } from 'react'
import { Download, FilePlus2, RotateCw, Trash2, X } from 'lucide-react'
import { call } from '../engine/client.js'
import PageGrid, { SOURCE_COLORS } from '../PageGrid.jsx'
import { baseName, Busy, closeDocs, ErrorNote, IMAGE_ACCEPT, imageMime, isImage, isPdf, messageOf, openPdf, pagesLabel, PDF_ACCEPT, pickFiles, readBytes, saveFile, sizeLabel, ToolHeader, useDropZone, usePersistent } from '../shared.jsx'

// Unir PDF: the files chosen (PDFs and pictures) become one PDF. Every page shows in the final order, numbered; drag to
// change the order, turn or take out a page, add more files. "Baixar PDF unido" writes it.
let nextKey = 1

export default function MergeTool({ files, onBack, askPassword }) {
  const [docs, setDocs] = usePersistent('pdf.merge.docs', [])
  const [items, setItems] = usePersistent('pdf.merge.items', [])
  const [started, setStarted] = usePersistent('pdf.merge.started', false)
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState('')
  const [over, dropProps] = useDropZone((dropped) => add(dropped))

  async function add(chosen) {
    const usable = chosen.filter((file) => isPdf(file) || isImage(file))
    if (usable.length < chosen.length) setError('Alguns arquivos ficaram de fora: o Unir PDF aceita PDFs e imagens (JPG, PNG, WebP).')
    else setError('')
    setDone('')
    for (const [position, file] of usable.entries()) {
      setBusy(usable.length > 1 ? `Abrindo ${position + 1} de ${usable.length}: ${file.name}` : `Abrindo ${file.name}...`)
      try {
        let opened
        if (isPdf(file)) opened = await openPdf(file, askPassword)
        else {
          const id = await call('imagesToPdf', [[{ bytes: await readBytes(file), mime: imageMime(file) }], { page: 'a4', margin: 0 }])
          opened = { id, info: await call('info', [id]), name: file.name, size: file.size }
        }
        const key = `doc${nextKey++}`
        setDocs((current) => {
          const color = SOURCE_COLORS[current.length % SOURCE_COLORS.length]
          return [...current, { key, id: opened.id, name: opened.name, size: opened.size, pages: opened.info.pages, color }]
        })
        setItems((current) => [...current, ...opened.info.pages.map((page, index) => ({ key: `${key}-${index}-${nextKey++}`, doc: key, index, rotate: 0 }))])
      } catch (caught) {
        if (caught.code !== 'cancelled') setError(`${file.name}: ${messageOf(caught)}`)
      }
    }
    setBusy('')
  }
  useEffect(() => {
    if (started) return
    setStarted(true)
    add(files)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const byKey = Object.fromEntries(docs.map((doc) => [doc.key, doc]))
  const shown = items.filter((item) => byKey[item.doc]).map((item) => {
    const doc = byKey[item.doc]
    return { ...item, docId: doc.id, page: doc.pages[item.index], color: doc.color, source: `${baseName(doc.name)} · p. ${item.index + 1}` }
  })

  function removeDoc(key) {
    const doc = byKey[key]
    closeDocs([doc?.id])
    setDocs(docs.filter((item) => item.key !== key))
    setItems(items.filter((item) => item.doc !== key))
  }
  async function download() {
    setBusy('Unindo as páginas...'); setError(''); setDone('')
    let composed = null
    try {
      composed = await call('compose', [items.map((item) => ({ id: byKey[item.doc].id, index: item.index, rotate: item.rotate }))])
      const bytes = await call('save', [composed])
      const name = docs.length === 1 ? `${baseName(docs[0].name)} (organizado).pdf` : `${baseName(docs[0].name)} (unido).pdf`
      saveFile(bytes, name)
      setDone(`${name} · ${pagesLabel(items.length)} · ${sizeLabel(bytes.byteLength)}`)
    } catch (caught) { setError(messageOf(caught)) } finally {
      if (composed) closeDocs([composed])
      setBusy('')
    }
  }
  function leave() { closeDocs(docs.map((doc) => doc.id)); onBack() }

  return <section className={`pdf-tool${over ? ' pdf-tool--drop' : ''}`} {...dropProps}>
    <ToolHeader title="Unir PDF" onBack={leave} note="Arraste as páginas para mudar a ordem. Solte mais arquivos aqui para incluir.">
      <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={async () => add(await pickFiles({ accept: `${PDF_ACCEPT},${IMAGE_ACCEPT}`, multiple: true }))}><FilePlus2 size={16} aria-hidden="true" />Adicionar arquivos</button>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy) || !items.length} onClick={download}><Download size={16} aria-hidden="true" />Baixar PDF unido</button>
    </ToolHeader>
    {docs.length > 0 && <ul className="pdf-file-chips" aria-label="Arquivos">
      {docs.map((doc) => <li key={doc.key} style={{ borderColor: doc.color }}><span className="pdf-chip-dot" style={{ background: doc.color }} aria-hidden="true" /><strong title={doc.name}>{doc.name}</strong><span>{pagesLabel(doc.pages.length)}{doc.size ? ` · ${sizeLabel(doc.size)}` : ''}</span><button type="button" className="payable-icon" title="Tirar este arquivo" aria-label={`Tirar ${doc.name}`} onClick={() => removeDoc(doc.key)}><X size={15} /></button></li>)}
    </ul>}
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    {shown.length > 0 ? <>
      <p className="pdf-summary">{pagesLabel(shown.length)} no PDF final</p>
      <PageGrid items={shown} onReorder={(next) => setItems(next.map(({ key, doc, index, rotate }) => ({ key, doc, index, rotate })))}
        actions={(item) => <>
          <button type="button" className="pdf-thumb-button" title="Girar" aria-label="Girar a página" onClick={() => setItems(items.map((other) => other.key === item.key ? { ...other, rotate: (other.rotate + 1) % 4 } : other))}><RotateCw size={15} /></button>
          <button type="button" className="pdf-thumb-button pdf-thumb-button--danger" title="Tirar a página" aria-label="Tirar a página" onClick={() => setItems(items.filter((other) => other.key !== item.key))}><Trash2 size={15} /></button>
        </>} />
    </> : !busy && <p className="pdf-empty">Nenhuma página. Use “Adicionar arquivos” ou solte PDFs aqui.</p>}
  </section>
}
