import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { readStore, mutateStore } from './offers.js'
import { ordersWithOperations } from './reportData.js'
import { employeeRecords, isPanel } from './employeeAccess.js'
import { validDay } from './holidays.js'
import { MAX_PERIOD_DAYS, markAbsence, productivityReport, removeVacation, saveSchedule, saveVacation } from './productivityRules.js'
import { productivityPdf, productivityWorkbook } from './productivityPdf.js'

// Gestão Operacional › Produtividade (2026-12-15): only administrators (not the administrative employees, role "staff").
// GET the report of a period; PUT the work schedule (from a day on) and the reason of a day without record; POST, PUT and
// DELETE the vacations ("Informar férias"); POST export (PDF completo, with the charts, PDF simplificado, only the tables,
// or Excel, the tables with the hours as numbers).
export default function createProductivityRouter(requireAdmin, pool) {
  const router = Router()
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
  const handle = (run) => [requireAdmin, async (request, response) => {
    try {
      if (request.adminRole === 'staff') fail('A Produtividade é só para administradores.', 403)
      await run(request, response)
    } catch (error) {
      if (error.status) return response.status(error.status).json({ message: error.message })
      console.error('Falha na produtividade:', error)
      response.status(500).json({ message: 'Não foi possível concluir a operação.' })
    }
  }]
  function period(source) {
    const { start, end } = source || {}
    if (!validDay(start) || !validDay(end)) fail('Informe as datas de início e fim.')
    if (start > end) fail('A data de início não pode ser posterior à data final.')
    if ((Date.parse(end) - Date.parse(start)) / 86400000 + 1 > MAX_PERIOD_DAYS) fail(`Escolha um período de até ${MAX_PERIOD_DAYS} dias.`)
    const id = (value) => value == null || value === '' ? null : String(value).slice(0, 80)
    return { start, end, employeeId: id(source.employee), sectorId: id(source.sector) }
  }
  // The people of the module: the account of the TV (Conta de painel) is nobody.
  const teamRecords = async () => (await employeeRecords(pool)).filter((item) => !isPanel(item))
  async function report(options) {
    const store = await readStore()
    const [orders, employees] = await Promise.all([ordersWithOperations(store.orders || [], pool, { workOnly: true }), teamRecords()])
    return { store, employees, report: productivityReport({ store, orders, employees, ...options }) }
  }
  // The people and sectors to choose from come with the report (the picker lists the whole team, even when one is chosen).
  router.get('/productivity', ...handle(async (request, response) => {
    const options = period(request.query)
    const { store, report: result } = await report(options)
    const team = options.employeeId == null && !options.sectorId ? result : (await report({ ...options, employeeId: null, sectorId: null, previous: false })).report
    response.set('Cache-Control', 'no-store').json({
      ...result,
      employees: team.people.map(({ id, name, sectors, removed, inactive }) => ({ id, name, sectors, removed, inactive })),
      sectors: (store.sectors || []).map(({ id, name }) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')),
    })
  }))
  router.put('/productivity/schedule', ...handle(async (request, response) => {
    let saved
    await mutateStore((store) => { saved = saveSchedule(store, request.body || {}, { name: request.adminName }) })
    response.json({ schedule: saved })
  }))
  router.put('/productivity/absences', ...handle(async (request, response) => {
    let mark
    await mutateStore((store) => { mark = markAbsence(store, request.body || {}, { name: request.adminName }) })
    response.json({ mark })
  }))
  // The person of a vacation, from the registry (the name is kept with it, for a person removed later).
  async function vacationInput(body = {}) {
    const employee = (await teamRecords()).find((item) => String(item.id) === String(body.employeeId ?? ''))
    if (!employee) fail('Escolha o colaborador.')
    return { employeeId: String(employee.id), employeeName: employee.name, start: body.start, end: body.end, note: body.note }
  }
  router.post('/productivity/vacations', ...handle(async (request, response) => {
    const input = await vacationInput(request.body)
    let saved
    await mutateStore((store) => { saved = saveVacation(store, { ...input, id: randomUUID() }, { actor: { name: request.adminName } }) })
    response.status(201).json({ vacation: saved })
  }))
  router.put('/productivity/vacations/:id', ...handle(async (request, response) => {
    const input = await vacationInput(request.body)
    let saved
    await mutateStore((store) => { saved = saveVacation(store, { ...input, id: request.params.id }, { actor: { name: request.adminName }, update: true }) })
    response.json({ vacation: saved })
  }))
  router.delete('/productivity/vacations/:id', ...handle(async (request, response) => {
    let removed
    await mutateStore((store) => { removed = removeVacation(store, request.params.id) })
    response.json({ vacation: removed })
  }))
  router.post('/productivity/export', ...handle(async (request, response) => {
    const options = period(request.body)
    const kind = ['simple', 'excel'].includes(request.body?.kind) ? request.body.kind : 'full'
    const { store, report: result } = await report({ ...options, keepDays: kind !== 'simple' })
    const sector = options.sectorId ? (store.sectors || []).find((item) => String(item.id) === options.sectorId)?.name || '' : ''
    if (kind === 'excel') {
      const workbook = await productivityWorkbook(result, { sector, employee: options.employeeId != null })
      return response.set('Cache-Control', 'no-store').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment(`Produtividade ${options.start} a ${options.end}.xlsx`).send(Buffer.from(workbook))
    }
    const file = await productivityPdf(result, { kind, sector, employee: options.employeeId != null })
    response.set('Cache-Control', 'no-store').type('application/pdf').attachment(`Produtividade ${options.start} a ${options.end}${kind === 'simple' ? ' (simplificado)' : ''}.pdf`).send(file)
  }))
  return router
}
