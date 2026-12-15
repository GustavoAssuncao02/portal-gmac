import { useEffect, useState } from 'react'
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Download, FileArchive, FileImage, FileText, FileType2, ImagePlus, Images, Trash2 } from 'lucide-react'
import { call, closeAll } from '../engine/client.js'
import { hasOcrLayer, looksScanned } from '../edit/lines.js'
import PageGrid from '../PageGrid.jsx'
import { baseName, Busy, clearPersistent, ErrorNote, IMAGE_ACCEPT, imageMime, isDocx, isImage, isPdf, messageOf, openPdf, pagesLabel, parsePages, PDF_ACCEPT, pickFiles, readBytes, saveFile, saveFiles, sizeLabel, ToolHeader, useDropZone, usePersistent } from '../shared.jsx'

// Converter arquivos: Imagens → PDF, PDF → imagens, Word → PDF and PDF → Word. Choosing the kind opens the file picker at
// once; files dropped on the screen pick the kind by themselves (pictures, .docx, PDF).
const KINDS = [
  { key: 'images-pdf', title: 'Imagens para PDF', text: 'JPG, PNG, WebP: uma página por imagem.', Icon: Images, accept: IMAGE_ACCEPT, multiple: true },
  { key: 'pdf-images', title: 'PDF para imagens', text: 'Cada página vira uma imagem PNG ou JPG.', Icon: FileImage, accept: PDF_ACCEPT },
  { key: 'word-pdf', title: 'Word para PDF', text: 'Documento .docx em PDF, com texto selecionável.', Icon: FileType2, accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { key: 'pdf-word', title: 'PDF para Word', text: 'PDF em .docx editável, com parágrafos e imagens.', Icon: FileText, accept: PDF_ACCEPT },
]
const kindOf = (files) => files.every(isImage) ? 'images-pdf' : files.some(isDocx) ? 'word-pdf' : files.some(isPdf) ? 'pdf-images' : null

export default function ConvertTool({ files, onBack, askPassword }) {
  const [kind, setKind] = usePersistent('pdf.convert.kind', () => (files.length ? kindOf(files) : null))
  const [chosen, setChosen] = usePersistent('pdf.convert.files', files)
  const [nonce, setNonce] = usePersistent('pdf.convert.nonce', 1)
  async function choose(item) {
    const picked = await pickFiles({ accept: item.accept, multiple: Boolean(item.multiple) })
    if (!picked.length) return
    setChosen(picked); setKind(item.key); setNonce(nonce + 1)
  }
  const [over, dropProps] = useDropZone((dropped) => { const found = kindOf(dropped); if (found) { setChosen(found === 'images-pdf' ? dropped.filter(isImage) : dropped.slice(0, 1)); setKind(found); setNonce(nonce + 1) } })
  // Back to the choice of conversion: the work of the conversion that was open is dropped.
  const back = () => { clearPersistent('pdf.convert.job.'); closeAll(); setKind(null); setChosen([]) }
  if (!kind || !chosen.length) return <section className={`pdf-tool${over ? ' pdf-tool--drop' : ''}`} {...dropProps}>
    <ToolHeader title="Converter arquivos" onBack={onBack} note="Escolha a conversão. Também é possível arrastar o arquivo para esta área." />
    <div className="pdf-tool-grid pdf-tool-grid--small">{KINDS.map((item) => <button key={item.key} type="button" className="pdf-tool-card" onClick={() => choose(item)}><span className="pdf-tool-icon pdf-tool-icon--convert" aria-hidden="true"><item.Icon size={24} /></span><strong>{item.title}</strong><span>{item.text}</span></button>)}</div>
  </section>
  const props = { key: nonce, files: chosen, onBack: back, askPassword }
  if (kind === 'images-pdf') return <ImagesToPdf {...props} />
  if (kind === 'pdf-images') return <PdfToImages {...props} />
  if (kind === 'word-pdf') return <WordToPdf {...props} />
  return <PdfToWord {...props} />
}

// ---- Imagens para PDF -----------------------------------------------------------------------------------------------
function ImageThumb({ item, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })
  return <li ref={setNodeRef} className={`pdf-thumb pdf-thumb--sortable${isDragging ? ' pdf-thumb--dragging' : ''}`} style={{ transform: CSS.Transform.toString(transform), transition }} {...attributes} {...listeners} aria-label={item.file.name}>
    <div className="pdf-thumb-page pdf-thumb-image"><img src={item.url} alt="" draggable="false" /></div>
    <div className="pdf-thumb-footer"><span className="pdf-thumb-source" title={item.file.name}>{item.file.name}</span></div>
    <div className="pdf-thumb-actions" onPointerDown={(event) => event.stopPropagation()}><button type="button" className="pdf-thumb-button pdf-thumb-button--danger" title="Tirar" aria-label={`Tirar ${item.file.name}`} onClick={onRemove}><Trash2 size={14} /></button></div>
  </li>
}
let imageSerial = 1
function ImagesToPdf({ files, onBack }) {
  const [items, setItems] = usePersistent('pdf.convert.job.images', () => files.filter(isImage).map((file) => ({ key: `i${imageSerial++}`, file, url: URL.createObjectURL(file) })))
  const [options, setOptions] = usePersistent('pdf.convert.job.options', { page: 'a4', orientation: 'auto', margin: 0 })
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState('')
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  async function add() {
    const picked = (await pickFiles({ accept: IMAGE_ACCEPT, multiple: true })).filter(isImage)
    setItems([...items, ...picked.map((file) => ({ key: `i${imageSerial++}`, file, url: URL.createObjectURL(file) }))])
  }
  async function convert() {
    setBusy('Gerando o PDF...'); setError(''); setDone('')
    let id = null
    try {
      const list = []
      for (const item of items) list.push({ bytes: await readBytes(item.file), mime: imageMime(item.file) })
      id = await call('imagesToPdf', [list, options])
      const bytes = await call('save', [id])
      const name = `${items.length === 1 ? baseName(items[0].file.name) : 'Imagens'}.pdf`
      saveFile(bytes, name)
      setDone(`${name} · ${pagesLabel(items.length)} · ${sizeLabel(bytes.byteLength)}`)
    } catch (caught) { setError(`${messageOf(caught)} Imagens HEIC (iPhone) precisam ser salvas como JPG antes.`) } finally { if (id) call('close', [id]).catch(() => {}); setBusy('') }
  }
  const set = (key, value) => setOptions({ ...options, [key]: value })
  return <section className="pdf-tool">
    <ToolHeader title="Imagens para PDF" onBack={onBack} backLabel="Converter" note="Arraste as imagens para mudar a ordem das páginas.">
      <button type="button" className="admin-tool-button" onClick={add}><ImagePlus size={16} aria-hidden="true" />Adicionar imagens</button>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy) || !items.length} onClick={convert}><Download size={16} aria-hidden="true" />Baixar PDF</button>
    </ToolHeader>
    <div className="pdf-options-row">
      <label>Tamanho da página<select value={options.page} onChange={(event) => set('page', event.target.value)}><option value="a4">A4</option><option value="letter">Carta</option><option value="image">Igual à imagem</option></select></label>
      {options.page !== 'image' && <label>Orientação<select value={options.orientation} onChange={(event) => set('orientation', event.target.value)}><option value="auto">Automática</option><option value="portrait">Retrato</option><option value="landscape">Paisagem</option></select></label>}
      <label>Margem<select value={options.margin} onChange={(event) => set('margin', Number(event.target.value))}><option value={0}>Sem margem</option><option value={18}>Pequena</option><option value={42}>Normal</option></select></label>
    </div>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => { if (over && active.id !== over.id) setItems(arrayMove(items, items.findIndex((item) => item.key === active.id), items.findIndex((item) => item.key === over.id))) }}>
      <SortableContext items={items.map((item) => item.key)} strategy={rectSortingStrategy}>
        <ol className="pdf-grid" style={{ '--pdf-thumb-width': '150px' }}>{items.map((item) => <ImageThumb key={item.key} item={item} onRemove={() => { URL.revokeObjectURL(item.url); setItems(items.filter((other) => other.key !== item.key)) }} />)}</ol>
      </SortableContext>
    </DndContext>
    {!items.length && <p className="pdf-empty">Nenhuma imagem. Use “Adicionar imagens”.</p>}
  </section>
}

