import { Sheet } from 'lucide-react'
import ExportMenu from './ExportMenu.jsx'

// Excel of Contas a Pagar and Contas a Receber: the complete spreadsheet (every column, as before) or the summary
// (main columns and a TOTAL line).
const options = [{ key: 'full', label: 'Completo', detail: 'Todas as colunas' }, { key: 'summary', label: 'Resumo', detail: 'Colunas principais e total' }]
export default function ExcelMenu({ disabled = false, onExport, size = 16 }) {
  return <ExportMenu label="Excel" icon={Sheet} options={options} onExport={onExport} disabled={disabled} size={size} />
}
