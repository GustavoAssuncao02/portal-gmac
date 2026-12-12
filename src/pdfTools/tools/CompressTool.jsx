import { useEffect, useState } from 'react'
import { Minimize2 } from 'lucide-react'
import { call } from '../engine/client.js'
import { baseName, Busy, closeDocs, ErrorNote, messageOf, openPdf, pagesLabel, saveFile, sizeLabel, ToolHeader, usePersistent } from '../shared.jsx'

// Comprimir PDF: the pictures bigger than they need to be for their size on the page are made smaller and saved again as
// JPEG (most of the weight of a PDF is its pictures: scans, photos). Text and drawings stay sharp, as they are.
const LEVELS = [
  { key: 'light', label: 'Leve', text: 'Quase sem perda de qualidade.', dpi: 200, quality: 0.85 },
  { key: 'medium', label: 'Recomendada', text: 'Boa para enviar por e-mail e imprimir.', dpi: 150, quality: 0.72 },
  { key: 'strong', label: 'Forte', text: 'Menor arquivo; imagens mais simples.', dpi: 96, quality: 0.6 },
]

export default function CompressTool({ files, onBack, askPassword }) {
  const [doc, setDoc] = usePersistent('pdf.compress.doc', null)
  const [started, setStarted] = usePersistent('pdf.compress.started', false)
  const [level, setLevel] = useState('medium')
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [result, setResult] = useState(null)

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => setDoc({ id: opened.id, name: opened.name, size: opened.size, pages: opened.info.pages.length, password: opened.password }))
      .catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function compress() {
    const chosen = LEVELS.find((item) => item.key === level)
    setBusy('Comprimindo as imagens...'); setError(''); setResult(null)
    let copy = null
    try {
      copy = await call('open', [await call('save', [doc.id]), doc.password || ''])
      const changed = await call('compressImages', [copy, { dpi: chosen.dpi, quality: chosen.quality }])
      const bytes = await call('save', [copy])
      if (!changed || bytes.byteLength >= doc.size * 0.97) { setResult({ same: true, changed }); return }
      const name = `${baseName(doc.name)} (comprimido).pdf`
      saveFile(bytes, name)
      setResult({ name, size: bytes.byteLength, changed })
    } catch (caught) { setError(messageOf(caught)) } finally { closeDocs([copy]); setBusy('') }
  }
  function leave() { closeDocs([doc?.id]); onBack() }

  return <section className="pdf-tool">
    <ToolHeader title="Comprimir PDF" onBack={leave} note={doc ? `${doc.name} · ${pagesLabel(doc.pages)} · ${sizeLabel(doc.size)}` : ''} />
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {doc && <div className="pdf-card">
      <fieldset className="pdf-choice-list"><legend>Compressão</legend>
        {LEVELS.map((item) => <label key={item.key} className={`pdf-choice${level === item.key ? ' pdf-choice--on' : ''}`}><input type="radio" name="pdf-compress-level" checked={level === item.key} onChange={() => setLevel(item.key)} /><strong>{item.label}</strong><span>{item.text}</span></label>)}
      </fieldset>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={compress}><Minimize2 size={16} aria-hidden="true" />Comprimir e baixar</button>
      {result && (result.same
        ? <p className="pdf-notice" role="status">Este PDF já está otimizado: {result.changed ? 'a compressão não deixaria o arquivo menor' : 'não há imagens grandes para reduzir'}. Nada foi baixado.</p>
        : <p className="pdf-done" role="status">Baixado: {result.name} · de {sizeLabel(doc.size)} para <strong>{sizeLabel(result.size)}</strong> ({Math.round((1 - result.size / doc.size) * 100)}% menor).</p>)}
    </div>}
  </section>
}