// ---- PDF para imagens -----------------------------------------------------------------------------------------------
function useOpenedPdf(files, askPassword, onBack, key) {
  const [doc, setDoc] = usePersistent(`pdf.convert.job.${key}.doc`, null)
  const [started, setStarted] = usePersistent(`pdf.convert.job.${key}.started`, false)
  const [busy, setBusy] = useState(''), [error, setError] = useState('')
  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => setDoc({ id: opened.id, name: opened.name, pages: opened.info.pages, password: opened.password }))
      .catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return { doc, setDoc, busy, setBusy, error, setError }
}
function PdfToImages({ files, onBack, askPassword }) {
  const { doc, busy, setBusy, error, setError } = useOpenedPdf(files, askPassword, onBack, 'images')
  const [format, setFormat] = useState('image/png'), [dpi, setDpi] = useState(150), [pages, setPages] = useState('')
  const [done, setDone] = useState('')
  // Each picture on its own, or all in one .zip (2026-12-12: before, more than one always came in a .zip).
  async function convert(zipped = false) {
    setError(''); setDone('')
    let indices
    try { indices = pages.trim() ? parsePages(pages, doc.pages.length) : doc.pages.map((_, index) => index) } catch (caught) { setError(caught.message); return }
    try {
      const extension = format === 'image/png' ? 'png' : 'jpg'
      const outputs = []
      for (const [position, index] of indices.entries()) {
        setBusy(`Gerando a imagem ${position + 1} de ${indices.length}...`)
        const picture = await call('picture', [doc.id, index, { scale: dpi / 72, type: format, quality: 0.9 }])
        outputs.push({ name: `${baseName(doc.name)} - página ${index + 1}.${extension}`, bytes: picture.bytes })
      }
      if (!zipped) setDone(await saveFiles(outputs, format, setBusy))
      else {
        setBusy('Juntando em um .zip...')
        const zip = await call('zip', [outputs])
        const name = `${baseName(doc.name)} (imagens).zip`
        saveFile(zip, name, 'application/zip')
        setDone(`${name} · ${outputs.length} ${outputs.length === 1 ? 'imagem' : 'imagens'}`)
      }
    } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
  }
  return <section className="pdf-tool">
    <ToolHeader title="PDF para imagens" onBack={onBack} backLabel="Converter" note={doc ? `${doc.name} · ${pagesLabel(doc.pages.length)}` : ''}>
      {doc?.pages.length > 1 && <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => convert(true)}><FileArchive size={16} aria-hidden="true" />Em um .zip</button>}
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy) || !doc} onClick={() => convert()}><Download size={16} aria-hidden="true" />Baixar {pages.trim() ? 'as páginas escolhidas' : doc?.pages.length === 1 ? 'a imagem' : 'as imagens'}</button>
    </ToolHeader>
    <div className="pdf-options-row">
      <label>Formato<select value={format} onChange={(event) => setFormat(event.target.value)}><option value="image/png">PNG (melhor para texto)</option><option value="image/jpeg">JPG (menor, para fotos)</option></select></label>
      <label>Qualidade<select value={dpi} onChange={(event) => setDpi(Number(event.target.value))}><option value={96}>Tela (96 dpi)</option><option value={150}>Boa (150 dpi)</option><option value={300}>Alta, para imprimir (300 dpi)</option></select></label>
      <label>Páginas<input value={pages} onChange={(event) => setPages(event.target.value)} placeholder="Todas (ou 1-3, 5)" /></label>
    </div>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    {doc && <PageGrid items={doc.pages.map((page, index) => ({ key: `p${index}`, docId: doc.id, index, page }))} width={130} />}
  </section>
}

