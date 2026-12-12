import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Eraser, FilePlus2, ImagePlus, MousePointer2, PanelLeft, PenLine, Redo2, RotateCw, Square, Trash2, Type, Undo2, ZoomIn, ZoomOut } from 'lucide-react'
import { call } from '../engine/client.js'
import { applyOp, closeModel, emptyModel, exportBytes, redo, setPlan, undo } from '../edit/editModel.js'
import PageView from '../edit/PageView.jsx'
import SignaturePad from '../edit/SignaturePad.jsx'
import PageGrid from '../PageGrid.jsx'
import { baseName, Busy, ErrorNote, IMAGE_ACCEPT, imageMime, messageOf, openPdf, pagesLabel, peekPersistent, pickFiles, readBytes, saveFile, sizeLabel, ToolHeader, usePersistent } from '../shared.jsx'

// Editar PDF: change the texts of the PDF (a click on a line), write new texts, insert pictures and the signature, cover
// with white, and organize the pages (drag in the side list, turn, remove, insert blank pages or pages of another PDF).
// Ctrl+Z / Ctrl+Y undo and redo. "Baixar PDF" writes the result; the file on the computer is never changed.
const MODES = [
  { key: 'edit', label: 'Editar', Icon: MousePointer2, hint: 'Clique num texto para alterar; clique numa imagem para mover ou redimensionar.' },
  { key: 'text', label: 'Texto', Icon: Type, hint: 'Clique na página onde o texto novo deve começar.' },
  { key: 'whiteout', label: 'Corretivo', Icon: Eraser, hint: 'Arraste sobre o que deve ser coberto de branco.' },
]
const NEW_TEXT = { family: 'sans', bold: false, italic: false, size: 12, color: [0, 0, 0] }
const MODEL = 'pdf.edit.model'
let keySerial = 1
const newKey = (prefix) => `${prefix}-${keySerial++}`

