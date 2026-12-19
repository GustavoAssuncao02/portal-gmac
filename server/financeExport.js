import express, { Router } from 'express'
import { exportPdf, exportWorkbook } from './documentExports.js'

// Exportar of the screens of Gestão Financeira that do not have a route of their own (Tesouraria, Fluxo de caixa, Business
// Intelligence, Classificações and Grupos de contas), 2026-12-18. Like Ofertas › Exportar, the screen sends the rows it
// filtered, every page of them and in its order (src/financeReports.js), so the file always matches the filter; here they are
// only checked and laid out. A long list passes the 100 KB of the JSON of the other routes: it has its own type and limit.
export const FINANCE_LIST_TYPE = 'application/vnd.gmac.finance-list+json'
export const MAX_FINANCE_ROWS = 10000
const screens = {
  treasury: ['Tesouraria', 'tesouraria'], lots: ['Lotes', 'lotes'], cards: ['Cartões', 'cartoes'], 'cash-flow': ['Fluxo de caixa', 'fluxo-de-caixa'], bi: ['Business Intelligence', 'business-intelligence'],
  classifications: ['Classificações', 'classificacoes'], 'account-groups': ['Grupos de contas', 'grupos-de-contas'],
}
const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }) }
const text = (value, max) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '')
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : [])
const isoDay = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '')
const cell = (value) => (typeof value === 'number' ? (Number.isFinite(value) ? value : '') : text(value, 4000))

export function financeReport(body) {
  const screen = Object.hasOwn(screens, body?.screen) ? screens[body.screen] : fail('Tela inválida.')
  if (!['pdf', 'xlsx'].includes(body.format)) fail('Formato inválido.')
  const variant = body.variant === 'summary' && body.format === 'xlsx' ? 'summary' : 'full'
  const sections = list(body.sections, 8).map((part) => {
    const columns = list(part?.columns, 30).map((label) => text(label, 80))
    if (!columns.length || !Array.isArray(part.rows)) fail('Lista inválida.')
    return { name: text(part.name, 60) || screen[0], columns, rows: part.rows.map((row) => columns.map((_label, index) => cell(row?.[index]))), ...(part.totalRow === true ? { totalRow: true } : {}) }
  })
  if (!sections.length) fail('Lista inválida.')
  if (sections.reduce((total, part) => total + part.rows.length, 0) > MAX_FINANCE_ROWS) fail(`Exporte até ${MAX_FINANCE_ROWS.toLocaleString('pt-BR')} linhas de cada vez: diminua o período ou use um filtro.`)
  return {
    file: `gmac-${screen[1]}${variant === 'summary' ? '-resumo' : ''}.${body.format}`,
    report: {
      title: `${screen[0]}${variant === 'summary' ? ' · Resumo' : ''}`, eyebrow: 'Financeiro', generatedAt: new Date().toISOString(), start: isoDay(body.start), end: isoDay(body.end),
      summary: list(body.summary, 12).map((row) => [text(row?.[0], 60), text(row?.[1], 80)]).filter(([label]) => label), notes: list(body.notes, 24).map((note) => text(note, 400)).filter(Boolean), sections,
    },
  }
}

export default function createFinanceExportRouter(requireAdmin) {
  const router = Router()
  router.post('/finance-export', requireAdmin, express.json({ type: FINANCE_LIST_TYPE, limit: '16mb' }), async (request, response, next) => {
    try {
      const { file, report } = financeReport(request.body)
      const output = request.body.format === 'pdf' ? await exportPdf(report) : await exportWorkbook(report)
      response.set('Cache-Control', 'no-store').attachment(file)
      response.setHeader('Content-Type', request.body.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      response.send(Buffer.from(output))
    } catch (error) { next(error) }
  })
  return router
}
