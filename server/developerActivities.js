export const sharedOperatorKey = 'operator:shared'
export const sharedOperatorLogName = 'Operador (tablet)'

const writes = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
export const activityExclusions = ['/api/presence/', '/api/client-logs', '/api/auth/activity', '/api/planning-preview']
const success = (status) => status >= 200 && status < 300
const pathOf = (url) => String(url || '').split('?')[0].replace(/\/+$/, '')
const field = (value) => typeof value === 'string' ? value.trim().slice(0, 160) : ''
const recordCode = (value) => /^(?:OS|OF|PAG|REC|TCK|SEP)-[\dA-Z-]+$/i.test(String(value || '')) ? field(value) : ''

export function activityActor(request, identity) {
  if (request.activityLogin) return request.activityLogin
  if (request.operatorToken) return { key: sharedOperatorKey, role: 'operator', name: sharedOperatorLogName }
  if (request.adminRole && request.adminId != null) return { key: `${request.adminRole}:${request.adminId}`, role: request.adminRole, name: request.adminName }
  return identity?.role === 'admin' || identity?.role === 'staff' ? identity : null
}

const operationActions = {
  start: ['started', 'Atividade iniciada'],
  pause: ['paused', 'Atividade pausada'],
  stages: ['stage_progress', 'Peças adicionadas'],
  'work-stage': ['stage_changed', 'Etapa de trabalho alterada'],
  resource: ['resource', 'Recurso de trabalho alterado'],
  machine: ['resource', 'Máquina alterada'],
  'labor-service': ['resource', 'Serviço de hora homem alterado'],
  complete: ['completed', 'Ordem de serviço concluída'],
}