export default function EditTool({ files, onBack, askPassword }) {
  const [model, setModelState] = usePersistent(MODEL, emptyModel)
  const get = useCallback(() => peekPersistent(MODEL), [])
  const set = useCallback((next) => setModelState(next), [setModelState])
  const [started, setStarted] = usePersistent('pdf.edit.started', false)
  const [mode, setMode] = usePersistent('pdf.edit.mode', 'edit')
  const [zoom, setZoom] = usePersistent('pdf.edit.zoom', 0)
  const [current, setCurrent] = useState(0)
  const [sidebar, setSidebar] = useState(() => window.matchMedia('(min-width: 900px)').matches)
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(null), [done, setDone] = useState('')
  const [signing, setSigning] = useState(false)
  const [selectRequest, setSelectRequest] = useState(null)
  const [ocr, setOcr] = useState({})
  const [viewerWidth, setViewerWidth] = useState(800)
  const viewerRef = useRef(null)

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => {
      set({ ...emptyModel(), docs: { main: { key: 'main', id: opened.id, bytes: opened.bytes, password: opened.password, name: opened.name, size: opened.size, pages: opened.info.pages, ops: [] } }, plan: opened.info.pages.map((_, index) => ({ key: `main-${index}`, doc: 'main', index })) })
    }).catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The width the pages have to fit in.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const observer = new ResizeObserver(() => setViewerWidth(viewer.clientWidth))
    observer.observe(viewer)
    return () => observer.disconnect()
  }, [model.plan.length > 0])

  const docs = model.docs
  const main = docs.main
  const pageOf = (item) => docs[item.doc]?.pages[item.index]
  const widest = Math.max(...model.plan.map((item) => pageOf(item)?.width || 595), 1)
  const fit = Math.max(0.3, Math.min(2, (viewerWidth - 40) / widest))
  const scale = zoom || fit

  const op = useCallback((docKey, change) => applyOp(get, set, docKey, change), [get, set])
  const act = useCallback(async (task) => {
    setError('')
    try { return await task() } catch (caught) { setError(messageOf(caught)) }
  }, [])

  // Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z), when no text is being typed.
  useEffect(() => {
    const key = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return
      const target = document.activeElement
      if (/INPUT|TEXTAREA|SELECT/.test(target?.tagName) || target?.isContentEditable) return
      const letter = event.key.toLowerCase()
      if (letter === 'z' && !event.shiftKey) { event.preventDefault(); act(() => undo(get, set)) }
      else if (letter === 'y' || (letter === 'z' && event.shiftKey)) { event.preventDefault(); act(() => redo(get, set)) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [act, get, set])

  // The page in view (the one most in the middle of the viewer): pictures and new pages go there.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const update = () => {
      const middle = viewer.getBoundingClientRect().top + viewer.clientHeight / 2
      let best = 0, distance = Infinity
      viewer.querySelectorAll('.pdf-edit-page').forEach((element) => {
        const box = element.getBoundingClientRect()
        const gap = middle < box.top ? box.top - middle : middle > box.bottom ? middle - box.bottom : 0
        if (gap < distance) { distance = gap; best = Number(element.dataset.position) }
      })
      setCurrent(best)
    }
    viewer.addEventListener('scroll', update, { passive: true })
    update()
    return () => viewer.removeEventListener('scroll', update)
  }, [model.plan.length > 0])
  const goTo = (position) => viewerRef.current?.querySelector(`[data-position="${position}"]`)?.scrollIntoView({ block: 'start', behavior: 'auto' })

  // ---- pictures and signature ---------------------------------------------------------------------------------------
  async function placePicture(picture) {
    const position = Math.min(current, model.plan.length - 1)
    const item = model.plan[position]
    const page = pageOf(item)
    const ready = picture.file ? await call('preparePicture', [await readBytes(picture.file), imageMime(picture.file)]) : picture
    const maxWidth = page.width * (picture.file ? 0.5 : 0.32), maxHeight = page.height * 0.3
    const factor = Math.min(maxWidth / ready.width, maxHeight / ready.height, 1.5)
    const width = ready.width * factor, height = ready.height * factor
    await op(item.doc, { kind: 'addImage', page: item.index, spec: { bytes: ready.bytes, mime: ready.mime, left: (page.width - width) / 2, top: (page.height - height) / 2, width, height } })
    setMode('edit')
    setSelectRequest({ key: item.key, type: 'image', nonce: Date.now() })
  }
  async function insertPicture() {
    const [file] = await pickFiles({ accept: IMAGE_ACCEPT })
    if (file) await act(() => placePicture({ file }))
  }

  // ---- pages --------------------------------------------------------------------------------------------------------
  function rotate(item) { act(() => op(item.doc, { kind: 'rotate', page: item.index, quarters: 1 })) }
  function removePage(item) {
    if (model.plan.length === 1) { setError('O PDF precisa ficar com pelo menos uma página.'); return }
    setPlan(get, set, model.plan.filter((other) => other.key !== item.key))
  }
  async function insertBlank() {
    await act(async () => {
      const reference = pageOf(model.plan[Math.min(current, model.plan.length - 1)]) || { width: 595.28, height: 841.89 }
      const id = await call('create')
      await call('insertBlankPage', [id, 0, reference.width, reference.height])
      const bytes = await call('save', [id])
      const info = await call('info', [id])
      const key = newKey('blank')
      const now = get()
      set({ ...now, docs: { ...now.docs, [key]: { key, id, bytes, password: '', name: 'Página em branco', pages: info.pages, ops: [] } } })
      const plan = [...get().plan]
      plan.splice(current + 1, 0, { key: newKey('page'), doc: key, index: 0 })
      setPlan(get, set, plan)
      setTimeout(() => goTo(current + 1), 50)
    })
  }
  async function insertFromPdf() {
    const [file] = await pickFiles()
    if (!file) return
    setBusy(`Abrindo ${file.name}...`)
    await act(async () => {
      try {
        const opened = await openPdf(file, askPassword)
        const key = newKey('doc')
        const now = get()
        set({ ...now, docs: { ...now.docs, [key]: { key, id: opened.id, bytes: opened.bytes, password: opened.password, name: opened.name, pages: opened.info.pages, ops: [] } } })
        const plan = [...get().plan]
        plan.splice(current + 1, 0, ...opened.info.pages.map((_, index) => ({ key: newKey('page'), doc: key, index })))
        setPlan(get, set, plan)
        setDone(`${pagesLabel(opened.info.pages.length)} de ${opened.name} incluídas depois da página ${current + 1}.`)
      } catch (caught) { if (caught.code !== 'cancelled') throw caught }
    })
    setBusy('')
  }

  // ---- OCR ----------------------------------------------------------------------------------------------------------
  async function recognize(item) {
    setOcr((state) => ({ ...state, [item.key]: { running: true, progress: 0 } }))
    await act(async () => {
      const { recognizePage } = await import('../ocr.js')
      const words = await recognizePage(docs[item.doc].id, item.index, pageOf(item), (progress) => setOcr((state) => ({ ...state, [item.key]: { running: true, progress } })))
      if (!words.length) { setNotice({ text: 'Nenhum texto foi reconhecido nesta página.', kind: 'info' }); return }
      await op(item.doc, { kind: 'textLayer', page: item.index, words })
      setNotice({ text: 'Texto reconhecido: clique numa linha para editar. Confira o resultado, o reconhecimento pode errar letras.', kind: 'info' })
    })
    setOcr((state) => ({ ...state, [item.key]: null }))
  }

  async function download() {
    setBusy('Gravando o PDF...'); setError(''); setDone('')
    try {
      const bytes = await exportBytes(get())
      const name = `${baseName(main.name)} (editado).pdf`
      saveFile(bytes, name)
      setDone(`${name} · ${pagesLabel(model.plan.length)} · ${sizeLabel(bytes.byteLength)}`)
    } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
  }
  function leave() { closeModel(get()); onBack() }

  if (!main) return <section className="pdf-tool"><ToolHeader title="Editar PDF" onBack={leave} />{busy && <Busy label={busy} />}<ErrorNote error={error} /></section>
  const thumbs = model.plan.map((item) => ({ ...item, docId: docs[item.doc].id, page: pageOf(item), version: model.versions[`${item.doc}:${item.index}`] || 0 }))
  const modeInfo = MODES.find((item) => item.key === mode)
  return <section className="pdf-tool pdf-editor">
    <ToolHeader title="Editar PDF" onBack={leave} note={`${main.name} · ${pagesLabel(model.plan.length)}`}>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={download}><Download size={16} aria-hidden="true" />Baixar PDF</button>
    </ToolHeader>
    <div className="pdf-editor-toolbar" role="toolbar" aria-label="Ferramentas de edição">
      <button type="button" className="pdf-bar-button" aria-pressed={sidebar} title="Mostrar as páginas" aria-label="Mostrar as páginas" onClick={() => setSidebar(!sidebar)}><PanelLeft size={17} /></button>
      <span className="pdf-toolbar-divider" aria-hidden="true" />
      {MODES.map(({ key, label, Icon }) => <button key={key} type="button" className="pdf-mode" aria-pressed={mode === key} onClick={() => setMode(key)}><Icon size={16} aria-hidden="true" />{label}</button>)}
      <button type="button" className="pdf-mode" onClick={insertPicture}><ImagePlus size={16} aria-hidden="true" />Imagem</button>
      <button type="button" className="pdf-mode" onClick={() => setSigning(true)}><PenLine size={16} aria-hidden="true" />Assinatura</button>
      <span className="pdf-toolbar-divider" aria-hidden="true" />
      <button type="button" className="pdf-bar-button" title="Desfazer (Ctrl+Z)" aria-label="Desfazer" disabled={!model.undo.length} onClick={() => act(() => undo(get, set))}><Undo2 size={17} /></button>
      <button type="button" className="pdf-bar-button" title="Refazer (Ctrl+Y)" aria-label="Refazer" disabled={!model.redo.length} onClick={() => act(() => redo(get, set))}><Redo2 size={17} /></button>
      <span className="pdf-toolbar-divider" aria-hidden="true" />
      <button type="button" className="pdf-bar-button" title="Diminuir" aria-label="Diminuir o zoom" onClick={() => setZoom(Math.max(0.3, Math.round((scale - 0.15) * 100) / 100))}><ZoomOut size={17} /></button>
      <button type="button" className="pdf-zoom-value" title="Ajustar à largura" onClick={() => setZoom(0)}>{Math.round(scale * 100)}%</button>
      <button type="button" className="pdf-bar-button" title="Aumentar" aria-label="Aumentar o zoom" onClick={() => setZoom(Math.min(3, Math.round((scale + 0.15) * 100) / 100))}><ZoomIn size={17} /></button>
    </div>
    <p className="pdf-mode-hint">{modeInfo.hint}</p>
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {notice && <p className={notice.kind === 'info' ? 'pdf-notice' : 'admin-tool-error pdf-error'} role="status">{notice.text}<button type="button" className="account-release-link" onClick={() => setNotice(null)}>Fechar</button></p>}
    {done && <p className="pdf-done" role="status">{done.startsWith(baseName(main.name)) ? `Baixado: ${done}` : done}</p>}
    <div className={`pdf-editor-body${sidebar ? ' pdf-editor-body--sidebar' : ''}`}>
      {sidebar && <aside className="pdf-editor-pages" aria-label="Páginas">
        <PageGrid items={thumbs} width={112} onReorder={(next) => setPlan(get, set, next.map(({ key, doc, index }) => ({ key, doc, index })))}
          selected={new Set([model.plan[current]?.key])} onSelect={(_, position) => goTo(position)} navigate
          actions={(item) => <>
            <button type="button" className="pdf-thumb-button" title="Girar" aria-label="Girar a página" onClick={() => rotate(item)}><RotateCw size={14} /></button>
            <button type="button" className="pdf-thumb-button pdf-thumb-button--danger" title="Excluir a página" aria-label="Excluir a página" onClick={() => removePage(item)}><Trash2 size={14} /></button>
          </>} />
        <div className="pdf-insert-pages">
          <button type="button" className="admin-tool-button" onClick={insertBlank}><Square size={15} aria-hidden="true" />Página em branco</button>
          <button type="button" className="admin-tool-button" onClick={insertFromPdf}><FilePlus2 size={15} aria-hidden="true" />Páginas de outro PDF</button>
          <small>Entram depois da página {current + 1}.</small>
        </div>
      </aside>}
      <div ref={viewerRef} className="pdf-editor-viewer">
        {model.plan.map((item, position) => <PageView key={item.key} item={item} position={position} docId={docs[item.doc].id} page={pageOf(item)}
          version={model.versions[`${item.doc}:${item.index}`] || 0} scale={scale} mode={mode} newTextStyle={NEW_TEXT}
          onOp={(change) => op(item.doc, change)} onCurrent={() => setCurrent(position)}
          onNotice={(text, kind) => setNotice({ text, kind })} onOcr={recognize} ocrState={ocr[item.key]}
          selectRequest={selectRequest?.key === item.key ? selectRequest : null} />)}
      </div>
    </div>
    {signing && <SignaturePad onClose={() => setSigning(false)} onDone={(picture) => { setSigning(false); act(() => placePicture(picture)) }} />}
  </section>
}
