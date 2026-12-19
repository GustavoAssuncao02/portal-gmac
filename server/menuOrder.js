// O menu lateral em ordem (2026-12-04): Início is always first and never moves; the rest goes in the order each person
// chose in Configurações › Menu lateral, the items of the menu and also the screens inside each group. The default is the
// order the menu always had. Shared by the server (what is saved) and the screens (the menu and the settings).
export const MENU_GROUPS = {
  operational: { label: 'Gestão Operacional', pages: ['Máquinas', 'Serviços', 'Etapas', 'Pedidos', 'Produtividade'] },
  // Almoxarifado (2026-12-18): the two stocks, until then Estoque in Gestão Operacional and Estoque Administrativo alone, and
  // Separado, the material taken from them for each OS.
  warehouse: { label: 'Almoxarifado', pages: ['Estoque', 'Separado', 'Estoque Administrativo'] },
  cadastros: { label: 'Cadastros', pages: ['Fornecedores', 'Administradores', 'Funcionários', 'Setores', 'Clientes', 'Solicitantes', 'Compradores', 'Modelos de e-mail', 'Bancos', 'CFOP', 'Razões de pausas'] },
  operation: { label: 'Operação', pages: ['Serviços em andamento', 'Serviços concluídos', 'Ofertas e serviços', 'Orçamentos Nestlé', 'Planejamento'] },
  finance: { label: 'Gestão Financeira', pages: ['Contas a Pagar', 'Contas a Receber', 'Tesouraria', 'Fluxo de caixa', 'Baixa em Lote', 'Cartões', 'Conciliação bancária', 'Business Intelligence', 'DRE', 'Ajustes da DRE', 'Notas fiscais recebidas', 'Grupos de contas', 'Classificações'] },
}
// Screens only the administrators see (not the administrative employees, role "staff"): Produtividade (2026-12-15).
export const ADMIN_ONLY_PAGES = ['Produtividade']
export const pageAllowed = (name, role) => role !== 'staff' || !ADMIN_ONLY_PAGES.includes(name)
// A group is `group:<key>` in the order of the menu; a screen is its name.
export const groupKey = (key) => `group:${key}`
export const groupOf = (item) => String(item).startsWith('group:') ? String(item).slice(6) : null
export const MENU_TOP = [groupKey('operational'), groupKey('warehouse'), 'Calculadora de pesos e medidas', groupKey('cadastros'), groupKey('operation'), groupKey('finance'), 'Relatórios', 'Ticket', 'Configurações', 'Patrimônio', 'Ferramentas PDF', 'Anotações e Tarefas', 'Desenvolvedor']
// The name shown for a screen.
export const pageLabel = (name) => ({ Dashboard: 'Início', Pedidos: 'Pedidos de material' }[name] || name)
export const menuItemLabel = (item) => groupOf(item) ? MENU_GROUPS[groupOf(item)]?.label || item : pageLabel(item)

// `saved` in the order the person chose, without what no longer exists. A screen that is not in it (one added to the
// portal later) goes right after the one it comes after in the default order.
export function ordered(defaults, saved) {
  const result = Array.isArray(saved) ? [...new Set(saved.filter((item) => defaults.includes(item)))] : []
  defaults.forEach((item, index) => {
    if (result.includes(item)) return
    const previous = defaults.slice(0, index).reverse().find((other) => result.includes(other))
    result.splice(previous ? result.indexOf(previous) + 1 : 0, 0, item)
  })
  return result
}
export const menuOrder = (saved) => ({
  top: ordered(MENU_TOP, saved?.top),
  groups: Object.fromEntries(Object.entries(MENU_GROUPS).map(([key, group]) => [key, ordered(group.pages, saved?.groups?.[key])])),
})
export const isDefaultMenu = (order) => JSON.stringify(menuOrder(order)) === JSON.stringify(menuOrder(null))
// What the screens send: lists of names, nothing else. Null when it is not a menu order.
export function validMenuOrder(body) {
  const lists = [body?.top, ...Object.keys(MENU_GROUPS).map((key) => body?.groups?.[key] ?? [])]
  if (!Array.isArray(body?.top) || (body.groups != null && (typeof body.groups !== 'object' || Array.isArray(body.groups)))) return null
  if (lists.some((list) => !Array.isArray(list) || list.length > 100 || list.some((item) => typeof item !== 'string' || item.length > 80))) return null
  return menuOrder(body)
}
// `item` moved right before `target` in `list` (right after it with `after`).
export function moveItem(list, item, target, after = false) {
  if (item === target || !list.includes(item) || !list.includes(target)) return list
  const rest = list.filter((other) => other !== item)
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, item)
  return rest
}
