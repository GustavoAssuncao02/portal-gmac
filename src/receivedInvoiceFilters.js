import { dateLabel, money } from './payablesApi.js'
import { upper } from './displayCase.js'
import { documentLabel } from './receivedInvoiceLabels.js'
import { foldSearch, searchWords } from './workSearch.js'
import { financeMatcher } from '../server/financeFilterRules.js'
import { fold, listText } from '../server/filterValues.js'
import { shiftMonth, todayBahia } from '../server/payableRules.js'

// The filters of Notas fiscais recebidas: the quick periods of the issue date and what the window "Filtros avançados"
// (server/financeFilterRules.js) reads of each note. The due dates, the payment and the ISS come from the whole file.
export const receivedPeriods = (today = todayBahia()) => {
  const first = `${today.slice(0, 7)}-01`, before = (count) => new Date(Date.parse(today) - count * 86400000).toISOString().slice(0, 10)
  return [['90', 'Últimos 90 dias', before(90), ''], ['month', 'Este mês', first, ''], ['last', 'Mês passado', shiftMonth(first, -1), before(Number(today.slice(8)))], ['all', 'Todo o período', '', '']]
}

// The branches of a company share the first eight digits of the CNPJ: they are one choice.
const companyOf = (document, name) => document.length === 14 ? document.slice(0, 8) : document || fold(name)
export const receivedReads = {
  dateField: 'issue',
  dates: { issue: (row) => row.issuedOn, competence: (row) => row.competence || row.issuedOn, due: (row) => row.due, created: (row) => row.receivedAt ? todayBahia(new Date(row.receivedAt)) : '' },
  cents: (row) => row.valueCents,
  lists: {
    people: (row) => [[companyOf(row.issuerDocument, row.issuerName), upper(row.issuerName)]],
    companies: (row) => [[row.cnpj, documentLabel(row.cnpj)]],
    methods: (row) => row.payments.map((label) => [fold(label), label]),
  },
  flags: { dueInformed: (row) => row.due.length > 0, iss: (row) => row.issRetained },
}

const states = { whole: (row) => row.status === 'authorized' && row.complete, brief: (row) => row.status === 'authorized' && !row.complete, cancelled: (row) => row.status !== 'authorized' }
export const receivedSearchText = (row, kind) => foldSearch([row.issuerName, row.number, row.accessKey, row.issuerDocument, documentLabel(row.issuerDocument), kind, (row.valueCents / 100).toFixed(2).replace('.', ','), money(row.valueCents)].join(' '))
// `textOf`: the text of the note where the search looks.
export function filterReceived(rows, filters, textOf) {
  const matches = financeMatcher(filters, receivedReads), state = states[filters.status], words = searchWords(filters.search)
  return rows.filter((row) => (!state || state(row)) && matches(row) && words.every((word) => textOf(row).includes(word)))
}

// The list shows the issue date; with a period of another date, that one shows below it.
const dateNames = { competence: 'Competência', due: 'Vencimento', created: 'Recebida em' }
export function otherDate(row, { dateField, start, end }) {
  if (!dateNames[dateField] || !start && !end) return ''
  const days = [receivedReads.dates[dateField](row)].flat().filter((day) => day && (!start || day >= start) && (!end || day <= end))
  return days.length ? `${dateNames[dateField]} ${listText(days.map(dateLabel), 2)}` : ''
}
