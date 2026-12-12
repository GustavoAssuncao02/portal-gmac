import { useEffect, useState } from 'react'
import { ScanText } from 'lucide-react'
import { call } from '../engine/client.js'
import { hasOcrLayer, looksScanned } from '../edit/lines.js'
import { baseName, Busy, closeDocs, ErrorNote, messageOf, openPdf, pagesLabel, rangesLabel, saveFile, ToolHeader, usePersistent } from '../shared.jsx'

// Reconhecer texto (OCR): the scanned pages get their text, invisible over the picture, where each word is: the PDF can be
// searched (Ctrl+F) and its text copied, and it looks exactly as before. Pages that already have text are left as they are.
export default function OcrTool({ files, onBack, askPassword }) {
  const [doc, setDoc] = usePersistent('pdf.ocr.doc', null)
  const [started, setStarted] = usePersistent('pdf.ocr.started', false)
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState('')
  const [progress, setProgress] = useState(null)

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then(async (opened) => {
      setBusy('Procurando as páginas digitalizadas...')
      const scanned = []
      for (let index = 0; index < opened.info.pages.length; index++) {
        const objects = await call('pageObjects', [opened.id, index])
        if (looksScanned(objects) && !hasOcrLayer(objects)) scanned.push(index)
      }
      setDoc({ id: opened.id, name: opened.name, pages: opened.info.pages, password: opened.password, scanned })
    }).catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function run() {
    setError(''); setDone('')
    let copy = null
    try {
      const { recognizePage } = await import('../ocr.js')
      copy = await call('open', [await call('save', [doc.id]), doc.password || ''])
      let words = 0
      for (const [position, index] of doc.scanned.entries()) {
        const update = (fraction) => setProgress({ page: index, position, fraction })
        update(0)
        const found = await recognizePage(copy, index, doc.pages[index], update)
        words += await call('addTextLayer', [copy, index, found])
      }
      setProgress(null)
      const bytes = await call('save', [copy])
      const name = `${baseName(doc.name)} (pesquisável).pdf`
      saveFile(bytes, name)
      setDone(`${name} · ${words} palavras reconhecidas em ${pagesLabel(doc.scanned.length)}.`)
    } catch (caught) { setError(messageOf(caught)); setProgress(null) } finally { closeDocs([copy]) }
  }
  function leave() { closeDocs([doc?.id]); onBack() }

  const total = doc?.scanned.length || 0
  return <section className="pdf-tool">
    <ToolHeader title="Reconhecer texto (OCR)" onBack={leave} note={doc ? `${doc.name} · ${pagesLabel(doc.pages.length)}` : ''} />
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    {doc && <div className="pdf-card">
      {total ? <>
        <p>{total === doc.pages.length ? (total === 1 ? 'A página é digitalizada' : `Todas as ${pagesLabel(total)} são digitalizadas`) : `${pagesLabel(total)} digitalizada${total === 1 ? '' : 's'} (${rangesLabel(doc.scanned)}); as outras já têm texto e ficam como estão`}.</p>
        <p className="pdf-panel-hint">O reconhecimento é feito no seu computador, em português. Leva alguns segundos por página.</p>
        {progress ? <div className="pdf-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(((progress.position + progress.fraction) / total) * 100)} aria-label="Reconhecendo o texto">
          <span style={{ width: `${((progress.position + progress.fraction) / total) * 100}%` }} />
          <small>Página {progress.page + 1} ({progress.position + 1} de {total})...</small>
        </div> : <button type="button" className="admin-tool-button admin-tool-button--primary" onClick={run}><ScanText size={16} aria-hidden="true" />Reconhecer e baixar</button>}
      </> : <p className="pdf-notice">Este PDF já tem texto em todas as páginas: não é preciso reconhecer.</p>}
    </div>}
  </section>
}
