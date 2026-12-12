import { lazy, Suspense, useState } from 'react'
import { ArrowLeftRight, Combine, EyeOff, FilePenLine, Hash, Lock, Minimize2, ScanText, Scissors, ShieldCheck, Stamp } from 'lucide-react'
import AdminWorkspace from '../AdminWorkspace.jsx'
import { closeAll } from './engine/client.js'
import { Busy, clearPersistent, IMAGE_ACCEPT, PDF_ACCEPT, pickFiles, useDropZone, usePasswordPrompt, usePersistent } from './shared.jsx'
import '../pdfTools.css'

// Ferramentas PDF (2026-12-10, menu below Configurações): join, split, edit, redact, protect, convert, compress, number,
// watermark and recognize the text of PDFs. Everything runs in the browser (engine/core.js on PDFium): the files never go
// to the server. A click on a tool opens the file picker at once; files can also be dropped on the tool.
const MergeTool = lazy(() => import('./tools/MergeTool.jsx'))
const SplitTool = lazy(() => import('./tools/SplitTool.jsx'))
const EditTool = lazy(() => import('./tools/EditTool.jsx'))
const RedactTool = lazy(() => import('./tools/RedactTool.jsx'))
const ProtectTool = lazy(() => import('./tools/ProtectTool.jsx'))
const ConvertTool = lazy(() => import('./tools/ConvertTool.jsx'))
const CompressTool = lazy(() => import('./tools/CompressTool.jsx'))
const StampTool = lazy(() => import('./tools/StampTool.jsx'))
const OcrTool = lazy(() => import('./tools/OcrTool.jsx'))

export const PDF_TOOLS = [
  { key: 'merge', title: 'Unir PDF', text: 'Junte vários PDFs (e imagens) em um só, na ordem que quiser.', Icon: Combine, accept: `${PDF_ACCEPT},${IMAGE_ACCEPT}`, multiple: true, Tool: MergeTool },
  { key: 'split', title: 'Separar PDF', text: 'Divida em partes ou tire só as páginas que precisa.', Icon: Scissors, accept: PDF_ACCEPT, Tool: SplitTool },
  { key: 'edit', title: 'Editar PDF', text: 'Altere os textos, insira imagens e assinatura, organize as páginas.', Icon: FilePenLine, accept: PDF_ACCEPT, Tool: EditTool },
  { key: 'redact', title: 'Ocultar informações', text: 'Tarja preta definitiva sobre CPF, valores e dados bancários.', Icon: EyeOff, accept: PDF_ACCEPT, Tool: RedactTool },
  { key: 'protect', title: 'Proteger PDF', text: 'Coloque uma senha ou retire a senha que você conhece.', Icon: Lock, accept: PDF_ACCEPT, Tool: ProtectTool },
  { key: 'convert', title: 'Converter arquivos', text: 'Imagens e Word para PDF, PDF para imagens e para Word.', Icon: ArrowLeftRight, accept: null, Tool: ConvertTool },
  { key: 'compress', title: 'Comprimir PDF', text: 'Deixe o arquivo menor para enviar por e-mail.', Icon: Minimize2, accept: PDF_ACCEPT, Tool: CompressTool },
  { key: 'numbers', title: 'Numerar páginas', text: 'Número da página no rodapé ou no topo.', Icon: Hash, accept: PDF_ACCEPT, Tool: StampTool },
  { key: 'watermark', title: "Marca d'água", text: 'CONFIDENCIAL, CÓPIA ou o texto que quiser em todas as páginas.', Icon: Stamp, accept: PDF_ACCEPT, Tool: StampTool },
  { key: 'ocr', title: 'Reconhecer texto (OCR)', text: 'Torna pesquisável o PDF digitalizado: o texto pode ser buscado e copiado.', Icon: ScanText, accept: PDF_ACCEPT, Tool: OcrTool },
]

function ToolCard({ tool, onOpen }) {
  const [over, dropProps] = useDropZone((files) => onOpen(tool, files))
  const { Icon } = tool
  return <button type="button" className={`pdf-tool-card${over ? ' pdf-tool-card--over' : ''}`} onClick={() => onOpen(tool)} {...dropProps}>
    <span className={`pdf-tool-icon pdf-tool-icon--${tool.key}`} aria-hidden="true"><Icon size={24} /></span>
    <strong>{tool.title}</strong>
    <span>{over ? 'Solte o arquivo aqui' : tool.text}</span>
  </button>
}

export default function PdfToolsScreen(props) {
  const [active, setActive] = usePersistent('pdf.active', null)
  const [passwordPrompt, askPassword] = usePasswordPrompt()
  const [opening, setOpening] = useState(false)
  async function open(tool, dropped) {
    // Converter asks first what to convert; the others open the picker right away.
    if (!tool.accept) { clearPersistent(`pdf.${tool.key}.`); setActive({ key: tool.key, files: dropped || [], nonce: Date.now() }); return }
    setOpening(true)
    const files = dropped || await pickFiles({ accept: tool.accept, multiple: Boolean(tool.multiple) })
    setOpening(false)
    if (!files.length) return
    clearPersistent(`pdf.${tool.key}.`)
    setActive({ key: tool.key, files: tool.multiple ? files : files.slice(0, 1), nonce: Date.now() })
  }
  function back() {
    if (active) clearPersistent(`pdf.${active.key}.`)
    closeAll()
    setActive(null)
  }
  const tool = active && PDF_TOOLS.find((item) => item.key === active.key)
  return <AdminWorkspace {...props} title="Ferramentas PDF">
    {tool ? <Suspense fallback={<Busy label="Abrindo a ferramenta..." />}>
      <tool.Tool key={active.nonce} mode={tool.key} files={active.files} onBack={back} askPassword={askPassword} />
    </Suspense> : <section className="pdf-tools-home" aria-label="Ferramentas">
      <p className="pdf-tools-privacy"><ShieldCheck size={17} aria-hidden="true" />Os arquivos são processados no seu computador e não são enviados ao servidor.</p>
      <div className="pdf-tool-grid" aria-busy={opening}>{PDF_TOOLS.map((item) => <ToolCard key={item.key} tool={item} onOpen={open} />)}</div>
    </section>}
    {passwordPrompt}
  </AdminWorkspace>
}
