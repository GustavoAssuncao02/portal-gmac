import { generateKeyPairSync } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import forge from 'node-forge'

// Invented notes and an invented certificate for the tests of Notas fiscais recebidas: no real company, key or certificate.
export const company = { cnpj: '11222333000181', name: 'EMPRESA DE TESTE LTDA' }
const keys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' } })
export function certificateFile({ cnpj = company.cnpj, name = company.name, password = 'senha-teste', validTo = new Date(Date.now() + 200 * 86400000), algorithm = '3des' } = {}) {
  const certificate = forge.pki.createCertificate(), key = forge.pki.privateKeyFromPem(keys.privateKey)
  certificate.publicKey = forge.pki.publicKeyFromPem(keys.publicKey)
  certificate.serialNumber = '01'; certificate.validity.notBefore = new Date(Date.now() - 400 * 86400000); certificate.validity.notAfter = validTo
  const subject = [{ name: 'countryName', value: 'BR' }, { shortName: 'ST', value: 'BA' }, { name: 'commonName', value: cnpj ? `${name}:${cnpj}` : name }]
  certificate.setSubject(subject); certificate.setIssuer(subject); certificate.sign(key, forge.md.sha256.create())
  return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(key, [certificate], password, { algorithm })).getBytes(), 'binary')
}

const NFE = 'http://www.portalfiscal.inf.br/nfe'
const reais = (cents) => (cents / 100).toFixed(2)
export const nfeKey = (number) => `29181299888777000166550010${String(number).padStart(8, '0')}1234567890`
const defaults = { number: 4955, issuer: 'FORNECEDOR DE AÇO & CIA LTDA', issuerDocument: '99888777000166', issuedAt: '2026-12-18T09:30:00-03:00', cents: 125050 }
const xmlText = (text) => text.replace('&', '&amp;')

export const summary = (fields = {}) => {
  const note = { ...defaults, situation: 1, ...fields }
  return `<resNFe xmlns="${NFE}" versao="1.01"><chNFe>${nfeKey(note.number)}</chNFe><CNPJ>${note.issuerDocument}</CNPJ><xNome>${xmlText(note.issuer)}</xNome><IE>123456</IE><dhEmi>${note.issuedAt}</dhEmi><tpNF>1</tpNF><vNF>${reais(note.cents)}</vNF><digVal>abc=</digVal><dhRecbto>${note.issuedAt}</dhRecbto><nProt>129260000000001</nProt><cSitNFe>${note.situation}</cSitNFe></resNFe>`
}

