import { child, childrenOf, find, parseXml, textOf } from './xml.js'

// What the tax authority delivers about the notes issued to the company, read from its XML files:
// - resNFe: the summary of an NF-e (who issued it, number, date and value), all there is until the company tells the
//   authority that it knows of the note ("Ciência da Operação");
// - nfeProc: the whole NF-e; NFSe: the whole service note of the national system;
// - procEventoNFe, resEvento and evento: what happened to a note (cancelled, corrected...).
const digits = (text) => String(text || '').replace(/[^0-9A-Z]/gi, '').toUpperCase()
const cents = (text) => { const value = Number(text); return text !== '' && Number.isFinite(value) ? Math.round(value * 100) : 0 }
const number = (text) => { const value = Number(text); return text !== '' && Number.isFinite(value) ? value : 0 }
const documentOf = (node) => digits(textOf(node, 'CNPJ') || textOf(node, 'CPF') || textOf(node, 'NIF'))
// The access key has the number and the series of the NF-e: the summary only brings the key.
const fromKey = (key) => ({ series: String(Number(key.slice(22, 25))), number: String(Number(key.slice(25, 34))) })
const eventNames = { 110110: 'Carta de correção', 110111: 'Cancelamento', 110112: 'Cancelamento por substituição', 210200: 'Confirmação da operação', 210210: 'Ciência da operação', 210220: 'Desconhecimento da operação', 210240: 'Operação não realizada' }
// NFS-e: cancelled, cancelled by a substitute, cancellation accepted by the city, cancelled by the city.
const serviceCancellations = ['101101', '105102', '105104', '305101']

function eventOf(node) {
  const service = node.name === 'evento' && Boolean(find(node, 'infPedReg'))
  if (service) {
    const order = find(node, 'infPedReg'), content = order.children.find((item) => /^e\d{6}$/.test(item.name)), code = content?.name.slice(1) || ''
    return { type: 'event', kind: 'nfse', accessKey: digits(textOf(order, 'chNFSe')), code, name: textOf(content, 'xDesc') || 'Evento da NFS-e', at: textOf(find(node, 'infEvento'), 'dhProc') || textOf(order, 'dhEvento'), text: textOf(content, 'xMotivo'), cancels: serviceCancellations.includes(code) }
  }
  const info = node.name === 'resEvento' ? node : find(node, 'infEvento'), code = textOf(info, 'tpEvento'), detail = child(info, 'detEvento')
  return { type: 'event', kind: 'nfe', accessKey: digits(textOf(info, 'chNFe')), code, name: eventNames[code] || textOf(info, 'xEvento') || textOf(detail, 'descEvento') || 'Evento da NF-e', at: textOf(info, 'dhEvento'), protocol: textOf(find(node, 'retEvento'), 'infEvento/nProt') || textOf(node, 'nProt'), text: textOf(detail, 'xCorrecao') || textOf(detail, 'xJust'), cancels: code === '110111' || code === '110112' }
}

// One file of a delivery. Null for what is not about a note (or of a kind that does not exist yet).
export function readDocument(xml) {
  const node = parseXml(xml)
  if (node.name === 'resNFe') {
    const accessKey = digits(textOf(node, 'chNFe')), situation = textOf(node, 'cSitNFe')
    return { type: 'invoice', kind: 'nfe', complete: false, accessKey, ...fromKey(accessKey), issuerDocument: documentOf(node), issuerName: textOf(node, 'xNome'), issuedAt: textOf(node, 'dhEmi'), valueCents: cents(textOf(node, 'vNF')), status: situation === '3' ? 'cancelled' : situation === '2' ? 'denied' : 'authorized' }
  }
  if (node.name === 'nfeProc' || node.name === 'NFe') {
    const info = find(node, 'infNFe'), accessKey = digits(info?.attributes.Id).replace(/^NFE/, '')
    if (!info) return null
    return { type: 'invoice', kind: 'nfe', complete: true, accessKey, number: textOf(info, 'ide/nNF'), series: textOf(info, 'ide/serie'), issuerDocument: documentOf(child(info, 'emit')), issuerName: textOf(info, 'emit/xNome'), recipientDocument: documentOf(child(info, 'dest')), issuedAt: textOf(info, 'ide/dhEmi'), valueCents: cents(textOf(info, 'total/ICMSTot/vNF')), status: 'authorized' }
  }
  if (node.name === 'NFSe') {
    const info = find(node, 'infNFSe'), order = find(node, 'infDPS'), accessKey = digits(info?.attributes.Id).replace(/^NFS/, '')
    if (!info) return null
    const issuer = child(info, 'emit') || child(order, 'prest')
    return { type: 'invoice', kind: 'nfse', complete: true, accessKey, number: textOf(info, 'nNFSe'), series: '', issuerDocument: documentOf(issuer), issuerName: textOf(issuer, 'xNome'), recipientDocument: documentOf(child(order, 'toma')), intermediaryDocument: documentOf(child(order, 'interm')), issuedAt: textOf(order, 'dhEmi') || textOf(info, 'dhProc'), valueCents: cents(textOf(order, 'valores/vServPrest/vServ')) || cents(textOf(info, 'valores/vLiq')), status: 'authorized' }
  }
  if (['procEventoNFe', 'resEvento', 'evento'].includes(node.name)) { const item = eventOf(node); return item.accessKey ? item : null }
  return null
}

