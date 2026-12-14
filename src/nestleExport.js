import { downloadBlob } from './payablesApi.js'

// Orçamentos Nestlé › Exportar: the rows on the screen, in its order, in Excel, PDF or PNG. The picture is the same PDF drawn
// here, in the browser, by the engine of Ferramentas PDF: the server does not draw images, and the two files are alike.
const NAME = 'Pedidos de orçamento - Nestlé'
const PICTURE_WIDTH = 3840

async function sheetFile(body) {
  const response = await fetch('/api/nestle-quotes/export', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível baixar o arquivo.')
  return response.blob()
}

// Returns what to tell the person ('' when the download speaks for itself). `filters`: the text printed on top of the sheet.
export async function exportNestleSheet(kind, { ids, filters }) {
  const blob = await sheetFile({ ids, filters, format: kind === 'excel' ? 'xlsx' : 'pdf', picture: kind === 'png' })
  if (kind !== 'png') { downloadBlob(blob, `${NAME}.${kind === 'excel' ? 'xlsx' : 'pdf'}`); return '' }
  const [{ call }, { saveFiles }] = await Promise.all([import('./pdfTools/engine/client.js'), import('./pdfTools/shared.jsx')])
  const id = await call('open', [new Uint8Array(await blob.arrayBuffer()), ''])
  try {
    const { pages } = await call('info', [id])
    const files = []
    for (const [index, page] of pages.entries()) {
      const { bytes } = await call('picture', [id, index, { scale: PICTURE_WIDTH / page.width, type: 'image/png' }])
      files.push({ bytes, name: pages.length > 1 ? `${NAME} - página ${index + 1}.png` : `${NAME}.png` })
    }
    const done = await saveFiles(files, 'image/png')
    return files.length > 1 ? `Imagens baixadas: ${done}` : ''
  } finally { call('close', [id]).catch(() => {}) }
}