const sections = {
  offers: ['Ofertas', {
    'POST /': 'Nova oferta inserida', 'PUT /:id': 'Oferta editada', 'DELETE /:id': 'Oferta excluída',
    'PUT /:id/resources': 'Recursos da oferta atualizados', 'PUT /:id/quantity': 'Quantidade da oferta atualizada',
    'PUT /:id/deadline': 'Prazo de execução informado', 'POST /:id/finish': 'Cadastro da oferta finalizado',
    'POST /:id/take-over': 'Criação da oferta assumida', 'POST /:id/accept': 'Oferta aceita',
    'POST /:id/unaccept': 'Aceite da oferta desfeito', 'POST /:id/reject': 'Oferta recusada',
    'POST /:id/analysis': 'Oferta colocada em análise', 'PUT /:id/analysis': 'Observação da análise alterada', 'DELETE /:id/analysis': 'Oferta de volta para em aberto',
    'POST /:id/unreject': 'Recusa da oferta desfeita', 'POST /:id/decline': 'Recusa do cliente registrada',
    'POST /:id/undecline': 'Recusa do cliente desfeita', 'PUT /:id/rejection': 'Justificativa de recusa atualizada',
    'POST /:id/attachments': 'Anexos adicionados à oferta', 'PUT /:id/attachments/:id': 'Item do anexo da oferta alterado', 'DELETE /:id/attachments/:id': 'Anexo da oferta removido', 'POST /:id/proposal': 'Proposta gerada',
    'PUT /:id/proposal-draft': 'Rascunho de proposta atualizado',
    'POST /:id/proposal-document': 'Documento da proposta gerado', 'POST /:id/proposal-email': 'Envio da proposta registrado',
  }],
  payables: ['Contas a pagar', {
    'POST /': 'Conta a pagar lançada', 'PUT /:id': 'Conta a pagar editada', 'DELETE /:id': 'Conta a pagar excluída',
    'POST /bulk': 'Contas a pagar lançadas em lote', 'POST /:id/pay': 'Pagamento registrado',
    'POST /:id/reverse': 'Baixa de pagamento estornada', 'POST /:id/partial': 'Pagamento parcial registrado',
    'POST /:id/activation': 'Situação da conta a pagar atualizada', 'POST /batch/settle': 'Pagamentos em lote registrados',
    'POST /:id/files': 'Anexos adicionados à conta a pagar', 'DELETE /:id/files/:id': 'Anexo da conta a pagar removido',
    'POST /export': 'Contas a pagar exportadas',
  }],
  'nestle-quotes': ['Orçamentos Nestlé', { 'PUT /:id': 'PDC ou status de orçamento Nestlé alterado', 'POST /export': 'Orçamentos Nestlé exportados' }],
  'offer-list': ['Ofertas', { 'POST /export': 'Lista de ofertas exportada' }],
  'service-list': ['Serviços', { 'POST /export': 'Lista de serviços exportada' }],
  'finance-export': ['Gestão Financeira', { 'POST /': 'Lista da Gestão Financeira exportada' }],
  productivity: ['Produtividade', { 'PUT /schedule': 'Expediente da produtividade alterado', 'PUT /absences': 'Motivo de dia sem registro marcado', 'POST /vacations': 'Férias informadas', 'PUT /vacations/:id': 'Férias alteradas', 'DELETE /vacations/:id': 'Férias removidas', 'POST /export': 'Produtividade exportada' }],
  machines: ['Máquinas', { 'POST /:id/analysis/export': 'Análise de uso exportada' }],
  'labor-services': ['Serviços de hora homem', { 'POST /:id/analysis/export': 'Análise de uso exportada' }],
  'received-invoices': ['Notas fiscais recebidas', { 'POST /refresh': 'Consulta das notas fiscais recebidas', 'POST /certificates': 'Certificado digital adicionado', 'PUT /certificates/:id': 'Pedido automático de arquivos alterado', 'DELETE /certificates/:id': 'Certificado digital removido', 'POST /request-files': 'Ciência da Operação enviada', 'POST /download': 'Notas fiscais recebidas baixadas' }],
  'settlement-lots': ['Lotes', { 'POST /': 'Lote criado', 'PUT /:id': 'Nome do lote alterado', 'POST /:id/items': 'Lançamentos adicionados ao lote', 'POST /:id/remove': 'Lançamento removido do lote', 'DELETE /:id': 'Lote excluído' }],
  'credit-cards': ['Cartões', { 'POST /': 'Cartão cadastrado', 'PUT /:id': 'Cartão alterado', 'DELETE /:id': 'Cartão removido', 'POST /:id/activation': 'Situação do cartão alterada', 'PUT /:id/invoices/:id/closing': 'Fechamento da fatura alterado', 'POST /:id/invoices/:id/pay': 'Fatura do cartão paga', 'POST /:id/invoices/:id/reverse': 'Pagamento da fatura estornado', 'POST /:id/move': 'Compra movida de fatura' }],
  'fixed-assets': ['Patrimônio', {
    'POST /': 'Patrimônio cadastrado', 'PUT /:id': 'Patrimônio alterado', 'POST /:id/write-off': 'Patrimônio baixado', 'DELETE /:id/write-off': 'Baixa de patrimônio desfeita',
    'POST /uploads': 'Arquivo de patrimônio enviado', 'POST /labels': 'Etiquetas de patrimônio geradas', 'POST /export': 'Patrimônio exportado',
    'POST /categories': 'Categoria de patrimônio criada', 'PUT /categories/:id': 'Categoria de patrimônio alterada', 'DELETE /categories/:id': 'Categoria de patrimônio excluída',
  }],
  separations: ['Separado', { 'POST /groups': 'Grupo de separação criado', 'PUT /groups/:id': 'Grupo de separação alterado', 'POST /:id/separate': 'Material separado', 'POST /:id/deliver': 'Material entregue', 'POST /:id/return': 'Material devolvido', 'POST /:id/leftovers': 'Sobra de material da OS resolvida' }],
  receivables: ['Contas a receber', {
    'POST /': 'Conta a receber lançada', 'PUT /:id': 'Conta a receber editada', 'DELETE /:id': 'Conta a receber excluída',
    'POST /bulk': 'Contas a receber lançadas em lote', 'POST /:id/receive': 'Recebimento registrado',
    'POST /:id/reverse': 'Recebimento estornado', 'POST /:id/partial': 'Recebimento parcial registrado',
    'POST /:id/files': 'Anexos adicionados à conta a receber', 'DELETE /:id/files/:id': 'Anexo da conta a receber removido',
    'POST /export': 'Contas a receber exportadas',
  }],
}

const areaNames = {
  account: 'Minha conta', admins: 'Administradores', 'admin-inventory': 'Estoque administrativo',
  'account-groups': 'Plano de contas', 'bank-statements': 'Extratos bancários', classifications: 'Classificações',
  cfops: 'CFOP', clients: 'Clientes', developer: 'Desenvolvedor', dre: 'DRE', 'dre-adjustments': 'DRE', 'email-templates': 'Modelos de e-mail',
  employees: 'Funcionários', inventory: 'Estoque', 'labor-services': 'Serviços de hora homem',
  machines: 'Máquinas', 'material-requests': 'Solicitações de materiais', notes: 'Anotações e tarefas',
  notifications: 'Notificações', 'operator-account': 'Conta do operador', orders: 'Ordens de serviço',
  planning: 'Planejamento', 'proposal-settings': 'Configurações de proposta', reports: 'Relatórios',
  requesters: 'Solicitantes', stages: 'Etapas', 'stock-entries': 'Entradas do estoque', 'supplier-invoices': 'Leitura de notas', suppliers: 'Fornecedores', 'support-tickets': 'Tickets',
}
const actionNames = { POST: 'Ação registrada', PUT: 'Alteração registrada', PATCH: 'Alteração registrada', DELETE: 'Exclusão registrada' }
const sessionActions = { login: 'Login realizado', 'operator-login': 'Login no tablet realizado', logout: 'Sessão encerrada' }