const freights = { 0: 'Por conta do remetente', 1: 'Por conta do destinatário', 2: 'Por conta de terceiros', 3: 'Próprio, por conta do remetente', 4: 'Próprio, por conta do destinatário', 9: 'Sem frete' }
const payments = { '01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de crédito', '04': 'Cartão de débito', '05': 'Crédito na loja', 14: 'Duplicata mercantil', 15: 'Boleto bancário', 16: 'Depósito bancário', 17: 'PIX', 18: 'Transferência bancária', 20: 'PIX', 90: 'Sem pagamento', 99: 'Outros' }
const money = (pairs) => pairs.filter(([, value]) => value)
function addressOf(node) {
  const national = child(node, 'endNac')
  return {
    street: [textOf(node, 'xLgr'), textOf(node, 'nro')].filter(Boolean).join(', ') + (textOf(node, 'xCpl') ? ` - ${textOf(node, 'xCpl')}` : ''), district: textOf(node, 'xBairro'),
    city: textOf(node, 'xMun'), cityCode: textOf(node, 'cMun') || textOf(national, 'cMun'), state: textOf(node, 'UF'), zip: textOf(node, 'CEP') || textOf(national, 'CEP'), phone: textOf(node, 'fone'),
  }
}
const personOf = (node, address) => node ? { name: textOf(node, 'xNome'), tradeName: textOf(node, 'xFant'), document: documentOf(node), stateRegistration: textOf(node, 'IE'), cityRegistration: textOf(node, 'IM'), email: textOf(node, 'email'), ...addressOf(address), phone: textOf(address, 'fone') || textOf(node, 'fone') } : null

