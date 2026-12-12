import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { call } from '../engine/client.js'
import { baseName, Busy, closeDocs, ErrorNote, messageOf, openPdf, PageCanvas, pagesLabel, saveFile, ToolHeader, usePersistent } from '../shared.jsx'

// Numerar páginas and Marca d'água: the options with a preview on the first page (drawn by the screen, instant), then
// the engine writes it on every page.
const POSITIONS = [['top-left', 'Topo, à esquerda'], ['top-center', 'Topo, no centro'], ['top-right', 'Topo, à direita'], ['bottom-left', 'Rodapé, à esquerda'], ['bottom-center', 'Rodapé, no centro'], ['bottom-right', 'Rodapé, à direita']]
const FORMATS = [['{n}', '1'], ['Página {n}', 'Página 1'], ['Página {n} de {total}', 'Página 1 de 10'], ['{n}/{total}', '1/10'], ['- {n} -', '- 1 -']]
const COLORS = [['Vermelho', [200, 30, 30]], ['Cinza', [110, 110, 110]], ['Azul', [12, 76, 145]], ['Preto', [20, 20, 20]]]
const css = (color) => `rgb(${color.join(',')})`
// The watermark's size, by the engine's rule (core.js watermark): 70% of the longest line through the page's middle in its
// direction. Arial has the widths of the PDF's Helvetica.
let measurer = null
function watermarkSize(text, angle, page) {
  measurer ||= document.createElement('canvas').getContext('2d')
  measurer.font = 'bold 100px Arial, "GMAC PDF Sans", sans-serif'
  const unitWidth = Math.max(0.1, measurer.measureText(text).width / 100)
  const radians = (angle * Math.PI) / 180
  const reach = Math.min(page.width / Math.max(Math.abs(Math.cos(radians)), 1e-6), page.height / Math.max(Math.abs(Math.sin(radians)), 1e-6))
  return Math.max(12, Math.min(160, (reach * 0.7) / unitWidth))
}