function productionActivity(action, code, body) {
  const [type, label] = operationActions[action]
  const events = Array.isArray(body?.events) ? body.events : []
  const event = events.find((item) => item?.type === type || type === 'started' && item?.type === 'resumed'
    || type === 'resource' && ['resource_changed', 'machine_changed', 'labor_service_changed'].includes(item?.type))
  const operator = field(event?.registeredByEmployeeName || event?.employeeName)
  const switched = Array.isArray(body?.switched) ? body.switched.map((item) => recordCode(item.orderCode)).filter(Boolean) : []
  const title = event?.type === 'resumed' ? 'Atividade retomada' : action === 'start' && !event ? 'Início ou retomada de atividade' : label
  return {
    title,
    area: 'Operação', reference: recordCode(code), operator,
    completedBy: event?.registeredByEmployeeName ? field(event.employeeName) : '',
    stage: field(event?.workStageName || event?.stageName),
    reason: field(event?.reason),
    resource: event && type === 'resource' ? field(event.nextMachineName || event.nextLaborServiceName) || 'Trabalho manual' : field(event?.machineName || event?.laborServiceName),
    ...(Number.isSafeInteger(event?.quantity) && { quantity: event.quantity }),
    ...(switched.length > 0 && { switched }),
  }
}

export function describeActivity(method, url, status, body) {
  if (!writes.has(method) || !success(status)) return null
  const path = pathOf(url)
  if (activityExclusions.some((prefix) => path.toLowerCase().startsWith(prefix))) return null
  const [, api, rawSection, id, action = '', child = ''] = path.split('/')
  if (api?.toLowerCase() !== 'api' || !rawSection) return null
  const section = rawSection.toLowerCase()
  if (section === 'auth') {
    const title = Object.hasOwn(sessionActions, id?.toLowerCase()) && sessionActions[id.toLowerCase()]
    return title ? { title, area: 'Acesso' } : null
  }
  if (section === 'operations' && id?.toLowerCase() === 'orders') {
    const kind = child.toLowerCase()
    if (method === 'POST' && Object.hasOwn(operationActions, kind)) return productionActivity(kind, action, body)
    return { title: actionNames[method], area: 'Ordens de serviço', reference: recordCode(action), route: path }
  }
  if (section === 'operations' && id?.toLowerCase() === 'operator' && action.toLowerCase() === 'identify') {
    return { title: 'Operador identificado', area: 'Operação', operator: field(body?.employee?.name) }
  }

  const [area, actions] = Object.hasOwn(sections, section) ? sections[section] : [Object.hasOwn(areaNames, section) ? areaNames[section] : 'Portal GMAC', {}]
  const parts = path.toLowerCase().split('/').slice(3)
  // Words of a route, not the id of a record (Produtividade › Expediente, Motivo, Férias).
  if (id && !['bulk', 'export', 'batch', 'uploads', 'schedule', 'absences', 'vacations', 'refresh', 'certificates', 'request-files', 'download', 'groups', 'labels', 'categories'].includes(parts[0])) parts[0] = ':id'
  if (['vacations', 'certificates', 'groups', 'categories'].includes(parts[0]) && parts.length === 2) parts[1] = ':id'
  if (['files', 'attachments'].includes(parts[1]) && parts.length === 3) parts[2] = ':id'
  if (parts[1] === 'invoices' && parts.length === 4) parts[2] = ':id'
  const label = actions[`${method} /${parts.join('/')}`]
  const codes = Array.isArray(body?.items) ? body.items : []
  const reference = recordCode(body?.item?.code || body?.offer?.code || body?.item?.id || codes[0]?.id || id)
  return { title: label || actionNames[method], area, reference, ...(codes.length > 1 && reference && { records: codes.length }), ...(!label && { route: path }) }
}

export function activityMessage(activity) {
  return [activity.title, activity.reference, activity.operator, activity.quantity && `${activity.quantity} ${activity.quantity === 1 ? 'peça' : 'peças'}`].filter(Boolean).join(' · ')
}