function nfeDetails(node) {
  const info = find(node, 'infNFe'), ide = child(info, 'ide'), totals = child(info, 'total/ICMSTot'), bill = child(info, 'cobr'), transport = child(info, 'transp'), carrier = child(transport, 'transporta'), vehicle = child(transport, 'veicTransp'), protocol = find(node, 'infProt'), reform = child(info, 'total/IBSCBSTot')
  const volumes = childrenOf(transport, 'vol'), sumOf = (path) => volumes.reduce((sum, item) => sum + number(textOf(item, path)), 0), first = volumes[0]
  return {
    operation: textOf(ide, 'natOp'), direction: textOf(ide, 'tpNF') === '0' ? 'Entrada' : 'Saída', leftAt: textOf(ide, 'dhSaiEnt'), protocol: { number: textOf(protocol, 'nProt'), at: textOf(protocol, 'dhRecbto') }, test: textOf(ide, 'tpAmb') === '2',
    issuer: personOf(child(info, 'emit'), child(info, 'emit/enderEmit')), recipient: personOf(child(info, 'dest'), child(info, 'dest/enderDest')),
    items: childrenOf(info, 'det').map((item) => {
      const product = child(item, 'prod'), icms = child(item, 'imposto/ICMS')?.children[0], ipi = child(item, 'imposto/IPI/IPITrib')
      return {
        code: textOf(product, 'cProd'), description: textOf(product, 'xProd'), information: textOf(item, 'infAdProd'), ncm: textOf(product, 'NCM'), situation: `${textOf(icms, 'orig')}${textOf(icms, 'CST') || textOf(icms, 'CSOSN')}`, cfop: textOf(product, 'CFOP'), unit: textOf(product, 'uCom'),
        quantity: number(textOf(product, 'qCom')), unitPrice: number(textOf(product, 'vUnCom')), totalCents: cents(textOf(product, 'vProd')), discountCents: cents(textOf(product, 'vDesc')), order: [textOf(product, 'xPed'), textOf(product, 'nItemPed')].filter(Boolean).join(' / '),
        icmsBaseCents: cents(textOf(icms, 'vBC')), icmsCents: cents(textOf(icms, 'vICMS')), icmsRate: number(textOf(icms, 'pICMS')), ipiCents: cents(textOf(ipi, 'vIPI')), ipiRate: number(textOf(ipi, 'pIPI')),
      }
    }),
    // The box "Cálculo do imposto" of the DANFE shows every one; the screen, only what has a value.
    tax: { icmsBase: cents(textOf(totals, 'vBC')), icms: cents(textOf(totals, 'vICMS')), substitutionBase: cents(textOf(totals, 'vBCST')), substitution: cents(textOf(totals, 'vST')), products: cents(textOf(totals, 'vProd')), freight: cents(textOf(totals, 'vFrete')), insurance: cents(textOf(totals, 'vSeg')), discount: cents(textOf(totals, 'vDesc')), other: cents(textOf(totals, 'vOutro')), ipi: cents(textOf(totals, 'vIPI')), total: cents(textOf(totals, 'vNF')) },
    totals: money([['Produtos', cents(textOf(totals, 'vProd'))], ['Frete', cents(textOf(totals, 'vFrete'))], ['Seguro', cents(textOf(totals, 'vSeg'))], ['Desconto', -cents(textOf(totals, 'vDesc'))], ['Outras despesas', cents(textOf(totals, 'vOutro'))], ['IPI', cents(textOf(totals, 'vIPI'))], ['ICMS por substituição', cents(textOf(totals, 'vST'))], ['ICMS', cents(textOf(totals, 'vICMS'))], ['PIS', cents(textOf(totals, 'vPIS'))], ['COFINS', cents(textOf(totals, 'vCOFINS'))], ['IBS', cents(textOf(reform, 'gIBS/vIBS'))], ['CBS', cents(textOf(reform, 'gCBS/vCBS'))]]),
    installments: childrenOf(bill, 'dup').map((item) => ({ number: textOf(item, 'nDup'), dueDate: textOf(item, 'dVenc'), valueCents: cents(textOf(item, 'vDup')) })),
    payments: childrenOf(child(info, 'pag'), 'detPag').map((item) => ({ label: textOf(item, 'xPag') || payments[textOf(item, 'tPag')] || 'Outros', valueCents: cents(textOf(item, 'vPag')) })),
    transport: { freight: freights[textOf(transport, 'modFrete')] || '', name: textOf(carrier, 'xNome'), document: documentOf(carrier), stateRegistration: textOf(carrier, 'IE'), street: textOf(carrier, 'xEnder'), city: textOf(carrier, 'xMun'), state: textOf(carrier, 'UF'), plate: textOf(vehicle, 'placa'), plateState: textOf(vehicle, 'UF'), antt: textOf(vehicle, 'RNTC'), volumes: volumes.length ? { quantity: sumOf('qVol'), kind: textOf(first, 'esp'), brand: textOf(first, 'marca'), numbering: textOf(first, 'nVol'), grossWeight: sumOf('pesoB'), netWeight: sumOf('pesoL') } : null },
    notes: textOf(info, 'infAdic/infCpl').replace(/[;|]\s*/g, '\n').trim(), fiscalNotes: textOf(info, 'infAdic/infAdFisco'),
  }
}

