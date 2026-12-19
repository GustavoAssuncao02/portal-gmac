import { createHash, createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import tls from 'node:tls'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { childrenOf, escapeXml, find, parseXml, textOf } from './xml.js'

// The services that deliver the notes issued to a company, always over a connection identified by its certificate:
// - NF-e: NFeDistribuicaoDFe (NT 2014.002). Each delivery brings up to 50 files after the last number received (NSU);
// - NFS-e: the national data environment (ADN), with the same numbering of its own;
// - "Ciência da Operação": the company tells the authority that it knows of the note, and only then the whole file of an NF-e
//   is delivered. It is a fiscal act of the company: it only goes when somebody asks for it on the screen.
const NFE = 'http://www.portalfiscal.inf.br/nfe'
const DISTRIBUTION = `${NFE}/wsdl/NFeDistribuicaoDFe`, EVENT = `${NFE}/wsdl/NFeRecepcaoEvento4`
const states = { RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29, MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53 }
const TIMEOUT = 60000, LIMIT = 40 * 1024 * 1024
const authorities = [...tls.rootCertificates, readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'fiscal', 'root-yr.pem'), 'utf8')]
const offline = (detail) => Object.assign(new Error(detail), { offline: true })

function send(certificate, { host, route, method = 'GET', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const request = https.request({ host, path: route, method, headers: { ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) }, key: certificate.keyPem, cert: certificate.certificatePem + certificate.chainPem, ca: authorities, agent: false, timeout: TIMEOUT }, (response) => {
      const parts = []
      let size = 0
      response.on('data', (part) => { size += part.length; if (size > LIMIT) request.destroy(offline('A resposta do serviço passou do limite.')); else parts.push(part) })
      response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(parts).toString('utf8') }))
      response.on('error', (error) => reject(offline(error.message)))
    })
    request.on('timeout', () => request.destroy(offline('O serviço não respondeu a tempo.')))
    request.on('error', (error) => reject(error.offline ? error : offline(error.code || error.message)))
    if (body) request.write(body)
    request.end()
  })
}
// The national NFS-e drops a connection now and then, and answers right after: the same question goes again.
export async function insist(task, { times = 3, pauseMs = 1500 } = {}) {
  for (let turn = 1; ; turn += 1) {
    try { return await task() } catch (error) {
      if (turn >= times || !/ECONNRESET|ECONNREFUSED|EPIPE|socket hang up/.test(error.message)) throw error
      await new Promise((resolve) => setTimeout(resolve, turn * pauseMs))
    }
  }
}
async function soap(certificate, host, route, action, content) {
  const body = `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>${content}</soap12:Body></soap12:Envelope>`
  const { status, text } = await send(certificate, { host, route, method: 'POST', headers: { 'Content-Type': `application/soap+xml; charset=utf-8; action="${action}"` }, body })
  try { return parseXml(text) } catch { throw offline(`O serviço respondeu ${status}.`) }
}

// cStat 137: nothing new; 138: files delivered; 656: asked too often (the answer brings the last number, to go on from it).
export function readDelivery(node) {
  const answer = find(node, 'retDistDFeInt')
  if (!answer) throw offline(textOf(find(node, 'Text')) || 'Resposta inesperada do serviço.')
  return {
    status: textOf(answer, 'cStat'), message: textOf(answer, 'xMotivo'), lastNsu: Number(textOf(answer, 'ultNSU')) || 0, topNsu: Number(textOf(answer, 'maxNSU')) || 0,
    documents: childrenOf(find(answer, 'loteDistDFeInt'), 'docZip').map((item) => ({ nsu: Number(item.attributes.NSU) || 0, xml: gunzipSync(Buffer.from(item.text, 'base64')).toString('utf8') })),
  }
}
// The answer of the ADN is JSON: 404 with the code E2220 (or E2230) means nothing new.
export function readServiceDelivery({ status, text }) {
  let answer
  try { answer = JSON.parse(text) } catch { throw offline(`O serviço respondeu ${status}.`) }
  const list = answer.LoteDFe || answer.loteDFe || [], errors = answer.Erros || answer.erros || [], first = errors[0], code = first?.Codigo || first?.codigo || ''
  const documents = list.filter((item) => item.ArquivoXml || item.arquivoXml).map((item) => ({ nsu: Number(item.NSU ?? item.nsu) || 0, xml: gunzipSync(Buffer.from(item.ArquivoXml || item.arquivoXml, 'base64')).toString('utf8') }))
  const nothing = !documents.length && (['E2220', 'E2230'].includes(code) || (!code && status < 500))
  return { status: documents.length ? '138' : nothing ? '137' : code || String(status), message: documents.length || nothing ? '' : first?.Descricao || first?.descricao || `O serviço respondeu ${status}.`, documents }
}

