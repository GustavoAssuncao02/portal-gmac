// Tickets de suporte: the options of the form, shared by the API (validation) and the screen (form, filters, charts).
// The modules are the main areas of the portal, as the menu groups them; "Outro" covers anything else.
export const ticketModules = [
  ['login', 'Login'],
  ['dashboard', 'Dashboard'],
  ['operational', 'Gestão Operacional'],
  ['warehouse', 'Almoxarifado'],
  ['calculator', 'Calculadora'],
  ['registrations', 'Cadastros'],
  ['operation', 'Operação'],
  ['finance', 'Gestão Financeira'],
  ['reports', 'Relatórios'],
  ['settings', 'Configurações'],
  ['fixed-assets', 'Patrimônio'],
  ['operator', 'Painel do operador'],
  ['other', 'Outro'],
]
// The modules that are groups in the menu ask for the screen involved (the sub-module), in the order of the menu.
export const ticketSubmodules = {
  operational: [['machines', 'Máquinas'], ['services', 'Serviços'], ['stages', 'Etapas'], ['material-requests', 'Pedidos de material'], ['productivity', 'Produtividade']],
  warehouse: [['stock', 'Estoque'], ['separated', 'Separado'], ['admin-stock', 'Estoque Administrativo']],
  registrations: [['suppliers', 'Fornecedores'], ['admins', 'Administradores'], ['employees', 'Funcionários'], ['sectors', 'Setores'], ['clients', 'Clientes'], ['requesters', 'Solicitantes'], ['buyers', 'Compradores'], ['banks', 'Bancos'], ['cfops', 'CFOP'], ['pause-reasons', 'Razões de pausas']],
  operation: [['services-in-progress', 'Serviços em andamento'], ['completed-services', 'Serviços concluídos'], ['offers', 'Ofertas e serviços'], ['nestle-quotes', 'Orçamentos Nestlé'], ['planning', 'Planejamento']],
  finance: [['payables', 'Contas a Pagar'], ['receivables', 'Contas a Receber'], ['treasury', 'Tesouraria'], ['cash-flow', 'Fluxo de caixa'], ['batch', 'Baixa em Lote'], ['cards', 'Cartões'], ['bank', 'Conciliação bancária'], ['bi', 'Business Intelligence'], ['dre', 'DRE'], ['dre-adjustments', 'Ajustes da DRE'], ['received-invoices', 'Notas fiscais recebidas'], ['account-groups', 'Grupos de contas'], ['classifications', 'Classificações']],
}
export const ticketUrgencies = [['low', 'Baixo'], ['medium', 'Médio'], ['high', 'Alto']]
export const ticketStatuses = [['open', 'Aberto'], ['closed', 'Fechado']]

// Screens that changed place in the menu: the tickets already open are shown where the screen is now. Pedidos de material
// went to Gestão Operacional (2026-11-13); Estoque, first a module, then in Gestão Operacional, and Estoque Administrativo, a
// module until then, went to Almoxarifado (2026-12-18).
const movedModules = { stock: ['warehouse', 'stock'], 'admin-stock': ['warehouse', 'admin-stock'], 'material-requests': ['operational', 'material-requests'], 'operational/stock': ['warehouse', 'stock'] }
export function ticketPlace(module, submodule) {
  const [group, screen] = movedModules[module] || movedModules[`${module}/${submodule}`] || [module, submodule]
  return screen ? { module: group, submodule: screen } : { module: group }
}

const labelOf = (list, key) => list.find(([value]) => value === key)?.[1] || key
export const moduleLabel = (key) => labelOf(ticketModules, ticketPlace(key).module)
export const submodulesOf = (module) => ticketSubmodules[module] || []
export const submoduleLabel = (module, key) => labelOf(submodulesOf(module), key)
// "Gestão Financeira › Contas a Pagar", or only the module when it has no sub-module.
export function moduleTitle(module, submodule) {
  const place = ticketPlace(module, submodule)
  return place.submodule ? `${moduleLabel(place.module)} › ${submoduleLabel(place.module, place.submodule)}` : moduleLabel(place.module)
}
export const urgencyLabel = (key) => labelOf(ticketUrgencies, key)
export const statusLabel = (key) => labelOf(ticketStatuses, key)

export const TITLE_MAX = 120
export const DESCRIPTION_MAX = 4000
export const RESOLUTION_MAX = 2000
export const COMMENT_MAX = 2000

// Month (YYYY-MM) of a moment in Bahia time, the time the portal shows.
export const bahiaMonth = (at) => new Date(Date.parse(at) - 3 * 3600000).toISOString().slice(0, 7)
export const bahiaDate = (at) => new Date(Date.parse(at) - 3 * 3600000).toISOString().slice(0, 10)

// Whole days between two moments, by the calendar in Bahia time: how long a ticket is (or stayed) open.
export const daysBetween = (from, to) => Math.max(0, Math.round((Date.parse(bahiaDate(to)) - Date.parse(bahiaDate(from))) / 86400000))
export const daysLabel = (days) => days < 1 ? 'Menos de 1 dia' : days === 1 ? '1 dia' : `${days} dias`
export const ticketDays = (ticket, now = new Date().toISOString()) => daysBetween(ticket.createdAt, ticket.status === 'closed' && ticket.closedAt ? ticket.closedAt : now)

// Every month from `first` to `last` (YYYY-MM), both included.
export function monthRange(first, last) {
  const months = []
  let [year, month] = first.split('-').map(Number)
  const [endYear, endMonth] = last.split('-').map(Number)
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`)
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  return months
}
