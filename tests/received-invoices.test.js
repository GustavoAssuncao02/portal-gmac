import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createVerify, X509Certificate } from 'node:crypto'
import { createWorkflowFixture } from './workflowFixture.js'
import { cancellation, certificateFile, company, distributionAnswer, nfeKey, serviceCancellation, serviceKey, serviceNote, summary, wholeNote } from './receivedInvoiceSamples.js'
import { openCertificate, lockSecret, unlockSecret } from '../server/digitalCertificate.js'
import { awarenessEvent, insist, readDelivery, readServiceDelivery } from '../server/fiscalServices.js'
import { invoiceDetails, readDocument } from '../server/receivedInvoiceXml.js'
import { receivedInvoicePdf } from '../server/receivedInvoicePdf.js'
import { code128 } from '../server/code128.js'
import { child, find, parseXml, textOf } from '../server/xml.js'
import { MENU_GROUPS } from '../server/menuOrder.js'

// The CPF of a developer: only they add, renew and remove certificates.
const env = { DEMO_ADMIN_CPF: '02427847550', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }

test('Notas fiscais recebidas is in Gestão Financeira, right below Ajustes da DRE', () => {
  const { pages } = MENU_GROUPS.finance
  assert.equal(pages[pages.indexOf('Ajustes da DRE') + 1], 'Notas fiscais recebidas')
})

test('the certificate: old and new ciphers, wrong password, wrong file, and the key kept encrypted', () => {
  for (const algorithm of ['3des', 'aes256']) {
    const item = openCertificate(certificateFile({ algorithm }), 'senha-teste')
    assert.deepEqual([item.cnpj, item.name, item.state], [company.cnpj, company.name, 'BA'])
    const locked = lockSecret(item, { SESSION_SECRET: 'um' })
    assert.ok(!locked.includes('PRIVATE KEY'))
    assert.equal(unlockSecret(locked, { SESSION_SECRET: 'um' }).keyPem, item.keyPem)
    assert.throws(() => unlockSecret(locked, { SESSION_SECRET: 'outro' }), /precisa ser cadastrado novamente/)
  }
  assert.throws(() => openCertificate(certificateFile(), 'errada'), /senha do certificado não confere/)
  assert.throws(() => openCertificate(Buffer.from('não é um certificado'), 'x'), /não é um certificado digital A1/)
  assert.throws(() => openCertificate(certificateFile({ cnpj: '' }), 'senha-teste'), /não é de uma empresa/)
  assert.throws(() => lockSecret({}, {}), /SESSION_SECRET/)
})

test('the XML reader: entities, CDATA, prefixes, and a broken file refused', () => {
  const node = parseXml('<?xml version="1.0"?><a x="1 &amp; 2"><ns:b>Aço &lt;3&#34; &#xE9;</ns:b><c/><b><![CDATA[a<b]]></b></a>')
  assert.deepEqual([node.attributes.x, textOf(node, 'b'), node.children[2].text, child(node, 'x/y')], ['1 & 2', 'Aço <3" é', 'a<b', undefined])
  for (const wrong of ['', 'texto', '<a><b></a>', '<a>', '<a></a><']) assert.throws(() => parseXml(wrong))
})

test('the files of a delivery: summary, whole note, service note and events', () => {
  const brief = readDocument(summary())
  assert.deepEqual([brief.kind, brief.complete, brief.number, brief.series, brief.issuerName, brief.valueCents, brief.status], ['nfe', false, '4955', '1', 'FORNECEDOR DE AÇO & CIA LTDA', 125050, 'authorized'])
  assert.equal(readDocument(summary({ situation: 3 })).status, 'cancelled')
  const whole = invoiceDetails(wholeNote())
  assert.deepEqual([whole.accessKey, whole.number, whole.valueCents, whole.items.length, whole.installments.length, whole.payments[0].label], [nfeKey(4955), '4955', 125050, 2, 2, 'Boleto bancário'])
  assert.equal(whole.items.reduce((sum, item) => sum + item.totalCents, 0), 125050)
  assert.equal(whole.notes, 'Pedido de compra 1234\nEntregar na portaria 2')
  const service = invoiceDetails(serviceNote())
  assert.deepEqual([service.accessKey, service.number, service.valueCents, service.netCents, service.service.issRetention, service.recipient.document], [serviceKey(321), '321', 80000, 76000, 'Retido pelo tomador', company.cnpj])
  assert.deepEqual([readDocument(cancellation()).cancels, readDocument(cancellation()).text], [true, 'Pedido lançado em duplicidade'])
  assert.deepEqual([readDocument(serviceCancellation()).accessKey, readDocument(serviceCancellation()).cancels], [serviceKey(321), true])
  assert.equal(readDocument('<outro><x/></outro>'), null)
})