const root64 = (text) => createHash('sha1').update(text, 'utf8').digest('base64')
// The signed event. The text is written already in its canonical form (C14N), so what is signed is what is sent.
export function awarenessEvent(certificate, { cnpj, accessKey, at = new Date(), environment = 1 }) {
  const id = `ID210210${accessKey}01`, moment = `${new Date(at.getTime() - 3 * 3600000).toISOString().slice(0, 19)}-03:00`
  const info = (namespace) => `<infEvento${namespace} Id="${id}"><cOrgao>91</cOrgao><tpAmb>${environment}</tpAmb><CNPJ>${escapeXml(cnpj)}</CNPJ><chNFe>${escapeXml(accessKey)}</chNFe><dhEvento>${moment}</dhEvento><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Ciencia da Operacao</descEvento></detEvento></infEvento>`
  const signedInfo = (namespace) => `<SignedInfo${namespace}><CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></CanonicalizationMethod><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod><Reference URI="#${id}"><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform><Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></Transform></Transforms><DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod><DigestValue>${root64(info(` xmlns="${NFE}"`))}</DigestValue></Reference></SignedInfo>`
  const signature = createSign('RSA-SHA1').update(signedInfo(' xmlns="http://www.w3.org/2000/09/xmldsig#"'), 'utf8').sign(certificate.keyPem, 'base64')
  const publicPart = certificate.certificatePem.replace(/-----[^-]+-----|\s/g, '')
  return `<envEvento xmlns="${NFE}" versao="1.00"><idLote>${at.getTime()}</idLote><evento versao="1.00">${info('')}<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">${signedInfo('')}<SignatureValue>${signature}</SignatureValue><KeyInfo><X509Data><X509Certificate>${publicPart}</X509Certificate></X509Data></KeyInfo></Signature></evento></envEvento>`
}

const pad = (nsu) => String(nsu || 0).padStart(15, '0')
async function distribution(certificate, { cnpj, state }, query) {
  const author = states[state] ? `<cUFAutor>${states[state]}</cUFAutor>` : ''
  return readDelivery(await soap(certificate, 'www1.nfe.fazenda.gov.br', '/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx', `${DISTRIBUTION}/nfeDistDFeInteresse`,
    `<nfeDistDFeInteresse xmlns="${DISTRIBUTION}"><nfeDadosMsg><distDFeInt xmlns="${NFE}" versao="1.01"><tpAmb>1</tpAmb>${author}<CNPJ>${escapeXml(cnpj)}</CNPJ>${query}</distDFeInt></nfeDadosMsg></nfeDistDFeInteresse>`))
}
export const fiscalServices = {
  nfe: (certificate, company, nsu) => distribution(certificate, company, `<distNSU><ultNSU>${pad(nsu)}</ultNSU></distNSU>`),
  nfeByKey: (certificate, company, accessKey) => distribution(certificate, company, `<consChNFe><chNFe>${escapeXml(accessKey)}</chNFe></consChNFe>`),
  async nfse(certificate, company, nsu) {
    const answer = readServiceDelivery(await insist(() => send(certificate, { host: 'adn.nfse.gov.br', route: `/contribuintes/DFe/${Number(nsu) || 0}?cnpjConsulta=${encodeURIComponent(company.cnpj)}&lote=true`, headers: { Accept: 'application/json' } })))
    return { ...answer, lastNsu: Math.max(Number(nsu) || 0, ...answer.documents.map((item) => item.nsu)), topNsu: 0 }
  },
  // { status, message }: 135 and 136, registered; 573, it was already there.
  async awareness(certificate, company, accessKey) {
    const answer = await soap(certificate, 'www.nfe.fazenda.gov.br', '/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx', `${EVENT}/nfeRecepcaoEventoNF`, `<nfeDadosMsg xmlns="${EVENT}">${awarenessEvent(certificate, { cnpj: company.cnpj, accessKey })}</nfeDadosMsg>`)
    const result = find(answer, 'retEvento') ? find(find(answer, 'retEvento'), 'infEvento') : find(answer, 'retEnvEvento')
    if (!result) throw offline(textOf(find(answer, 'Text')) || 'Resposta inesperada do serviço.')
    return { status: textOf(result, 'cStat'), message: textOf(result, 'xMotivo') }
  },
}