// ---- Word para PDF --------------------------------------------------------------------------------------------------
function WordToPdf({ files, onBack }) {
  const [result, setResult] = usePersistent('pdf.convert.job.word.result', null)
  const [started, setStarted] = usePersistent('pdf.convert.job.word.started', false)
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const file = files[0]
  useEffect(() => {
    if (started) return
    setStarted(true)
    if (!isDocx(file)) { setError(/\.doc$/i.test(file.name) ? 'Arquivos .doc (Word 97–2003) não são convertidos aqui: abra no Word e salve como .docx.' : 'Escolha um documento do Word (.docx).'); return }
    ;(async () => {
      try {
        const { wordToPdf } = await import('../convert/wordToPdf.js')
        const built = await wordToPdf(file, setBusy)
        const bytes = await call('save', [built.id])
        const info = await call('info', [built.id])
        const name = `${baseName(file.name)}.pdf`
        saveFile(bytes, name)
        setResult({ id: built.id, pages: info.pages, name, size: bytes.byteLength, bytes })
        if (built.missing.length) setNotice(`Alguns símbolos não existem nas fontes usadas e ficaram de fora: ${built.missing.map((char) => `“${char}”`).join(' ')}.`)
      } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <section className="pdf-tool">
    <ToolHeader title="Word para PDF" onBack={onBack} backLabel="Converter" note={file.name}>
      {result && <button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => saveFile(result.bytes, result.name)}><Download size={16} aria-hidden="true" />Baixar novamente</button>}
    </ToolHeader>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} />
    {result && <p className="pdf-done" role="status">Baixado: {result.name} · {pagesLabel(result.pages.length)} · {sizeLabel(result.size)}. Confira abaixo como ficou.</p>}
    {notice && <p className="pdf-notice">{notice}</p>}
    {result && <PageGrid items={result.pages.map((page, index) => ({ key: `p${index}`, docId: result.id, index, page }))} width={220} />}
  </section>
}

// ---- PDF para Word --------------------------------------------------------------------------------------------------
function PdfToWord({ files, onBack, askPassword }) {
  const { doc, busy, setBusy, error, setError } = useOpenedPdf(files, askPassword, onBack, 'word')
  const [scanned, setScanned] = usePersistent('pdf.convert.job.word.scanned', null)
  const [result, setResult] = usePersistent('pdf.convert.job.word.blob', null)
  useEffect(() => {
    if (!doc || scanned) return
    setScanned([])
    ;(async () => {
      try {
        setBusy('Lendo o PDF...')
        const found = []
        for (let index = 0; index < doc.pages.length; index++) {
          const objects = await call('pageObjects', [doc.id, index])
          if (looksScanned(objects) && !hasOcrLayer(objects)) found.push(index)
        }
        setScanned(found)
        if (!found.length) await convert()
      } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc])
  async function convert(withOcr = false) {
    setError('')
    try {
      if (withOcr) {
        const { recognizePage } = await import('../ocr.js')
        for (const [position, index] of scanned.entries()) {
          const label = `Reconhecendo o texto da página ${index + 1} (${position + 1} de ${scanned.length})`
          setBusy(`${label}...`)
          const words = await recognizePage(doc.id, index, doc.pages[index], (progress) => setBusy(`${label}: ${Math.round(progress * 100)}%`))
          await call('addTextLayer', [doc.id, index, words])
        }
      }
      const { pdfToWord } = await import('../convert/pdfToWord.js')
      const blob = await pdfToWord(doc.id, doc.pages, setBusy)
      const name = `${baseName(doc.name)}.docx`
      saveFile(blob, name)
      setResult({ blob, name })
      setScanned([])
    } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
  }
  return <section className="pdf-tool">
    <ToolHeader title="PDF para Word" onBack={onBack} backLabel="Converter" note={doc ? `${doc.name} · ${pagesLabel(doc.pages.length)}` : ''}>
      {result && <button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => saveFile(result.blob, result.name)}><Download size={16} aria-hidden="true" />Baixar novamente</button>}
    </ToolHeader>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {result && <p className="pdf-done" role="status">Baixado: {result.name} · {sizeLabel(result.blob.size)}. Textos e imagens ficam editáveis no Word; tabelas e colunas podem precisar de ajuste.</p>}
    {scanned?.length > 0 && !busy && <div className="pdf-card">
      <p>{scanned.length === doc.pages.length ? 'Este PDF é digitalizado (as páginas são imagens).' : `${pagesLabel(scanned.length)} deste PDF ${scanned.length === 1 ? 'é imagem' : 'são imagens'}.`} Para o texto ficar editável no Word, ele precisa ser reconhecido antes.</p>
      <div className="pdf-card-actions">
        <button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => convert(true)}>Reconhecer o texto e converter</button>
        <button type="button" className="admin-tool-button" onClick={() => convert(false)}>Converter sem reconhecer</button>
      </div>
    </div>}
    {doc && <PageGrid items={doc.pages.map((page, index) => ({ key: `p${index}`, docId: doc.id, index, page }))} width={130} />}
  </section>
}