test('the answers of SEFAZ and of the national NFS-e', () => {
  const answer = readDelivery(parseXml(distributionAnswer([[7, summary()], [8, cancellation()]], { last: 8, top: 20 })))
  assert.deepEqual([answer.status, answer.lastNsu, answer.topNsu, answer.documents.map((item) => item.nsu)], ['138', 8, 20, [7, 8]])
  assert.equal(readDocument(answer.documents[0].xml).number, '4955')
  assert.throws(() => readDelivery(parseXml('<a/>')), (error) => error.offline)
  const empty = { StatusProcessamento: 'NENHUM_DOCUMENTO_LOCALIZADO', LoteDFe: [], Erros: [{ Codigo: 'E2220', Descricao: 'Nenhum documento localizado' }] }
  assert.equal(readServiceDelivery({ status: 404, text: JSON.stringify(empty) }).status, '137')
  assert.deepEqual(readServiceDelivery({ status: 400, text: JSON.stringify({ Erros: [{ Codigo: 'E2213', Descricao: 'Certificado de transmissão expirado.' }] }) }), { status: 'E2213', message: 'Certificado de transmissão expirado.', documents: [] })
  assert.throws(() => readServiceDelivery({ status: 502, text: '<html>' }), (error) => error.offline)
})

test('a dropped connection is tried again; any other failure is not', async () => {
  const run = async (messages) => { let turns = 0; const result = await insist(async () => { const message = messages[turns]; turns += 1; if (message) throw new Error(message); return 'ok' }, { pauseMs: 1 }).catch((error) => error.message); return [result, turns] }
  assert.deepEqual(await run(['ECONNRESET', 'socket hang up', '']), ['ok', 3])
  assert.deepEqual(await run(['ECONNRESET', 'ECONNRESET', 'ECONNRESET', '']), ['ECONNRESET', 3])
  assert.deepEqual(await run(['O serviço não respondeu a tempo.', '']), ['O serviço não respondeu a tempo.', 1])
})

test('the Ciência da Operação goes signed by the company over exactly what is sent', () => {
  const certificate = openCertificate(certificateFile(), 'senha-teste')
  const xml = awarenessEvent(certificate, { cnpj: company.cnpj, accessKey: nfeKey(4955), at: new Date('2026-12-18T15:00:00Z') })
  const node = parseXml(xml)
  assert.deepEqual([textOf(find(node, 'infEvento'), 'tpEvento'), textOf(find(node, 'infEvento'), 'dhEvento'), textOf(find(node, 'infEvento'), 'chNFe')], ['210210', '2026-12-18T12:00:00-03:00', nfeKey(4955)])
  // The canonical form of each part: as it is in the file, with the namespace it inherits written on it.
  const info = /<infEvento .*<\/infEvento>/.exec(xml)[0].replace('<infEvento ', '<infEvento xmlns="http://www.portalfiscal.inf.br/nfe" ')
  assert.equal(createHash('sha1').update(info, 'utf8').digest('base64'), textOf(find(node, 'DigestValue')))
  const signed = /<SignedInfo>.*<\/SignedInfo>/.exec(xml)[0].replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">')
  const own = new X509Certificate(Buffer.from(textOf(find(node, 'X509Certificate')), 'base64'))
  assert.equal(createVerify('RSA-SHA1').update(signed, 'utf8').verify(own.publicKey, textOf(find(node, 'SignatureValue')), 'base64'), true)
})

test('the bar code of the key: pairs of digits, and letters of an alphanumeric CNPJ', () => {
  const total = (text) => code128(text).reduce((sum, size) => sum + size, 0)
  assert.equal(total('0'.repeat(44)), 24 * 11 + 13)
  assert.deepEqual(code128('12').slice(0, 12), [2, 1, 1, 2, 3, 2, 1, 1, 2, 2, 3, 2], 'start C and the pair 12')
  assert.equal(total('12AB'), 6 * 11 + 13, 'start C, 12, to B, A, B, check')
})

