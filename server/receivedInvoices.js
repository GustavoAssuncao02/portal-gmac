import express from 'express'
import { gunzipSync, gzipSync } from 'node:zlib'
import { lockSecret, openCertificate, unlockSecret } from './digitalCertificate.js'
import { fiscalServices } from './fiscalServices.js'
import { invoiceDetails, invoiceFacts, readDocument } from './receivedInvoiceXml.js'
import { receivedInvoicePdf } from './receivedInvoicePdf.js'
import { zipFiles } from './zipFile.js'
import { isDeveloper } from './developers.js'

// Gestão Financeira › Notas fiscais recebidas (2026-12-18): the NF-e and NFS-e issued to the companies of the group, asked by the
// portal to the tax authority with the certificate of each company. The notes are kept in tables of their own (the XML
// compressed), so the authority keeping them for only 90 days does not matter, and the screens read them from here.
// SEFAZ allows one question an hour when there is nothing new (NT 2014.002, 3.11.4): asking before that blocks the company
// for another hour, for every system that uses its CNPJ. So "Atualizar" never asks early; it says when the next one is.
const MINUTE = 60000
const WAIT = { nfe: 61 * MINUTE, nfse: 15 * MINUTE }, OFFLINE = 10 * MINUTE, REFUSED = 61 * MINUTE, AGAIN = 2 * MINUTE
const ROUNDS = 40, BATCH = 50, MAX_FILES = 200, AWARENESS_DAYS = 10, BY_KEY = 10
const kinds = { nfe: 'NF-e', nfse: 'NFS-e' }
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }

export const receivedInvoiceTables = [
  `CREATE TABLE IF NOT EXISTS received_certificates (
  cnpj CHAR(14) NOT NULL,
  name VARCHAR(160) NOT NULL,
  state CHAR(2) NULL,
  valid_from DATETIME NOT NULL,
  valid_to DATETIME NOT NULL,
  secret MEDIUMBLOB NOT NULL,
  auto_request TINYINT(1) NOT NULL DEFAULT 0,
  nfe JSON NULL,
  nfse JSON NULL,
  added_by VARCHAR(160) NULL,
  added_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (cnpj)
)`,
  `CREATE TABLE IF NOT EXISTS received_invoices (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  cnpj CHAR(14) NOT NULL,
  kind VARCHAR(5) NOT NULL,
  access_key VARCHAR(60) NOT NULL,
  number VARCHAR(20) NOT NULL,
  series VARCHAR(5) NOT NULL DEFAULT '',
  issuer_document VARCHAR(20) NOT NULL DEFAULT '',
  issuer_name VARCHAR(200) NOT NULL DEFAULT '',
  issued_on DATE NULL,
  issued_at VARCHAR(40) NOT NULL DEFAULT '',
  value_cents BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(12) NOT NULL DEFAULT 'authorized',
  complete TINYINT(1) NOT NULL DEFAULT 0,
  requested_at DATETIME NULL,
  requested_by VARCHAR(160) NULL,
  facts JSON NULL,
  xml MEDIUMBLOB NOT NULL,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_received_invoices_key (cnpj, access_key),
  INDEX idx_received_invoices_issued (issued_on)
)`,
  `CREATE TABLE IF NOT EXISTS received_invoice_events (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  cnpj CHAR(14) NOT NULL,
  access_key VARCHAR(60) NOT NULL,
  code VARCHAR(10) NOT NULL,
  happened_at VARCHAR(40) NOT NULL DEFAULT '',
  name VARCHAR(120) NOT NULL,
  details TEXT NULL,
  cancels TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_received_invoice_events (cnpj, access_key, code, happened_at)
)`,
]
// What the filters use of a whole note (2026-12-19); a file that cannot be read only leaves them empty.
const factsOf = (readXml) => { try { return JSON.stringify(invoiceFacts(readXml())) } catch { return '{}' } }
export async function ensureReceivedInvoices(pool) {
  for (const statement of receivedInvoiceTables) await pool.query(statement)
  const [[column]] = await pool.query("SELECT 1 AS yes FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'received_invoices' AND COLUMN_NAME = 'facts'")
  if (!column) try { await pool.query('ALTER TABLE received_invoices ADD COLUMN facts JSON NULL') } catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error }
  // The notes received before the column existed, a few at a time: it happens once.
  for (;;) {
    const [rows] = await pool.query('SELECT id, xml FROM received_invoices WHERE complete = 1 AND facts IS NULL LIMIT 100')
    for (const row of rows) await pool.execute('UPDATE received_invoices SET facts = ? WHERE id = ?', [factsOf(() => gunzipSync(row.xml).toString('utf8')), row.id])
    if (rows.length < 100) return
  }
}