const issRules = { 1: 'Operação tributável', 2: 'Imunidade', 3: 'Exportação de serviço', 4: 'Não incidência' }
const issRetention = { 1: 'Não retido', 2: 'Retido pelo tomador', 3: 'Retido pelo intermediário' }
function nfseDetails(node) {
  const info = find(node, 'infNFSe'), order = find(node, 'infDPS'), values = child(info, 'valores'), service = child(order, 'serv'), tax = child(order, 'valores/trib'), federal = child(tax, 'tribFed'), issuer = child(info, 'emit') || child(order, 'prest'), taker = child(order, 'toma')
  const retained = [['IRRF', cents(textOf(federal, 'vRetIRRF'))], ['CSLL/PIS/COFINS', cents(textOf(federal, 'vRetCSLL'))], ['INSS', cents(textOf(federal, 'vRetCP'))]]
  const city = textOf(info, 'xLocEmi'), state = textOf(issuer, 'enderNac/UF')
  // The address of the customer only has the code of its city: the name is known when it is the city of who issued the note.
  const customer = personOf(taker, child(taker, 'end')), sameCity = customer && customer.cityCode && customer.cityCode === textOf(issuer, 'enderNac/cMun')
  return {
    test: textOf(order, 'tpAmb') === '2', protocol: { number: textOf(info, 'nDFSe'), at: textOf(info, 'dhProc') },
    issuer: { ...personOf(issuer, child(issuer, 'enderNac') || child(issuer, 'end')), city, state }, recipient: customer && { ...customer, ...(sameCity ? { city, state } : {}) },
    service: {
      description: textOf(service, 'cServ/xDescServ'), code: textOf(service, 'cServ/cTribNac'), codeName: textOf(info, 'xTribNac'), cityCode: textOf(service, 'cServ/cTribMun'), cityCodeName: textOf(info, 'xTribMun'), nbs: textOf(service, 'cServ/cNBS'), place: textOf(info, 'xLocPrestacao'), taxPlace: textOf(info, 'xLocIncid'), competence: textOf(order, 'dCompet'), dps: [textOf(order, 'nDPS'), textOf(order, 'serie')].filter(Boolean).join(' / série '),
      issRule: issRules[textOf(tax, 'tribMun/tribISSQN')] || '', issRetention: issRetention[textOf(tax, 'tribMun/tpRetISSQN')] || '', issRate: number(textOf(values, 'pAliqAplic') || textOf(tax, 'tribMun/pAliq')), issBaseCents: cents(textOf(values, 'vBC')), issCents: cents(textOf(values, 'vISSQN')),
    },
    items: [], installments: [], payments: [], transport: null,
    netCents: cents(textOf(values, 'vLiq')), retainedCents: cents(textOf(values, 'vTotalRet')),
    totals: money([['Serviço', cents(textOf(order, 'valores/vServPrest/vServ'))], ['Desconto incondicionado', -cents(textOf(order, 'valores/vDescCondIncond/vDescIncond'))], ['Desconto condicionado', -cents(textOf(order, 'valores/vDescCondIncond/vDescCond'))], ['ISS', cents(textOf(values, 'vISSQN'))], ...retained.map(([label, value]) => [`${label} retido`, value]), ['PIS', cents(textOf(federal, 'piscofins/vPis'))], ['COFINS', cents(textOf(federal, 'piscofins/vCofins'))]]),
    notes: [textOf(service, 'infoCompl/xInfComp'), textOf(info, 'xOutInf') || textOf(values, 'xOutInf')].filter(Boolean).join('\n'), fiscalNotes: '',
  }
}

// Everything a whole note says, for the window of the note and for its PDF.
export function invoiceDetails(xml) {
  const node = parseXml(xml), summary = readDocument(xml)
  if (summary?.type !== 'invoice' || !summary.complete) return summary
  return { ...summary, ...(summary.kind === 'nfe' ? nfeDetails(node) : nfseDetails(node)) }
}

// What the filters of the list need from a whole note, kept beside it so the list never opens the files: the due dates, the
// competence (only the service notes have one), how it is paid, whether the ISS is withheld and the name of who received it.
export function invoiceFacts(xml) {
  const note = invoiceDetails(xml), day = (text) => /^\d{4}-\d{2}-\d{2}/.exec(text || '')?.[0] || ''
  return {
    due: [...new Set(note.installments.map((item) => day(item.dueDate)).filter(Boolean))].sort(), competence: day(note.service?.competence),
    payments: [...new Set(note.payments.map((item) => item.label))], issRetained: [issRetention[2], issRetention[3]].includes(note.service?.issRetention), recipient: note.recipient?.name || '',
  }
}