test('the PDF of each note, with pages for a long one', async () => {
  const pages = (buffer) => (buffer.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length
  const short = await receivedInvoicePdf(invoiceDetails(wholeNote()))
  assert.deepEqual([short.subarray(0, 5).toString(), pages(short)], ['%PDF-', 1])
  assert.ok(pages(await receivedInvoicePdf(invoiceDetails(wholeNote({ products: 120 })), { cancelled: true })) >= 3)
  assert.equal(pages(await receivedInvoicePdf(invoiceDetails(serviceNote()))), 1)
  assert.ok(pages(await receivedInvoicePdf(invoiceDetails(serviceNote({ description: 'SERVIÇO DE MANUTENÇÃO ELÉTRICA E MECÂNICA. '.repeat(400) })))) >= 2)
})

async function setup(t, services, start = Date.parse('2026-12-18T13:00:00Z')) {
  const clock = { at: start }, calls = []
  const named = Object.fromEntries(['nfe', 'nfeByKey', 'nfse', 'awareness'].map((name) => [name, async (certificate, item, value) => {
    calls.push([name, item.cnpj, value])
    assert.match(certificate.keyPem, /PRIVATE KEY/)
    return services[name] ? services[name](value, calls) : { status: '137', lastNsu: value, topNsu: value, documents: [] }
  }]))
  const f = await createWorkflowFixture({ accountsEnv: env, invoiceServices: named, invoiceClock: () => clock.at })
  t.after(() => f.close())
  const admin = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method = 'GET', body) => f.request(`/received-invoices${route}`, method, body, { Authorization: `Bearer ${admin}` })
  const raw = (route, body) => fetch(`${f.url}/api/received-invoices${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${admin}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })
  const add = async (fields) => { const answer = await api('/certificates', 'POST', { file: certificateFile(fields).toString('base64'), password: 'senha-teste' }); await f.receivedInvoicesSweep(); return answer }
  return { f, api, raw, add, clock, calls }
}
const deliver = (documents, lastNsu, topNsu = lastNsu) => ({ status: '138', documents: documents.map((xml, index) => ({ nsu: index + 1, xml })), lastNsu, topNsu })
const nothing = (nsu) => ({ status: '137', documents: [], lastNsu: nsu, topNsu: nsu })

test('the notes arrive in rounds, are asked again only after an hour, and a whole note takes the place of its summary', async (t) => {
  const lots = { 0: deliver([summary(), summary({ number: 5000, cents: 999 })], 50, 60), 50: deliver([cancellation(5000), 'lixo', wholeNote({ number: 70, recipient: '55444333000122' })], 60, 60), 60: deliver([wholeNote()], 61, 61) }
  const { api, add, clock, calls, f } = await setup(t, {
    nfe: (nsu) => lots[nsu] || nothing(nsu),
    nfse: (nsu) => nsu ? nothing(nsu) : { ...deliver([serviceNote(), serviceNote({ number: 9, recipient: '55444333000122' })], 2), topNsu: 0 },
  })
  assert.equal((await api('/refresh', 'POST', {})).status, 409, 'no certificate yet')
  assert.equal((await add()).status, 201)
  let { items, companies } = (await api('')).data
  assert.deepEqual(items.map((item) => [item.number, item.kind, item.status, item.complete]).sort(), [['321', 'nfse', 'authorized', true], ['4955', 'nfe', 'authorized', false], ['5000', 'nfe', 'cancelled', false]], 'what is not issued to the company stays out, and a file that cannot be read does not stop the others')
  assert.deepEqual(calls.filter(([name]) => name === 'nfe').map(([, , nsu]) => nsu), [0, 50])
  assert.equal(companies[0].nfe.nextAt, '2026-12-18T14:01:00.000Z')
  assert.equal(JSON.stringify(companies).includes('secret'), false)

  // Before the hour nobody asks SEFAZ, not even "Atualizar"; the service notes may be asked.
  const asked = calls.length
  clock.at += 5 * 60000
  const early = (await api('/refresh', 'POST', {})).data
  assert.deepEqual(calls.slice(asked).map(([name]) => name), ['nfse'])
  assert.match(early.message, /próxima consulta de NF-e é às 11:01/)
  const again = (await api('/refresh', 'POST', {})).data
  assert.match(again.message, /Já atualizado\. A SEFAZ permite a próxima consulta às 11:01/)
  clock.at = Date.parse('2026-12-18T14:01:30Z')
  await f.receivedInvoicesSweep()
  items = (await api('')).data.items
  assert.equal(items.length, 3, 'the same note, not another one')
  const note = items.find((item) => item.number === '4955')
  assert.equal(note.complete, true)
  const detail = (await api(`/${note.id}`)).data.item
  assert.deepEqual([detail.details.items.length, detail.details.issuer.city, detail.companyName], [2, 'FEIRA DE SANTANA', company.name])
})

test('a SEFAZ that asks to wait, one that is out, and an expired certificate', async (t) => {
  let mode = 'busy'
  const { api, add, clock, calls, f } = await setup(t, {
    nfe: (nsu) => {
      if (mode === 'out') throw Object.assign(new Error('ETIMEDOUT'), { offline: true })
      return mode === 'busy' ? { status: '656', message: 'Consumo Indevido', lastNsu: 900, topNsu: 0, documents: [] } : nothing(nsu)
    },
  })
  await add()
  let { nfe } = (await api('')).data.companies[0]
  assert.deepEqual([nfe.ok, nfe.nextAt], [false, '2026-12-18T14:01:00.000Z'])
  assert.match(nfe.message, /aguardar uma hora/)
  clock.at += 61 * 60000
  await f.receivedInvoicesSweep()
  mode = 'out'; clock.at += 61 * 60000
  await f.receivedInvoicesSweep()
  assert.deepEqual(calls.filter(([name]) => name === 'nfe').map(([, , nsu]) => nsu), [0, 0, 900], 'it insists once from the beginning, and then goes on from where the authority says the other system is')
  nfe = (await api('')).data.companies[0].nfe
  assert.equal(nfe.nextAt, '2026-12-18T15:12:00.000Z', 'a service that is out is tried again in ten minutes')
  mode = 'ok'; clock.at += 11 * 60000
  await f.receivedInvoicesSweep()
  nfe = (await api('')).data.companies[0].nfe
  assert.deepEqual([nfe.ok, nfe.message], [true, ''])
  clock.at += 400 * 86400000
  const before = calls.length
  await f.receivedInvoicesSweep()
  assert.equal(calls.length, before, 'an expired certificate asks for nothing')
  assert.equal((await api('')).data.companies[0].expired, true)
  assert.match((await api('/certificates', 'POST', { file: certificateFile().toString('base64'), password: 'senha-teste' })).data.message, /venceu em/)
  assert.equal((await api('/certificates', 'POST', { file: certificateFile().toString('base64'), password: 'x' })).status, 400)
})

test('the whole file is asked for only when somebody asks, and downloads of one or many', async (t) => {
  const { f, api, raw, add, calls } = await setup(t, {
    nfe: (nsu) => nsu ? nothing(nsu) : deliver([summary(), summary({ number: 5001 }), wholeNote({ number: 71 }), wholeNote({ number: 72 })], 4),
    nfse: (nsu) => nsu ? nothing(nsu) : { ...deliver([serviceNote()], 1), topNsu: 0 },
    awareness: (key) => key === nfeKey(5001) ? { status: '596', message: 'Rejeicao: Evento apresentado fora do prazo' } : { status: '135', message: 'Evento registrado' },
    nfeByKey: () => deliver([wholeNote()], 5),
  })
  await add()
  assert.equal(calls.some(([name]) => name === 'awareness'), false, 'never by itself')
  const items = (await api('')).data.items, idOf = (number) => items.find((item) => item.number === String(number)).id
  assert.equal((await raw(`/${idOf(4955)}/file.pdf`)).status, 409)
  assert.equal((await raw('/download', { ids: [idOf(4955)], format: 'pdf' })).status, 409)
  const { results } = (await api('/request-files', 'POST', { ids: [idOf(4955), idOf(5001), idOf(71)] })).data
  assert.deepEqual(results.map((item) => [item.id, item.ok, item.arrived ?? item.message]), [[idOf(4955), true, true], [idOf(5001), false, 'Rejeicao: Evento apresentado fora do prazo']])
  const after = (await api('')).data.items
  assert.deepEqual(after.filter((item) => item.requestedAt).map((item) => [item.number, item.complete, item.requestedBy]), [['4955', true, 'Gustavo']])

  const view = await raw(`/${idOf(4955)}/file.pdf`)
  assert.deepEqual([view.status, view.headers.get('content-type')], [200, 'application/pdf'])
  assert.match(decodeURIComponent(view.headers.get('content-disposition')), /^inline; .*NF-e 4955 - FORNECEDOR DE AÇO & CIA LTDA\.pdf$/)
  const xml = await raw('/download', { ids: [idOf(4955)], format: 'xml' })
  assert.equal(await xml.text(), wholeNote(), 'the file as it came')
  const zip = await raw('/download', { ids: [idOf(4955), idOf(71), idOf(72), idOf(321), idOf(5001)], format: 'both' }), { unzipSync } = await import('fflate')
  assert.equal(zip.headers.get('content-type'), 'application/zip')
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  assert.equal(Object.keys(files).length, 8, 'PDF and XML of the four that have the file')
  assert.ok(Object.keys(files).includes('NFS-e 321 - CONSULTORIA DE TESTE LTDA.pdf'))
  assert.equal((await raw('/download', { ids: [], format: 'pdf' })).status, 400)
  assert.equal((await raw('/download', { ids: [1], format: 'doc' })).status, 400)

  assert.equal((await api(`/certificates/${company.cnpj}`, 'PUT', { autoRequest: true })).data.companies[0].autoRequest, true)
  assert.equal((await api(`/certificates/${company.cnpj}`, 'DELETE')).data.companies.length, 0)
  assert.equal((await api('')).data.items.length, 5, 'the notes stay without the certificate')
  assert.equal((await f.request('/received-invoices')).status, 401)
})

test('only the developers add, renew and remove certificates; the others just see which ones are in use', async (t) => {
  const { f, api, add } = await setup(t, {}), { issueAdminToken } = await f.serverModule('accounts.js')
  const other = { Authorization: `Bearer ${await issueAdminToken({ id: 'a1', name: 'Financeiro', role: 'admin' })}` }
  const body = { file: certificateFile().toString('base64'), password: 'senha-teste' }
  assert.equal((await f.request('/received-invoices/certificates', 'POST', body, other)).status, 403)
  assert.equal((await api('')).data.companies.length, 0)
  await add()
  for (const [route, method, sent] of [['', 'GET'], ['', 'POST', body], [`/${company.cnpj}`, 'PUT', { autoRequest: true }], [`/${company.cnpj}`, 'DELETE']]) {
    const answer = await f.request(`/received-invoices/certificates${route}`, method, sent, other)
    assert.deepEqual([answer.status, answer.data.message], [403, 'Somente os desenvolvedores alteram os certificados.'], method)
  }
  const seen = (await f.request('/received-invoices', 'GET', undefined, other)).data.companies
  assert.deepEqual(seen.map((item) => [item.name, item.cnpj, item.expired, 'autoRequest' in item]), [[company.name, company.cnpj, false, false]])
  const managed = (await api('/certificates')).data.companies
  assert.deepEqual(managed.map((item) => [item.name, item.autoRequest, item.addedBy]), [[company.name, false, 'Gustavo']])
  assert.equal(JSON.stringify([seen, managed]).includes('secret'), false)
})

test('with the automatic request on, each new summary of the last ten days is asked for', async (t) => {
  const { f, add, api, clock, calls } = await setup(t, {
    nfe: (nsu) => nsu === 1 ? deliver([summary(), summary({ number: 6000, issuedAt: '2026-12-01T10:00:00-03:00' })], 3) : nothing(nsu || 1),
    awareness: () => ({ status: '135', message: '' }),
  })
  await add()
  await api(`/certificates/${company.cnpj}`, 'PUT', { autoRequest: true })
  clock.at += 62 * 60000
  await f.receivedInvoicesSweep()
  assert.deepEqual(calls.filter(([name]) => name === 'awareness').map(([, , key]) => key), [nfeKey(4955)])
})