const json = (value) => typeof value === 'string' ? JSON.parse(value) : value || {}
const base = (cnpj) => String(cnpj || '').slice(0, 8)
const clean = (text) => String(text).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()
const clock = (time) => new Date(time).toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' })
export const invoiceFileName = (row, extension) => `${clean(`${kinds[row.kind]} ${row.number} - ${row.issuerName}`).slice(0, 110).trim()}.${extension}`

// One file delivered: a note (the summary, later replaced by the whole file) or something that happened to one.
export async function saveDocument(connection, cnpj, xml) {
  const item = readDocument(xml)
  if (!item?.accessKey) return false
  if (item.type === 'event') {
    await connection.execute('INSERT IGNORE INTO received_invoice_events (cnpj, access_key, code, happened_at, name, details, cancels) VALUES (?, ?, ?, ?, ?, ?, ?)', [cnpj, item.accessKey, item.code, item.at, item.name.slice(0, 120), item.text || null, item.cancels ? 1 : 0])
    if (item.cancels) await connection.execute("UPDATE received_invoices SET status = 'cancelled' WHERE cnpj = ? AND access_key = ?", [cnpj, item.accessKey])
    return true
  }
  // The company may appear in a note without it being issued to the company (as the carrier, or as who issued a service note).
  if (item.complete && ![item.recipientDocument, item.intermediaryDocument].some((document) => base(document) === base(cnpj))) return false
  const [[cancelled]] = await connection.execute('SELECT 1 AS yes FROM received_invoice_events WHERE cnpj = ? AND access_key = ? AND cancels = 1 LIMIT 1', [cnpj, item.accessKey])
  const status = cancelled ? 'cancelled' : item.status, day = /^\d{4}-\d{2}-\d{2}/.exec(item.issuedAt)?.[0] || null
  await connection.execute(`INSERT INTO received_invoices (cnpj, kind, access_key, number, series, issuer_document, issuer_name, issued_on, issued_at, value_cents, status, complete, facts, xml) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE status = IF(status = 'cancelled', status, VALUES(status)), number = IF(VALUES(complete) >= complete, VALUES(number), number), series = IF(VALUES(complete) >= complete, VALUES(series), series), issuer_name = IF(VALUES(complete) >= complete, VALUES(issuer_name), issuer_name),
      value_cents = IF(VALUES(complete) >= complete, VALUES(value_cents), value_cents), facts = IF(VALUES(complete) >= complete, VALUES(facts), facts), xml = IF(VALUES(complete) >= complete, VALUES(xml), xml), complete = GREATEST(complete, VALUES(complete))`,
  [cnpj, item.kind, item.accessKey, item.number.slice(0, 20), item.series.slice(0, 5), item.issuerDocument.slice(0, 20), item.issuerName.slice(0, 200), day, item.issuedAt.slice(0, 40), item.valueCents, status, item.complete ? 1 : 0, item.complete ? factsOf(() => xml) : null, gzipSync(Buffer.from(xml, 'utf8'))])
  return true
}

