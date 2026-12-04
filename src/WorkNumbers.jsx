import { workNumbers } from '../server/workNumbers.js'

// The numbers of the job below its code, one per line (server/workNumbers.js). `as` keeps the style of the code of each list;
// `invoices` adds the notes of the billing (NFS-e, NF-e, nota de retorno), only on the office panels.
export default function WorkNumbers({ record, order, invoices = false, as: Line = 'small' }) {
  return workNumbers(record, order, { invoices }).map(([label, number]) => <Line className="work-number" key={label}>{label}: {number}</Line>)
}
