import { validDay } from './holidays.js'
import { readStore } from './offers.js'
import { ordersWithOperations } from './reportData.js'
import { MAX_PERIOD_DAYS } from './productivityRules.js'
import { resourceAnalysis, resourceDay, resourceKinds } from './resourceAnalysis.js'
import { analysisPdf, analysisWorkbook } from './resourceAnalysisPdf.js'

// The three addresses of the painel de análise, the same in Máquinas (`/machines`) and in Serviços (`/labor-services`):
// GET the period, GET one day and POST the export (PDF or Excel).
export function addAnalysisRoutes(router, { path, kind, requireAdmin, pool }) {
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
  const handle = (run) => async (request, response, next) => {
    try { await run(request, response) } catch (error) {
      if (error.status) return response.status(error.status).json({ message: error.message })
      next(error)
    }
  }
  function period({ start, end } = {}) {
    if (!validDay(start) || !validDay(end)) fail('Informe as datas de início e fim.')
    if (start > end) fail('A data de início não pode ser posterior à data final.')
    if ((Date.parse(end) - Date.parse(start)) / 86400000 + 1 > MAX_PERIOD_DAYS) fail(`Escolha um período de até ${MAX_PERIOD_DAYS} dias.`)
    return { start, end }
  }
  async function read(build, id, options) {
    const store = await readStore()
    const orders = await ordersWithOperations(store.orders || [], pool, { workOnly: true })
    const result = build({ kind, id, store, orders, ...options })
    if (!result) fail(resourceKinds[kind].missing, 404)
    return result
  }
  router.get(`${path}/:id/analysis`, requireAdmin, handle(async (request, response) => {
    // The list of sessions of the period only goes in the exports; the screen shows them day by day.
    const { sessions, ...report } = await read(resourceAnalysis, request.params.id, period(request.query))
    response.set('Cache-Control', 'no-store').json(report)
  }))
  router.get(`${path}/:id/analysis/day`, requireAdmin, handle(async (request, response) => {
    if (!validDay(request.query.date)) fail('Informe a data.')
    response.set('Cache-Control', 'no-store').json(await read(resourceDay, request.params.id, { date: request.query.date }))
  }))
  router.post(`${path}/:id/analysis/export`, requireAdmin, handle(async (request, response) => {
    const range = period(request.body), excel = request.body?.kind === 'excel'
    const base = request.body?.base === 'recent' ? 'recent' : 'period'
    const report = await read(resourceAnalysis, request.params.id, range)
    const name = `Análise ${report.resource.name.replace(/[\\/:*?"<>|]/g, ' ').trim()} ${range.start} a ${range.end}`
    response.set('Cache-Control', 'no-store')
    if (excel) return response.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment(`${name}.xlsx`).send(Buffer.from(await analysisWorkbook(report, { base })))
    response.type('application/pdf').attachment(`${name}.pdf`).send(await analysisPdf(report, { base }))
  }))
}
