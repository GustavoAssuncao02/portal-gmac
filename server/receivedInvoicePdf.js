import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import PDFDocument from 'pdfkit'
import { code128 } from './code128.js'

// The printed form of a note received, drawn from its XML: the DANFE of an NF-e, in the boxes everybody knows, and the DANFSe
// of a service note (the national service that gave its PDF was turned off in 2026). The XML is the note; this is how it is read.
const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'fonts')
const fonts = { regular: readFileSync(path.join(folder, 'Carlito-Regular.ttf')), bold: readFileSync(path.join(folder, 'Carlito-Bold.ttf')) }
const LEFT = 20, TOP = 20, WIDTH = 555, BOTTOM = 822
const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const decimals = (value, max = 4) => Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: Math.min(2, max), maximumFractionDigits: max })
const day = (value) => /^\d{4}-\d{2}-\d{2}/.test(value || '') ? value.slice(0, 10).split('-').reverse().join('/') : ''
const hour = (value) => /T(\d{2}:\d{2}:\d{2})/.exec(value || '')?.[1] || ''
const documentText = (text = '') => /^[0-9A-Z]{14}$/.test(text) ? text.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5') : /^\d{11}$/.test(text) ? text.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : text
const zip = (text = '') => text.replace(/^(\d{5})(\d{3})$/, '$1-$2')
const phone = (text = '') => text.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')
const groups = (key) => key.match(/.{1,4}/g)?.join(' ') || ''
const threes = (number) => String(number).padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3')

function start(title) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 }, bufferPages: true, info: { Title: title, Creator: 'Portal GMAC' } })
  doc.registerFont('regular', fonts.regular); doc.registerFont('bold', fonts.bold); doc.lineWidth(0.6).strokeColor('#222').fillColor('#111')
  // One line cut with "..." when it does not fit, or a block of lines within a height.
  const write = (text, x, y, { width, size = 8, font = 'regular', align = 'left', height, gap = 0 } = {}) => {
    doc.font(font).fontSize(size)
    const value = String(text ?? '')
    if (value) doc.text(value, x, y, { width, align, height: height ?? size * 1.25, ellipsis: true, lineGap: gap, lineBreak: true })
  }
  // A box of the form: its name on top, small, and the value below.
  const box = (x, y, width, height, label, value, { align = 'left', size = 8.5, font = 'regular' } = {}) => {
    doc.rect(x, y, width, height).stroke()
    write(label, x + 3, y + 1.5, { width: width - 6, size: 5.6 })
    let fit = size
    doc.font(font)
    while (fit > 6 && doc.fontSize(fit).widthOfString(String(value ?? '')) > width - 6) fit -= 0.25
    write(value, x + 3, y + height - fit * 1.25 - 1, { width: width - 6, size: fit, align, font })
  }
  const heading = (text, y) => write(text, LEFT, y, { width: WIDTH, size: 6.6, font: 'bold' })
  // A row of boxes: [[share, label, value, options]].
  const row = (y, height, cells) => {
    const total = cells.reduce((sum, [share]) => sum + share, 0)
    let x = LEFT
    for (const [share, label, value, options] of cells) { const width = WIDTH * share / total; box(x, y, width, height, label, value, options); x += width }
    return y + height
  }
  const stamp = (text) => {
    for (let page = 0; page < doc.bufferedPageRange().count; page += 1) {
      doc.switchToPage(page); doc.save().rotate(-35, { origin: [297, 421] }).fillColor('#c9252d', 0.16)
      doc.font('bold').fontSize(86).text(text, 0, 370, { width: 595, align: 'center', lineBreak: false }); doc.restore().fillColor('#111', 1)
    }
  }
  const finish = () => new Promise((resolve, reject) => { const parts = []; doc.on('data', (part) => parts.push(part)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject); doc.end() })
  return { doc, write, box, heading, row, stamp, finish }
}