export const wholeNote = (fields = {}) => {
  const note = { ...defaults, recipient: company.cnpj, products: 2, installments: 2, dueDates: null, payment: '15', notes: 'Pedido de compra 1234; Entregar na portaria 2', ...fields }
  const each = Math.floor(note.cents / note.products)
  const items = Array.from({ length: note.products }, (_, index) => [
    `<det nItem="${index + 1}"><prod><cProd>A${100 + index}</cProd><cEAN>SEM GTIN</cEAN><xProd>BARRA REDONDA DE AÇO SAE 1045 ${index + 1}" LAMINADA</xProd><NCM>72149910</NCM><CFOP>5102</CFOP><uCom>KG</uCom><qCom>10.5000</qCom><vUnCom>${(each / 1050).toFixed(10)}</vUnCom><vProd>${reais(index ? each : note.cents - each * (note.products - 1))}</vProd></prod>`,
    `<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>${reais(each)}</vBC><pICMS>20.50</pICMS><vICMS>${reais(Math.round(each * 0.205))}</vICMS></ICMS00></ICMS><IPI><IPITrib><CST>50</CST><pIPI>0.00</pIPI><vIPI>0.00</vIPI></IPITrib></IPI></imposto>`,
    `${index ? '' : '<infAdProd>Corrida 88123</infAdProd>'}</det>`,
  ].join('')).join('')
  const dueDates = note.dueDates || Array.from({ length: note.installments }, (_, index) => `2027-0${index + 1}-18`)
  const bills = dueDates.map((day, index) => `<dup><nDup>00${index + 1}</nDup><dVenc>${day}</dVenc><vDup>${reais(Math.round(note.cents / dueDates.length))}</vDup></dup>`).join('')
  return [
    `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NFE}" versao="4.00"><NFe xmlns="${NFE}"><infNFe Id="NFe${nfeKey(note.number)}" versao="4.00">`,
    `<ide><cUF>29</cUF><natOp>VENDA DE MERCADORIA</natOp><mod>55</mod><serie>1</serie><nNF>${note.number}</nNF><dhEmi>${note.issuedAt}</dhEmi><dhSaiEnt>2026-12-18T10:00:00-03:00</dhSaiEnt><tpNF>1</tpNF><tpAmb>1</tpAmb></ide>`,
    `<emit><CNPJ>${note.issuerDocument}</CNPJ><xNome>${xmlText(note.issuer)}</xNome><enderEmit><xLgr>RUA DO AÇO</xLgr><nro>100</nro><xBairro>CENTRO</xBairro><cMun>2910800</cMun><xMun>FEIRA DE SANTANA</xMun><UF>BA</UF><CEP>44000000</CEP><fone>7530001000</fone></enderEmit><IE>123456</IE></emit>`,
    `<dest><CNPJ>${note.recipient}</CNPJ><xNome>${company.name}</xNome><enderDest><xLgr>AV DOS TESTES</xLgr><nro>200</nro><xBairro>INDUSTRIAL</xBairro><cMun>2910800</cMun><xMun>FEIRA DE SANTANA</xMun><UF>BA</UF><CEP>44010000</CEP></enderDest><IE>654321</IE></dest>`,
    items,
    `<total><ICMSTot><vBC>${reais(note.cents)}</vBC><vICMS>${reais(Math.round(note.cents * 0.205))}</vICMS><vBCST>0.00</vBCST><vST>0.00</vST><vProd>${reais(note.cents)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vIPI>0.00</vIPI><vPIS>8.10</vPIS><vCOFINS>37.50</vCOFINS><vOutro>0.00</vOutro><vNF>${reais(note.cents)}</vNF></ICMSTot></total>`,
    '<transp><modFrete>1</modFrete><transporta><xNome>TRANSPORTES TESTE</xNome></transporta><vol><qVol>3</qVol><esp>FARDO</esp><pesoL>21.000</pesoL><pesoB>22.500</pesoB></vol></transp>',
    `<cobr>${bills}</cobr><pag><detPag><tPag>${note.payment}</tPag><vPag>${reais(note.cents)}</vPag></detPag></pag><infAdic><infCpl>${note.notes}</infCpl></infAdic></infNFe></NFe>`,
    `<protNFe versao="4.00"><infProt><chNFe>${nfeKey(note.number)}</chNFe><dhRecbto>2026-12-18T09:31:00-03:00</dhRecbto><nProt>129260000000001</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`,
  ].join('')
}

export const cancellation = (number = defaults.number) => [
  `<procEventoNFe xmlns="${NFE}" versao="1.00"><evento versao="1.00"><infEvento Id="ID1"><cOrgao>29</cOrgao><chNFe>${nfeKey(number)}</chNFe><dhEvento>2026-12-18T15:00:00-03:00</dhEvento><tpEvento>110111</tpEvento>`,
  '<detEvento versao="1.00"><descEvento>Cancelamento</descEvento><xJust>Pedido lançado em duplicidade</xJust></detEvento></infEvento></evento>',
  '<retEvento versao="1.00"><infEvento><cStat>135</cStat><nProt>129260000000099</nProt></infEvento></retEvento></procEventoNFe>',
].join('')