export default function StampTool({ mode, files, onBack, askPassword }) {
  const numbers = mode === 'numbers'
  const [doc, setDoc] = usePersistent(`pdf.${mode}.doc`, null)
  const [started, setStarted] = usePersistent(`pdf.${mode}.started`, false)
  const [options, setOptions] = usePersistent(`pdf.${mode}.options`, numbers
    ? { position: 'bottom-center', format: 'Página {n} de {total}', from: 1, start: 1, size: 10 }
    : { text: 'CONFIDENCIAL', opacity: 0.18, angle: 45, color: COLORS[0][1], bold: true })
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState('')
  const set = (key, value) => setOptions({ ...options, [key]: value })

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => setDoc({ id: opened.id, name: opened.name, pages: opened.info.pages, password: opened.password }))
      .catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const count = doc?.pages.length || 0
  async function apply() {
    if (!numbers && !options.text.trim()) { setError('Escreva o texto da marca d’água.'); return }
    setBusy(numbers ? 'Numerando as páginas...' : 'Aplicando a marca d’água...'); setError(''); setDone('')
    let copy = null
    try {
      copy = await call('open', [await call('save', [doc.id]), doc.password || ''])
      if (numbers) await call('pageNumbers', [copy, { format: options.format, position: options.position, size: Number(options.size) || 10, from: Math.max(0, Math.min(count - 1, Number(options.from) - 1)), start: Number(options.start) || 1 }])
      else await call('watermark', [copy, { text: options.text.trim(), opacity: options.opacity, angle: options.angle, color: options.color, bold: options.bold }])
      const bytes = await call('save', [copy])
      const name = `${baseName(doc.name)} (${numbers ? 'numerado' : 'marca d’água'}).pdf`
      saveFile(bytes, name)
      setDone(name)
    } catch (caught) { setError(messageOf(caught)) } finally { closeDocs([copy]); setBusy('') }
  }
  function leave() { closeDocs([doc?.id]); onBack() }

  // The preview: the first page that gets the stamp, with it drawn on top by the screen.
  const previewIndex = numbers ? Math.max(0, Math.min(count - 1, Number(options.from) - 1 || 0)) : 0
  const page = doc?.pages[previewIndex]
  const width = 360
  const scale = page ? width / page.width : 1
  const label = numbers ? options.format.replace('{n}', String(Number(options.start) || 1)).replace('{total}', String((Number(options.start) || 1) + count - 1 - previewIndex)) : options.text
  const [vertical, horizontal] = options.position?.split('-') || []
  return <section className="pdf-tool">
    <ToolHeader title={numbers ? 'Numerar páginas' : 'Marca d’água'} onBack={leave} note={doc ? `${doc.name} · ${pagesLabel(count)}` : ''}>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy) || !doc} onClick={apply}><Download size={16} aria-hidden="true" />Aplicar e baixar</button>
    </ToolHeader>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    {doc && <div className="pdf-stamp">
      <div className="pdf-card pdf-stamp-options">
        {numbers ? <>
          <fieldset><legend>Posição</legend><div className="pdf-position-grid">{POSITIONS.map(([key, text]) => <button key={key} type="button" aria-pressed={options.position === key} title={text} aria-label={text} onClick={() => set('position', key)}><span className={`pdf-position-dot pdf-position-dot--${key}`} aria-hidden="true" /></button>)}</div></fieldset>
          <label>Formato<select value={options.format} onChange={(event) => set('format', event.target.value)}>{FORMATS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
          <div className="pdf-field-row">
            <label>Começar na página<input type="number" min="1" max={count} value={options.from} onChange={(event) => set('from', event.target.value)} /></label>
            <label>Primeiro número<input type="number" min="0" value={options.start} onChange={(event) => set('start', event.target.value)} /></label>
            <label>Tamanho<input type="number" min="6" max="36" value={options.size} onChange={(event) => set('size', event.target.value)} /></label>
          </div>
        </> : <>
          <label>Texto<input value={options.text} maxLength={60} onChange={(event) => set('text', event.target.value)} /></label>
          <label>Transparência<input type="range" min="0.05" max="0.6" step="0.01" value={options.opacity} onChange={(event) => set('opacity', Number(event.target.value))} /></label>
          <fieldset><legend>Direção</legend><div className="pdf-segmented">{[[45, 'Diagonal'], [0, 'Horizontal']].map(([value, text]) => <button key={value} type="button" aria-pressed={options.angle === value} onClick={() => set('angle', value)}>{text}</button>)}</div></fieldset>
          <fieldset><legend>Cor</legend><div className="pdf-segmented">{COLORS.map(([text, color]) => <button key={text} type="button" aria-pressed={options.color.join() === color.join()} onClick={() => set('color', color)}><span className="pdf-color-dot" style={{ background: css(color) }} aria-hidden="true" />{text}</button>)}</div></fieldset>
        </>}
      </div>
      <figure className="pdf-stamp-preview" aria-label="Prévia">
        <div className="pdf-stamp-page" style={{ width, height: page.height * scale }}>
          <PageCanvas docId={doc.id} index={previewIndex} page={page} width={width} alt={`Página ${previewIndex + 1}`} />
          {numbers
            ? <span className="pdf-stamp-number" style={{ fontSize: (Number(options.size) || 10) * scale, [vertical === 'top' ? 'top' : 'bottom']: 28 * scale, ...(horizontal === 'left' ? { left: 28 * scale } : horizontal === 'right' ? { right: 28 * scale } : { left: '50%', transform: 'translateX(-50%)' }) }}>{label}</span>
            : <span className="pdf-stamp-watermark" style={{ color: css(options.color), opacity: options.opacity, transform: `translate(-50%, -50%) rotate(${-options.angle}deg)`, fontSize: watermarkSize(options.text, options.angle, page) * scale }}>{options.text}</span>}
        </div>
        <figcaption>Prévia da página {previewIndex + 1}</figcaption>
      </figure>
    </div>}
  </section>
}