export default function createReceivedInvoicesRouter(pool, requireAdmin, { accounts = null, services = fiscalServices, publish = () => {}, now = () => Date.now(), env = process.env } = {}) {
  const router = express.Router(), running = new Set()
  router.use('/received-invoices', requireAdmin)
  const handle = (task) => async (request, response, next) => { try { await task(request, response, next) } catch (error) { if (!error.status) return next(error); response.status(error.status).json({ message: error.message }) } }
  const changed = () => publish(['finance'])

  const columns = "cnpj, name, state, DATE_FORMAT(valid_from, '%Y-%m-%dT%H:%i:%sZ') AS validFrom, DATE_FORMAT(valid_to, '%Y-%m-%dT%H:%i:%sZ') AS validTo, auto_request AS autoRequest, nfe, nfse, added_by AS addedBy, added_at AS addedAt"
  const companyOf = (row) => ({ ...row, autoRequest: Boolean(row.autoRequest), nfe: json(row.nfe), nfse: json(row.nfse) })
  const companies = async () => (await pool.query(`SELECT ${columns} FROM received_certificates ORDER BY name`))[0].map(companyOf)
  const certificateOf = async (cnpj) => { const [[row]] = await pool.execute('SELECT secret FROM received_certificates WHERE cnpj = ?', [cnpj]); if (!row) fail('Certificado não encontrado.', 404); return unlockSecret(row.secret, env) }
  const expired = (company) => Date.parse(company.validTo) <= now()
  // What the screen shows of each service: when it was last asked, when it will be, and why it could not be.
  const serviceView = (state) => ({ lastAt: state.lastAt || null, nextAt: state.nextAt || null, ok: state.ok !== false, message: state.message || '' })
  const companyView = (company) => ({ cnpj: company.cnpj, name: company.name, validTo: company.validTo, expired: expired(company), nfe: serviceView(company.nfe), nfse: serviceView(company.nfse), running: ['nfe', 'nfse'].some((kind) => running.has(`${company.cnpj}:${kind}`)) })

  const saveState = (cnpj, kind, state) => pool.execute(`UPDATE received_certificates SET ${kind} = ? WHERE cnpj = ?`, [JSON.stringify(state), cnpj])
  async function saveDelivery(cnpj, kind, documents, state) {
    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      for (const document of documents) {
        // A file that cannot be read never stops the ones after it.
        try { await saveDocument(connection, cnpj, document.xml) } catch (error) { if (error.code) throw error; console.error(`Nota recebida não lida (${kinds[kind]}, NSU ${document.nsu}):`, error.message) }
      }
      await connection.execute(`UPDATE received_certificates SET ${kind} = ? WHERE cnpj = ?`, [JSON.stringify(state), cnpj])
      await connection.commit()
    } catch (error) { await connection.rollback().catch(() => {}); throw error } finally { connection.release() }
    return documents.length
  }

  // Asks one service for what came after the last number received, until there is nothing new.
  async function ask(company, kind) {
    const id = `${company.cnpj}:${kind}`
    if (running.has(id) || expired(company)) return
    running.add(id); changed()
    let state = { ...company[kind] }, answered = false
    const finish = (wait, patch = {}) => { const at = now(); state = { ...state, lastAt: new Date(at).toISOString(), nextAt: new Date(at + wait).toISOString(), ok: true, message: '', ...patch }; answered = true }
    try {
      const certificate = await certificateOf(company.cnpj)
      // Written before asking: a server that restarts in the middle does not ask again at once.
      await saveState(company.cnpj, kind, { ...state, nextAt: new Date(now() + OFFLINE).toISOString() })
      let wait = WAIT[kind]
      for (let round = 0; round < ROUNDS; round += 1) {
        const answer = await services[kind](certificate, company, state.nsu || 0), before = Number(state.nsu) || 0
        if (answer.status === '138') {
          state = { ...state, nsu: Math.max(before, answer.lastNsu) }
          await saveDelivery(company.cnpj, kind, answer.documents, state)
          changed()
          if (state.nsu <= before || (kind === 'nfe' && state.nsu >= answer.topNsu)) break
          if (round === ROUNDS - 1) wait = MINUTE
          continue
        }
        if (answer.status === '137') { state = { ...state, nsu: Math.max(before, answer.lastNsu || 0) }; break }
        if (answer.status === '656') {
          // Another system asks for the same CNPJ. In the first question the portal insists once from the beginning, an hour
          // later, to receive the notes of the last 90 days; refused again, it goes on from where the authority says it is.
          state = before || state.refused ? { ...state, nsu: Math.max(before, answer.lastNsu || 0) } : { ...state, refused: true }
          finish(REFUSED, { ok: false, message: 'A SEFAZ pediu para aguardar uma hora: outra consulta foi feita há pouco para este CNPJ.' })
          break
        }
        finish(['108', '109'].includes(answer.status) ? OFFLINE * 3 : REFUSED, { ok: false, message: `${kinds[kind]}: ${answer.message} (${answer.status})` })
        break
      }
      if (!answered) finish(wait)
      await saveState(company.cnpj, kind, state)
    } catch (error) {
      if (!error.offline && !error.status) console.error(`Falha ao consultar as notas recebidas (${kinds[kind]}):`, error.message)
      finish(OFFLINE, { ok: false, message: error.status ? error.message : `O serviço da ${kinds[kind]} não respondeu. A consulta será refeita em 10 minutos.` })
      await saveState(company.cnpj, kind, state).catch(() => {})
    } finally { running.delete(id); changed() }
  }
  const due = (state) => !state.nextAt || Date.parse(state.nextAt) <= now()
  // Every minute (server/index.js): the companies whose hour has come, one service at a time.
  let sweeping = null
  async function sweep() {
    if (sweeping) return sweeping
    sweeping = (async () => {
      // Read again at each step: a certificate added in the middle has its first question in this same round.
      const asked = new Set()
      for (;;) {
        const [next] = (await companies()).flatMap((company) => ['nfe', 'nfse'].filter((kind) => due(company[kind]) && !asked.has(`${company.cnpj}:${kind}`)).map((kind) => ({ company, kind })))
        if (!next) break
        asked.add(`${next.company.cnpj}:${next.kind}`)
        await ask(next.company, next.kind)
        if (next.kind === 'nfe' && next.company.autoRequest) await requestPending(next.company)
      }
    })()
    try { await sweeping } finally { sweeping = null }
  }

  // "Ciência da Operação": registered with the authority, which then delivers the whole file. The first ones come at once, asked
  // by key (20 an hour at most); the others, with the next question.
  async function requestFiles(company, rows, by, { fetchNow = true } = {}) {
    const certificate = await certificateOf(company.cnpj), results = []
    let byKey = 0
    for (const row of rows) {
      let answer
      try { answer = await services.awareness(certificate, company, row.accessKey) } catch (error) { if (!error.offline) throw error; results.push({ id: row.id, ok: false, message: 'O serviço da SEFAZ não respondeu.' }); break }
      if (!['135', '136', '155', '573'].includes(answer.status)) { results.push({ id: row.id, ok: false, message: answer.message || `Recusado (${answer.status}).` }); continue }
      await pool.execute('UPDATE received_invoices SET requested_at = ?, requested_by = ? WHERE id = ?', [new Date(now()), by, row.id])
      const result = { id: row.id, ok: true, arrived: false }
      if (fetchNow && byKey < BY_KEY) {
        byKey += 1
        try {
          const delivery = await services.nfeByKey(certificate, company, row.accessKey), connection = await pool.getConnection()
          try { for (const document of delivery.documents) await saveDocument(connection, company.cnpj, document.xml) } finally { connection.release() }
          const [[saved]] = await pool.execute('SELECT complete FROM received_invoices WHERE id = ?', [row.id])
          result.arrived = Boolean(saved?.complete)
        } catch (error) { if (error.code) throw error /* the file comes with the next question */ }
      }
      results.push(result)
    }
    changed()
    return results
  }
  const pendingOf = async (cnpj) => (await pool.execute("SELECT id, access_key AS accessKey FROM received_invoices WHERE cnpj = ? AND kind = 'nfe' AND complete = 0 AND requested_at IS NULL AND status = 'authorized' AND issued_on >= ? ORDER BY issued_on LIMIT 50", [cnpj, new Date(now() - AWARENESS_DAYS * 24 * 60 * MINUTE).toISOString().slice(0, 10)]))[0]
  async function requestPending(company) {
    try { const rows = await pendingOf(company.cnpj); if (rows.length) await requestFiles(company, rows, 'Automático', { fetchNow: false }) } catch (error) { console.error('Falha ao pedir os arquivos das notas recebidas:', error.message) }
  }

  const fields = "id, cnpj, kind, access_key AS accessKey, number, series, issuer_document AS issuerDocument, issuer_name AS issuerName, issued_at AS issuedAt, DATE_FORMAT(issued_on, '%Y-%m-%d') AS issuedOn, value_cents AS valueCents, status, complete, requested_at AS requestedAt, requested_by AS requestedBy, received_at AS receivedAt, facts"
  const rowOf = ({ facts, ...row }) => { const { due = [], competence = '', payments = [], issRetained = false, recipient = '' } = json(facts); return { ...row, valueCents: Number(row.valueCents), complete: Boolean(row.complete), due, competence, payments, issRetained, recipient } }
  const idsOf = (value) => { const ids = [...new Set((Array.isArray(value) ? value : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))]; if (!ids.length) fail('Selecione ao menos uma nota.'); return ids }
  async function one(id, withXml = false) {
    const [[row]] = await pool.execute(`SELECT ${fields}${withXml ? ', xml' : ''} FROM received_invoices WHERE id = ?`, [Number(id) || 0])
    if (!row) fail('Nota não encontrada.', 404)
    return rowOf(row)
  }
  const xmlOf = (row) => gunzipSync(row.xml).toString('utf8')
  const notWhole = 'A SEFAZ ainda não entregou o arquivo completo desta nota.'
  async function fileOf(row, format) {
    if (!row.complete) fail(notWhole, 409)
    const xml = xmlOf(row)
    return format === 'xml' ? Buffer.from(xml, 'utf8') : receivedInvoicePdf(invoiceDetails(xml), { cancelled: row.status === 'cancelled' })
  }

  router.get('/received-invoices', handle(async (_request, response) => {
    const [[rows], list] = await Promise.all([pool.query(`SELECT ${fields} FROM received_invoices ORDER BY issued_on DESC, id DESC`), companies()])
    response.json({ items: rows.map(rowOf), companies: list.map(companyView) })
  }))
  router.post('/received-invoices/refresh', handle(async (_request, response) => {
    const list = await companies(), waiting = []
    if (!list.length) fail('O certificado digital da empresa ainda não foi cadastrado.', 409)
    const work = []
    for (const company of list) for (const kind of ['nfe', 'nfse']) {
      const last = Date.parse(company[kind].lastAt || 0) || 0
      // The service notes have no limit of one question an hour.
      if (due(company[kind]) || (kind === 'nfse' && now() - last > AGAIN)) work.push(ask(company, kind))
      else waiting.push({ cnpj: company.cnpj, name: company.name, kind, nextAt: company[kind].nextAt })
    }
    await Promise.all(work)
    const next = waiting.filter((item) => item.kind === 'nfe').map((item) => Date.parse(item.nextAt)).sort((left, right) => left - right)[0]
    response.json({ companies: (await companies()).map(companyView), asked: work.length, message: next && !work.length ? `Já atualizado. A SEFAZ permite a próxima consulta às ${clock(next)}.` : next ? `Notas de serviço atualizadas. A próxima consulta de NF-e é às ${clock(next)}.` : 'Consulta concluída.' })
  }))

  // Certificates: only the developers add, renew and remove them (Desenvolvedor › Certificados digitais); the screen of the
  // notes just says which ones are in use. The password opens the file once and is not kept.
  router.use('/received-invoices/certificates', handle(async (request, _response, next) => {
    if (!accounts || !isDeveloper(await accounts.account(request.adminId))) fail('Somente os desenvolvedores alteram os certificados.', 403)
    next()
  }))
  const certificates = async () => (await companies()).map((company) => ({ ...companyView(company), autoRequest: company.autoRequest, addedBy: company.addedBy, addedAt: company.addedAt }))
  router.get('/received-invoices/certificates', handle(async (_request, response) => { response.json({ companies: await certificates() }) }))
  router.post('/received-invoices/certificates', handle(async (request, response) => {
    const { file, password } = request.body || {}
    if (typeof file !== 'string' || !file) fail('Selecione o arquivo do certificado.')
    const certificate = openCertificate(Buffer.from(file, 'base64'), password)
    if (Date.parse(certificate.validTo) <= now()) fail(`Este certificado venceu em ${new Date(certificate.validTo).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}.`)
    const { cnpj, name, state, validFrom, validTo, ...secret } = certificate
    await pool.execute(`INSERT INTO received_certificates (cnpj, name, state, valid_from, valid_to, secret, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE name = VALUES(name), state = VALUES(state), valid_from = VALUES(valid_from), valid_to = VALUES(valid_to), secret = VALUES(secret), added_by = VALUES(added_by), added_at = CURRENT_TIMESTAMP`,
    [cnpj, name.slice(0, 160), /^[A-Z]{2}$/.test(state) ? state : null, validFrom.slice(0, 19).replace('T', ' '), validTo.slice(0, 19).replace('T', ' '), lockSecret(secret, env), request.adminName || null])
    // The first question goes right away, without holding the window.
    sweep().catch((error) => console.error('Falha ao consultar as notas recebidas:', error.message))
    response.status(201).json({ companies: await certificates(), cnpj })
  }))
  router.put('/received-invoices/certificates/:cnpj', handle(async (request, response) => {
    if (typeof request.body?.autoRequest !== 'boolean') fail('Opção inválida.')
    const [result] = await pool.execute('UPDATE received_certificates SET auto_request = ? WHERE cnpj = ?', [request.body.autoRequest ? 1 : 0, request.params.cnpj])
    if (!result.affectedRows) fail('Certificado não encontrado.', 404)
    response.json({ companies: await certificates() })
  }))
  // The notes already received stay; the company is only no longer asked about.
  router.delete('/received-invoices/certificates/:cnpj', handle(async (request, response) => {
    const [result] = await pool.execute('DELETE FROM received_certificates WHERE cnpj = ?', [request.params.cnpj])
    if (!result.affectedRows) fail('Certificado não encontrado.', 404)
    response.json({ companies: await certificates() })
  }))

  router.post('/received-invoices/request-files', handle(async (request, response) => {
    const ids = idsOf(request.body?.ids)
    if (ids.length > BATCH) fail(`Solicite no máximo ${BATCH} notas por vez.`)
    const [rows] = await pool.query(`SELECT ${fields} FROM received_invoices WHERE id IN (?) AND kind = 'nfe' AND complete = 0 AND status = 'authorized'`, [ids])
    if (!rows.length) fail('Estas notas já têm o arquivo completo ou foram canceladas.', 409)
    const list = await companies(), results = []
    for (const cnpj of new Set(rows.map((row) => row.cnpj))) {
      const company = list.find((item) => item.cnpj === cnpj)
      if (!company || expired(company)) fail('O certificado digital desta empresa não está em vigor.', 409)
      results.push(...await requestFiles(company, rows.filter((row) => row.cnpj === cnpj), request.adminName || 'Administrador'))
    }
    response.json({ results })
  }))
  // One note: its file; several: a .zip with the files of all.
  router.post('/received-invoices/download', handle(async (request, response) => {
    const ids = idsOf(request.body?.ids), formats = { pdf: ['pdf'], xml: ['xml'], both: ['pdf', 'xml'] }[request.body?.format]
    if (!formats) fail('Formato inválido.')
    if (ids.length > MAX_FILES) fail(`Baixe no máximo ${MAX_FILES} notas por vez.`)
    const [rows] = await pool.query(`SELECT ${fields}, xml FROM received_invoices WHERE id IN (?) AND complete = 1 ORDER BY issued_on, id`, [ids])
    if (!rows.length) fail(ids.length === 1 ? notWhole : 'A SEFAZ ainda não entregou o arquivo completo destas notas.', 409)
    const files = [], names = new Set()
    for (const row of rows.map(rowOf)) for (const format of formats) {
      let name = invoiceFileName(row, format)
      for (let copy = 2; names.has(name.toLowerCase()); copy += 1) name = invoiceFileName(row, format).replace(/(\.\w+)$/, ` (${copy})$1`)
      names.add(name.toLowerCase())
      files.push({ name, data: await fileOf(row, format) })
    }
    const single = files.length === 1, name = single ? files[0].name : 'Notas fiscais recebidas.zip'
    response.setHeader('Content-Type', single ? (formats[0] === 'pdf' ? 'application/pdf' : 'application/xml') : 'application/zip')
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
    response.send(single ? files[0].data : zipFiles(files))
  }))
  router.get('/received-invoices/:id/file.:format(pdf|xml)', handle(async (request, response) => {
    const row = await one(request.params.id, true), { format } = request.params, data = await fileOf(row, format)
    response.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'application/xml; charset=utf-8')
    response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(invoiceFileName(row, format))}`)
    response.send(data)
  }))
  router.get('/received-invoices/:id', handle(async (request, response) => {
    const { xml, ...row } = await one(request.params.id, true), [events] = await pool.execute('SELECT code, happened_at AS at, name, details AS text FROM received_invoice_events WHERE cnpj = ? AND access_key = ? ORDER BY happened_at', [row.cnpj, row.accessKey])
    const company = (await companies()).find((item) => item.cnpj === row.cnpj)
    response.json({ item: { ...row, companyName: company?.name || '', details: row.complete ? invoiceDetails(gunzipSync(xml).toString('utf8')) : null, events } })
  }))
  router.sweep = sweep
  return router
}
