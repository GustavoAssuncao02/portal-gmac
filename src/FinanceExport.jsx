import { useState } from 'react'
import AccountsExportMenu from './AccountsExportMenu.jsx'
import { downloadBlob, fileNameOf } from './payablesApi.js'

// The "Exportar" of Tesouraria, Fluxo de caixa, Business Intelligence, Classificações and Grupos de contas: the same options of
// Contas a Pagar, always with everything the filter found. `build(variant)`: the report of the screen (src/financeReports.js).
export default function FinanceExport({ build, disabled = false, onError }) {
  const [busy, setBusy] = useState(false)
  async function download(format, variant) {
    setBusy(true); onError('')
    try {
      const response = await fetch('/api/finance-export', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/vnd.gmac.finance-list+json' }, body: JSON.stringify({ ...build(format === 'pdf' ? 'pdf' : variant), format, variant }) })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível gerar o arquivo.')
      downloadBlob(await response.blob(), fileNameOf(response))
    } catch (caught) { onError(caught.message) } finally { setBusy(false) }
  }
  return <AccountsExportMenu disabled={disabled || busy} onExport={download} />
}