const NFSE = 'http://www.sped.fazenda.gov.br/nfse'
export const serviceKey = (number) => `29108001199888777000166${String(number).padStart(27, '0')}`
export const serviceNote = (fields = {}) => {
  const note = { number: 321, issuer: 'CONSULTORIA DE TESTE LTDA', cents: 80000, net: 76000, recipient: company.cnpj, competence: '2026-12-17', issRetention: 2, description: 'MANUTENÇÃO DA REDE ELÉTRICA DO GALPÃO 2 EM DEZEMBRO DE 2026', ...fields }
  return [
    `<?xml version="1.0" encoding="utf-8"?><NFSe versao="1.01" xmlns="${NFSE}"><infNFSe Id="NFS${serviceKey(note.number)}"><xLocEmi>Feira de Santana</xLocEmi><xLocPrestacao>Feira de Santana</xLocPrestacao><nNFSe>${note.number}</nNFSe><xLocIncid>Feira de Santana</xLocIncid><xTribNac>Reparação e manutenção elétrica</xTribNac><cStat>100</cStat><dhProc>2026-12-17T14:00:05-03:00</dhProc><nDFSe>777</nDFSe>`,
    `<emit><CNPJ>99888777000166</CNPJ><IM>5566</IM><xNome>${note.issuer}</xNome><enderNac><xLgr>RUA B</xLgr><nro>10</nro><xBairro>CENTRO</xBairro><cMun>2910800</cMun><UF>BA</UF><CEP>44000100</CEP></enderNac><email>nf@exemplo.com</email></emit>`,
    `<valores><vBC>${reais(note.cents)}</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>${reais(note.cents * 0.05)}</vISSQN><vTotalRet>${reais(note.cents - note.net)}</vTotalRet><vLiq>${reais(note.net)}</vLiq></valores>`,
    `<DPS versao="1.01"><infDPS Id="DPS1"><tpAmb>1</tpAmb><dhEmi>2026-12-17T14:00:00-03:00</dhEmi><serie>1</serie><nDPS>88</nDPS><dCompet>${note.competence}</dCompet><prest><CNPJ>99888777000166</CNPJ></prest>`,
    `<toma><CNPJ>${note.recipient}</CNPJ><xNome>${company.name}</xNome><end><endNac><cMun>2910800</cMun><CEP>44010000</CEP></endNac><xLgr>AV DOS TESTES</xLgr><nro>200</nro><xBairro>INDUSTRIAL</xBairro></end></toma>`,
    `<serv><cServ><cTribNac>140101</cTribNac><xDescServ>${note.description}</xDescServ></cServ></serv><valores><vServPrest><vServ>${reais(note.cents)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>${note.issRetention}</tpRetISSQN></tribMun></trib></valores></infDPS></DPS></infNFSe></NFSe>`,
  ].join('')
}
export const serviceCancellation = (number = 321) => `<evento versao="1.01" xmlns="${NFSE}"><infEvento Id="EVT1"><dhProc>2026-12-18T11:00:00-03:00</dhProc><pedRegEvento versao="1.01"><infPedReg Id="PRE1"><dhEvento>2026-12-18T10:59:00-03:00</dhEvento><chNFSe>${serviceKey(number)}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo><xMotivo>Erro na emissão</xMotivo></e101101></infPedReg></pedRegEvento></infEvento></evento>`

// The answer of SEFAZ as it comes over the line.
export const distributionAnswer = (documents, { status = '138', last, top }) => {
  const lot = documents.map(([nsu, xml]) => `<docZip NSU="${String(nsu).padStart(15, '0')}" schema="x">${gzipSync(Buffer.from(xml)).toString('base64')}</docZip>`).join('')
  return [
    `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDistDFeInteresseResponse xmlns="${NFE}/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult><retDistDFeInt versao="1.01" xmlns="${NFE}">`,
    `<tpAmb>1</tpAmb><verAplic>1</verAplic><cStat>${status}</cStat><xMotivo>Documento(s) localizado(s)</xMotivo><dhResp>2026-12-18T10:00:00-03:00</dhResp><ultNSU>${String(last).padStart(15, '0')}</ultNSU><maxNSU>${String(top).padStart(15, '0')}</maxNSU>`,
    `${lot ? `<loteDistDFeInt>${lot}</loteDistDFeInt>` : ''}</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`,
  ].join('')
}