async function danfe(note, { cancelled }) {
  const paper = start(`NF-e ${note.number}`), { doc, write, box, heading, row } = paper, { issuer, recipient, tax, transport } = note, right = { align: 'right' }
  const sheets = []
  function header(y) {
    const height = 92, left = 226, middle = 96, wide = WIDTH - left - middle, x = LEFT + left + middle
    doc.rect(LEFT, y, left, height).stroke(); doc.rect(LEFT + left, y, middle, height).stroke(); doc.rect(x, y, wide, height).stroke()
    write('IDENTIFICAÇÃO DO EMITENTE', LEFT + 3, y + 1.5, { width: left - 6, size: 5.6 })
    write(issuer.name, LEFT + 6, y + 14, { width: left - 12, size: 11, font: 'bold', align: 'center', height: 28 })
    write([issuer.street, [issuer.district, zip(issuer.zip)].filter(Boolean).join(' - '), [issuer.city, issuer.state].filter(Boolean).join(' - '), issuer.phone && `Fone: ${phone(issuer.phone)}`].filter(Boolean).join('\n'), LEFT + 6, y + 44, { width: left - 12, size: 7.6, align: 'center', height: 44 })
    write('DANFE', LEFT + left, y + 4, { width: middle, size: 13, font: 'bold', align: 'center' })
    write('Documento Auxiliar da Nota Fiscal Eletrônica', LEFT + left + 8, y + 21, { width: middle - 16, size: 6.4, align: 'center', height: 18 })
    write('0 - ENTRADA\n1 - SAÍDA', LEFT + left + 10, y + 40, { width: 50, size: 7, height: 20 })
    doc.rect(LEFT + left + middle - 28, y + 40, 16, 16).stroke(); write(note.direction === 'Entrada' ? '0' : '1', LEFT + left + middle - 28, y + 42, { width: 16, size: 10, font: 'bold', align: 'center' })
    write(`Nº ${threes(note.number)}`, LEFT + left, y + 60, { width: middle, size: 8.6, font: 'bold', align: 'center' })
    write(`SÉRIE ${String(note.series).padStart(3, '0')}`, LEFT + left, y + 70, { width: middle, size: 8.6, font: 'bold', align: 'center' })
    sheets.push({ page: doc.bufferedPageRange().count - 1, y: y + 80, x: LEFT + left, width: middle })
    const bars = code128(note.accessKey), unit = (wide - 24) / bars.reduce((sum, size) => sum + size, 0)
    let at = x + 12
    bars.forEach((size, index) => { if (index % 2 === 0) doc.rect(at, y + 6, size * unit, 34).fill('#000'); at += size * unit })
    doc.fillColor('#111')
    box(x, y + 45, wide, 20, 'CHAVE DE ACESSO', groups(note.accessKey), { align: 'center', font: 'bold', size: 8.2 })
    write('Consulta de autenticidade no portal nacional da NF-e\nwww.nfe.fazenda.gov.br/portal ou no site da Sefaz autorizadora', x + 4, y + 69, { width: wide - 8, size: 7, align: 'center', height: 20 })
    return y + height
  }
  // The stub signed by who receives the goods.
  let y = TOP
  doc.rect(LEFT, y, WIDTH - 90, 18).stroke(); doc.rect(LEFT + WIDTH - 90, y, 90, 40).stroke()
  write(`RECEBEMOS DE ${issuer.name} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO`, LEFT + 3, y + 2, { width: WIDTH - 96, size: 6, height: 15 })
  box(LEFT, y + 18, 120, 22, 'DATA DE RECEBIMENTO', ''); box(LEFT + 120, y + 18, WIDTH - 210, 22, 'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR', '')
  write(`NF-e\nNº ${threes(note.number)}\nSÉRIE ${String(note.series).padStart(3, '0')}`, LEFT + WIDTH - 90, y + 5, { width: 90, size: 8.4, font: 'bold', align: 'center', height: 34 })
  doc.save().dash(2, { space: 2 }).moveTo(LEFT, y + 45).lineTo(LEFT + WIDTH, y + 45).stroke().undash().restore()
  y = header(y + 50)
  y = row(y, 20, [[58, 'NATUREZA DA OPERAÇÃO', note.operation], [42, 'PROTOCOLO DE AUTORIZAÇÃO DE USO', [note.protocol.number, day(note.protocol.at), hour(note.protocol.at)].filter(Boolean).join('  '), { align: 'center' }]])
  y = row(y, 20, [[1, 'INSCRIÇÃO ESTADUAL', issuer.stateRegistration], [1, 'INSCRIÇÃO ESTADUAL DO SUBST. TRIBUT.', ''], [1, 'CNPJ / CPF', documentText(issuer.document)]])
  heading('DESTINATÁRIO / REMETENTE', y + 3); y += 12
  y = row(y, 20, [[60, 'NOME / RAZÃO SOCIAL', recipient?.name], [24, 'CNPJ / CPF', documentText(recipient?.document)], [16, 'DATA DA EMISSÃO', day(note.issuedAt), { align: 'center' }]])
  y = row(y, 20, [[46, 'ENDEREÇO', recipient?.street], [24, 'BAIRRO / DISTRITO', recipient?.district], [14, 'CEP', zip(recipient?.zip)], [16, 'DATA DA SAÍDA/ENTRADA', day(note.leftAt), { align: 'center' }]])
  y = row(y, 20, [[40, 'MUNICÍPIO', recipient?.city], [6, 'UF', recipient?.state, { align: 'center' }], [18, 'FONE / FAX', phone(recipient?.phone)], [20, 'INSCRIÇÃO ESTADUAL', recipient?.stateRegistration], [16, 'HORA DA SAÍDA/ENTRADA', hour(note.leftAt), { align: 'center' }]])
  if (note.installments.length) {
    heading('FATURA / DUPLICATA', y + 3); y += 12
    const columns = 7, cell = WIDTH / columns, lines = Math.min(4, Math.ceil(note.installments.length / columns))
    note.installments.slice(0, columns * lines).forEach((item, index) => {
      const x = LEFT + (index % columns) * cell, at = y + Math.floor(index / columns) * 27
      doc.rect(x, at, cell, 27).stroke()
      for (const [line, [label, value]] of [['Número', item.number], ['Vencimento', day(item.dueDate)], ['Valor', `R$ ${brl(item.valueCents)}`]].entries()) { write(label, x + 3, at + 2 + line * 8, { width: 34, size: 6.2 }); write(value, x + 34, at + 1.5 + line * 8, { width: cell - 37, size: 7, align: 'right', font: 'bold' }) }
    })
    y += lines * 27
  }
  heading('CÁLCULO DO IMPOSTO', y + 3); y += 12
  y = row(y, 20, [[1, 'BASE DE CÁLC. DO ICMS', brl(tax.icmsBase), right], [1, 'VALOR DO ICMS', brl(tax.icms), right], [1, 'BASE DE CÁLC. ICMS S.T.', brl(tax.substitutionBase), right], [1, 'VALOR DO ICMS SUBST.', brl(tax.substitution), right], [1, 'VALOR TOTAL DOS PRODUTOS', brl(tax.products), right]])
  y = row(y, 20, [[1, 'VALOR DO FRETE', brl(tax.freight), right], [1, 'VALOR DO SEGURO', brl(tax.insurance), right], [1, 'DESCONTO', brl(tax.discount), right], [1, 'OUTRAS DESPESAS', brl(tax.other), right], [1, 'VALOR TOTAL DO IPI', brl(tax.ipi), right], [1.25, 'VALOR TOTAL DA NOTA', brl(tax.total), { ...right, font: 'bold' }]])
  heading('TRANSPORTADOR / VOLUMES TRANSPORTADOS', y + 3); y += 12
  const volumes = transport?.volumes
  y = row(y, 20, [[38, 'NOME / RAZÃO SOCIAL', transport?.name], [22, 'FRETE', transport?.freight, { size: 7.2 }], [10, 'CÓDIGO ANTT', transport?.antt], [9, 'PLACA DO VEÍC.', transport?.plate], [5, 'UF', transport?.plateState, { align: 'center' }], [16, 'CNPJ / CPF', documentText(transport?.document)]])
  y = row(y, 20, [[46, 'ENDEREÇO', transport?.street], [33, 'MUNICÍPIO', transport?.city], [5, 'UF', transport?.state, { align: 'center' }], [16, 'INSCRIÇÃO ESTADUAL', transport?.stateRegistration]])
  y = row(y, 20, [[1, 'QUANTIDADE', volumes?.quantity ? decimals(volumes.quantity, 0) : '', right], [1, 'ESPÉCIE', volumes?.kind], [1, 'MARCA', volumes?.brand], [1, 'NUMERAÇÃO', volumes?.numbering], [1, 'PESO BRUTO', volumes?.grossWeight ? decimals(volumes.grossWeight, 3) : '', right], [1, 'PESO LÍQUIDO', volumes?.netWeight ? decimals(volumes.netWeight, 3) : '', right]])

  const columns = [[52, 'CÓDIGO', (item) => item.code], [161, 'DESCRIÇÃO DO PRODUTO / SERVIÇO', (item) => [item.description, item.information, item.discountCents ? `Desconto: ${brl(item.discountCents)}` : '', item.order ? `Pedido: ${item.order}` : ''].filter(Boolean).join('\n')], [34, 'NCM/SH', (item) => item.ncm], [22, 'CST', (item) => item.situation], [22, 'CFOP', (item) => item.cfop], [20, 'UN', (item) => item.unit], [38, 'QUANT.', (item) => decimals(item.quantity), 'right'], [42, 'VALOR UNIT.', (item) => decimals(item.unitPrice), 'right'], [42, 'VALOR TOTAL', (item) => brl(item.totalCents), 'right'], [40, 'B. CÁLC. ICMS', (item) => brl(item.icmsBaseCents), 'right'], [30, 'VALOR ICMS', (item) => brl(item.icmsCents), 'right'], [26, 'VALOR IPI', (item) => brl(item.ipiCents), 'right'], [26, 'ALÍQ. ICMS / IPI', (item) => `${decimals(item.icmsRate, 2)}\n${decimals(item.ipiRate, 2)}`, 'right']]
  let top = 0
  const tableHeader = () => {
    heading('DADOS DOS PRODUTOS / SERVIÇOS', y + 3); y += 12; top = y
    let x = LEFT
    for (const [width, label] of columns) { write(label, x + 1.5, y + 2, { width: width - 3, size: 5.4, font: 'bold', align: 'center', height: 14 }); x += width }
    y += 17; doc.moveTo(LEFT, y).lineTo(LEFT + WIDTH, y).stroke(); y += 1.5
  }
  const closeTable = (bottom) => {
    doc.rect(LEFT, top, WIDTH, bottom - top).stroke()
    let x = LEFT
    for (const [width] of columns.slice(0, -1)) { x += width; doc.moveTo(x, top).lineTo(x, bottom).stroke() }
  }
  const nextPage = () => { doc.addPage(); doc.lineWidth(0.6).strokeColor('#222').fillColor('#111'); y = header(TOP); y = row(y, 20, [[58, 'NATUREZA DA OPERAÇÃO', note.operation], [42, 'PROTOCOLO DE AUTORIZAÇÃO DE USO', [note.protocol.number, day(note.protocol.at), hour(note.protocol.at)].filter(Boolean).join('  '), { align: 'center' }]]) }
  tableHeader()
  for (const item of note.items) {
    const texts = columns.map(([, , value]) => String(value(item) ?? ''))
    doc.font('regular').fontSize(6.6)
    const height = Math.min(BOTTOM - TOP - 180, Math.max(...texts.map((text, index) => doc.heightOfString(text || ' ', { width: columns[index][0] - 3 })))) + 3
    if (y + height > BOTTOM) { closeTable(BOTTOM); nextPage(); tableHeader() }
    let x = LEFT
    texts.forEach((text, index) => { const [width, , , align] = columns[index]; write(text, x + 1.5, y, { width: width - 3, size: 6.6, align, height }); x += width })
    y += height
    doc.save().lineWidth(0.25).strokeColor('#bbb').moveTo(LEFT, y - 1).lineTo(LEFT + WIDTH, y - 1).stroke().restore()
  }
  // "Dados adicionais" at the bottom of the last page, as tall as its text.
  const wide = WIDTH * 0.66, extra = note.installments.length > 28 ? `${note.installments.slice(28).map((item) => `Duplicata ${item.number}: ${day(item.dueDate)} R$ ${brl(item.valueCents)}`).join('; ')}\n` : ''
  let notes = `${extra}${note.notes}`
  doc.font('regular').fontSize(7)
  const tall = (text, width) => doc.font('regular').fontSize(7).heightOfString(text || ' ', { width })
  let needed = Math.max(60, tall(notes, wide - 8) + 14, tall(note.fiscalNotes, WIDTH - wide - 8) + 14)
  if (y + 14 + needed > BOTTOM) { closeTable(BOTTOM); nextPage(); top = 0 }
  needed = Math.min(needed, BOTTOM - y - 14)
  const at = BOTTOM - needed
  if (top) closeTable(at - 14)
  heading('DADOS ADICIONAIS', at - 10)
  doc.rect(LEFT, at, wide, needed).stroke(); doc.rect(LEFT + wide, at, WIDTH - wide, needed).stroke()
  write('INFORMAÇÕES COMPLEMENTARES', LEFT + 3, at + 1.5, { width: wide, size: 5.6 }); write('RESERVADO AO FISCO', LEFT + wide + 3, at + 1.5, { width: 120, size: 5.6 })
  write(notes, LEFT + 4, at + 10, { width: wide - 8, size: 7, height: needed - 12 }); write(note.fiscalNotes, LEFT + wide + 4, at + 10, { width: WIDTH - wide - 8, size: 7, height: needed - 12 })
  for (const sheet of sheets) { doc.switchToPage(sheet.page); write(`FOLHA ${sheet.page + 1}/${doc.bufferedPageRange().count}`, sheet.x, sheet.y, { width: sheet.width, size: 8, align: 'center' }) }
  if (cancelled) paper.stamp('CANCELADA'); else if (note.test) paper.stamp('SEM VALOR')
  return paper.finish()
}

