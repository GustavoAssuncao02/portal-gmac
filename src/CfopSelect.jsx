// CFOP de entrada (Cadastros > CFOP), always optional. The first digit tells where the supplier is (1 = Bahia, 2 = another
// state, 3 = abroad): with the state of the supplier known, the codes that fit it come first. Any code can be chosen.
const firstDigit = (uf) => !uf ? '' : uf === 'BA' ? '1' : uf === 'EX' ? '3' : '2'
const optionLabel = (row) => row.description ? `${row.name} · ${row.description}` : row.name

export default function CfopSelect({ cfops = [], value, onChange, uf = '', label = 'CFOP', placeholder = 'Sem CFOP', ...props }) {
  const digit = firstDigit(uf), fits = cfops.filter((row) => digit && row.name.startsWith(digit)), others = cfops.filter((row) => !fits.includes(row))
  const options = (rows) => rows.map((row) => <option key={row.id} value={row.name}>{optionLabel(row)}</option>)
  return <select aria-label={label} value={value || ''} onChange={(event) => onChange(event.target.value)} {...props}>
    <option value="">{placeholder}</option>
    {value && !cfops.some((row) => row.name === value) && <option value={value}>{value}</option>}
    {fits.length ? <><optgroup label={`Fornecedor de ${uf === 'EX' ? 'fora do país' : uf}`}>{options(fits)}</optgroup>{others.length > 0 && <optgroup label="Outros">{options(others)}</optgroup>}</> : options(others)}
  </select>
}
