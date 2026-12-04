import { workNumbers } from '../server/workNumbers.js'

// The numbers of the job below its code, one per line (server/workNumbers.js). `as` keeps the style of the code of each list.
export default function WorkNumbers({ record, order, as: Line = 'small' }) {
  return workNumbers(record, order).map(([label, number]) => <Line className="work-number" key={label}>{label}: {number}</Line>)
}
