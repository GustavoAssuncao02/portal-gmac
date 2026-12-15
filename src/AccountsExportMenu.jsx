import ExportMenu from './ExportMenu.jsx'

// Exportar of Contas a Pagar and Contas a Receber: the PDF, the complete spreadsheet (every column, as before) or the
// summary (main columns and a TOTAL line). `onExport(format, variant)`: ('pdf') or ('xlsx', 'full' | 'summary').
const options = [{ key: 'pdf', label: 'PDF', format: 'pdf' }, { key: 'full', label: 'Excel completo', detail: 'Todas as colunas', format: 'excel' }, { key: 'summary', label: 'Excel resumo', detail: 'Colunas principais e total', format: 'excel' }]
export default function AccountsExportMenu({ disabled = false, onExport, size = 16 }) {
  return <ExportMenu options={options} onExport={(key) => key === 'pdf' ? onExport('pdf') : onExport('xlsx', key)} disabled={disabled} size={size} />
}