async function danfse(note, { cancelled }) {
  const paper = start(`NFS-e ${note.number}`), { doc, write, heading, row } = paper, { issuer, recipient, service } = note, right = { align: 'right' }
  let y = TOP
  doc.rect(LEFT, y, WIDTH, 44).stroke()
  write('DANFSe', LEFT, y + 6, { width: WIDTH, size: 15, font: 'bold', align: 'center' })
  write('Documento Auxiliar da Nota Fiscal de Serviço Eletrônica', LEFT, y + 25, { width: WIDTH, size: 9, align: 'center' })
  y += 44
  y = row(y, 24, [[1, 'CHAVE DE ACESSO DA NFS-e (consulta em www.nfse.gov.br/ConsultaPublica)', groups(note.accessKey), { font: 'bold', size: 9 }]])
  y = row(y, 24, [[1, 'NÚMERO DA NFS-e', note.number, { font: 'bold' }], [1, 'COMPETÊNCIA', day(service.competence)], [1.3, 'EMISSÃO', [day(note.issuedAt), hour(note.issuedAt)].filter(Boolean).join(' ')], [1.3, 'NÚMERO E SÉRIE DA DPS', service.dps]])
  const person = (title, item) => {
    heading(title, y + 4); y += 14
    y = row(y, 24, [[60, 'NOME / RAZÃO SOCIAL', item?.name], [22, 'CNPJ / CPF', documentText(item?.document)], [18, 'INSCRIÇÃO MUNICIPAL', item?.cityRegistration]])
    y = row(y, 24, [[48, 'ENDEREÇO', [item?.street, item?.district].filter(Boolean).join(' - ')], [26, 'MUNICÍPIO / UF', [item?.city || item?.cityCode, item?.state].filter(Boolean).join(' - ')], [12, 'CEP', zip(item?.zip)], [14, 'TELEFONE', phone(item?.phone)]])
    if (item?.email) y = row(y, 24, [[1, 'E-MAIL', item.email]])
  }
  person('PRESTADOR DO SERVIÇO', issuer); person('TOMADOR DO SERVIÇO', recipient)
  heading('SERVIÇO PRESTADO', y + 4); y += 14
  y = row(y, 24, [[1, 'CÓDIGO DE TRIBUTAÇÃO NACIONAL', [service.code, service.codeName].filter(Boolean).join(' - '), { size: 8 }]])
  if (service.cityCode || service.cityCodeName) y = row(y, 24, [[1, 'CÓDIGO DE TRIBUTAÇÃO MUNICIPAL', [service.cityCode, service.cityCodeName].filter(Boolean).join(' - '), { size: 8 }]])
  y = row(y, 24, [[1, 'LOCAL DA PRESTAÇÃO', service.place], [1, 'MUNICÍPIO DE INCIDÊNCIA DO ISS', service.taxPlace], [1, 'CÓDIGO NBS', service.nbs]])
  // Long texts go on to other pages.
  const block = (label, text) => {
    let rest = String(text || '')
    do {
      const room = BOTTOM - y - 14
      if (room < 40) { doc.addPage(); doc.lineWidth(0.6).strokeColor('#222').fillColor('#111'); y = TOP; continue }
      doc.font('regular').fontSize(8.5)
      let part = rest
      if (doc.heightOfString(part || ' ', { width: WIDTH - 10 }) > room) {
        let low = 0, high = part.length
        while (low < high - 1) { const middle = (low + high) >> 1; if (doc.heightOfString(part.slice(0, middle), { width: WIDTH - 10 }) <= room) low = middle; else high = middle }
        part = part.slice(0, Math.max(1, part.lastIndexOf(' ', low) > low - 80 ? part.lastIndexOf(' ', low) : low))
      }
      const height = doc.heightOfString(part || ' ', { width: WIDTH - 10 }) + 15
      doc.rect(LEFT, y, WIDTH, height).stroke(); write(label, LEFT + 3, y + 1.5, { width: WIDTH - 6, size: 5.6 })
      write(part, LEFT + 5, y + 10, { width: WIDTH - 10, size: 8.5, height: height - 8 })
      y += height; rest = rest.slice(part.length).trimStart()
    } while (rest)
  }
  block('DESCRIÇÃO DO SERVIÇO', service.description)
  if (y + 110 > BOTTOM) { doc.addPage(); doc.lineWidth(0.6).strokeColor('#222').fillColor('#111'); y = TOP }
  heading('TRIBUTAÇÃO E VALORES', y + 4); y += 14
  y = row(y, 24, [[1.3, 'TRIBUTAÇÃO DO ISS', service.issRule], [1.3, 'RETENÇÃO DO ISS', service.issRetention], [1, 'BASE DE CÁLCULO DO ISS', brl(service.issBaseCents), right], [0.8, 'ALÍQUOTA (%)', decimals(service.issRate, 2), right], [1, 'VALOR DO ISS', brl(service.issCents), right]])
  const others = note.totals.filter(([label]) => !['Serviço', 'ISS'].includes(label))
  for (let index = 0; index < others.length; index += 4) y = row(y, 24, Array.from({ length: 4 }, (_, column) => { const item = others[index + column]; return [1, item ? item[0].toUpperCase() : '', item ? brl(item[1]) : '', right] }))
  y = row(y, 28, [[1, 'VALOR DO SERVIÇO (R$)', brl(note.valueCents), { ...right, font: 'bold', size: 11 }], [1, 'TOTAL DE RETENÇÕES (R$)', brl(note.retainedCents), { ...right, size: 11 }], [1, 'VALOR LÍQUIDO DA NOTA (R$)', brl(note.netCents || note.valueCents), { ...right, font: 'bold', size: 11 }]])
  if (note.notes) { heading('INFORMAÇÕES COMPLEMENTARES', y + 4); y += 14; block('', note.notes) }
  if (cancelled) paper.stamp('CANCELADA'); else if (note.test) paper.stamp('SEM VALOR')
  return paper.finish()
}

export const receivedInvoicePdf = (note, options = {}) => note.kind === 'nfse' ? danfse(note, options) : danfe(note, options)
