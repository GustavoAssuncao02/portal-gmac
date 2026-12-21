import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture } from './workflowFixture.js'
import { HEIGHT, WIDTH, elapsedLabel, factoryPlan, factoryStations, planWidthFor, shortElapsed, stationSource } from '../src/factoryMapData.js'
import { ACTIVITY_LIMIT, locationAt, stationActivities } from '../server/stationActivities.js'

// Área de trabalho (Planejamento), 2026-12-18: which post each person is drawn in and the last activities of each post.
const names = ['Torno CNC', 'Fresadora convencional', 'Máquina nova', 'Lixadeira', 'Têmpera', 'Serra']
const machines = names.map((name, index) => ({ id: `m${index}`, name }))
const machine = (name) => { const item = machines.find((row) => row.name === name); return { machineId: item.id, machineName: name } }
const service = (name) => ({ laborServiceId: name, laborServiceName: `Serviço de ${name}` })
let clock = 0
const session = (employeeName, resource) => ({ id: employeeName, employeeName, startedAt: new Date(Date.parse('2026-01-01T10:00:00Z') + clock++ * 60000).toISOString(), ...resource })
const order = (code, sessions, fields = {}) => ({ code, service: 'Eixo', operation: { activeSessions: sessions }, ...fields })
const external = { resources: { serviceLocation: 'external' } }
const placeOf = ({ stations }, name) => stations.find((station) => station.work.some((item) => item.employeeName === name))?.key

test('each person is drawn at the machine, at a service bench or at the paint post', () => {
  const map = factoryStations([order('OS-1', [session('Ana', machine('Torno CNC')), session('Bia', service('pintura')), session('Caio', machine('Máquina nova')), session('Davi', service('montagem')), session('Eva', machine('Lixadeira')), session('Fábio', machine('Têmpera')), session('Gil', service('usinagem')), session('Hugo', service('pintura'))])], machines)
  assert.equal(map.working, 8)
  assert.deepEqual(['Ana', 'Bia', 'Davi', 'Eva', 'Fábio', 'Gil'].map((name) => placeOf(map, name)), ['torno-cnc', 'pintura-1', 'bancada-1', 'lixadeira', 'tempera', 'bancada-5'])
  assert.deepEqual(map.outside.map((item) => [item.work[0].employeeName, item.machineName, stationSource(item)]), [['Caio', 'Máquina nova', { machine: 'm2' }], ['Hugo', 'Serviço de pintura', { area: 'painting' }]], 'a machine out of the plan and a second painter go to the cards below the map')
  const at = (key) => map.stations.find((station) => station.key === key)
  assert.equal(at('ferramenteira').machineName, 'Fresadora convencional', 'the registered name is the one shown')
  assert.equal(at('bancada-1').machineName, 'Serviço de montagem')
  assert.equal(at('serra').work.length, 0)
})

test('a bench registered as a machine with no post of its own takes a free bench, never "Fora da planta agora"', () => {
  // 2026-12-21, an internal OS: the worker on "bancada da usinagem" showed in the cards below the map, because the post
  // of the Usinagem bench belongs to the machine "Bancada".
  const benches = [{ id: 'b1', name: 'Bancada' }, { id: 'b2', name: 'bancada da usinagem' }, { id: 'b3', name: 'Bancada caldeiraria' }]
  const at = (id, name) => ({ machineId: id, machineName: name })
  const map = factoryStations([order('OS-89', [session('Lauro', at('b2', 'bancada da usinagem')), session('Rui', at('b1', 'Bancada')), session('Téo', at('b3', 'Bancada caldeiraria'))], { resources: { serviceLocation: 'internal' } })], benches)
  assert.deepEqual(['Lauro', 'Rui', 'Téo'].map((name) => placeOf(map, name)), ['bancada-5', 'bancada-usinagem', 'bancada-1'])
  assert.equal(map.outside.length, 0)
  const bench = map.stations.find((station) => station.key === 'bancada-5')
  assert.deepEqual([bench.machineName, stationSource(bench)], ['bancada da usinagem', { machine: 'b2' }], 'the window shows the activities of that bench')
  // With every bench taken, the next one goes to the cards below the map, as a service would.
  const busy = factoryStations([order('OS-1', ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => session(name, at('b2', 'bancada da usinagem'))))], benches)
  assert.deepEqual(busy.outside.map((item) => item.work[0].employeeName), ['F'])
})

test('every machine and labor service registered in production on 2026-12-21 has a place in the plan', () => {
  const registered = ['Prensa', 'Furadeira', 'Fresadora convencional', 'Centro de Usinagem', 'Têmpera', 'Maçarico', 'Bancada', 'Torno CNC', 'Dobradeira', 'Solda', 'ELETROEROSÃO', 'Torno Convencional 1', 'Fresadora universal', 'Viradora de tubos', 'Torno Convencional 2', 'Plaina Limadora', 'Lixadeira', 'bancada da usinagem', 'Serra', 'Policorte'].map((name, index) => ({ id: `p${index}`, name }))
  const services = ['Serviço de usinagem', 'Serviço de caldeiraria', 'Serviço de adequação NR12', 'Serviço de desmontagem', 'Serviço de montagem', 'Serviço de manutenção mecânica', 'SOLDA ELETROLDO', 'serviço de ajudante civil', 'Serviço de corte', 'Serviço de solda', 'SOLDA MIG', 'Serviço de dobra', 'SOLDA TIG', 'serviço de pedreiro', 'Serviço de pintura', 'Serviço de instalação']
  const placeAlone = (resource) => { const map = factoryStations([order('OS-1', [session('Pessoa', resource)])], registered); return map.outside.length ? null : map.stations.find((station) => station.work.length)?.key }
  for (const machine of registered) assert.ok(placeAlone({ machineId: machine.id, machineName: machine.name }), machine.name)
  for (const name of services) assert.ok(placeAlone({ laborServiceId: name, laborServiceName: name }), name)
  assert.equal(placeAlone({ machineId: 'p10', machineName: 'ELETROEROSÃO' }), 'eletroerosao')
  assert.equal(placeAlone({ laborServiceId: 'pintura', laborServiceName: 'Serviço de pintura' }), 'pintura-1')
  // Each machine has its own post: all of them at once, nobody is left out, and no two machines share a post.
  const everyone = factoryStations([order('OS-1', registered.map((machine) => session(`Pessoa ${machine.id}`, { machineId: machine.id, machineName: machine.name })))], registered)
  assert.equal(everyone.outside.length, 0)
  assert.equal(everyone.stations.filter((station) => station.work.length > 1).length, 0)
})

test('whoever is in an external OS is drawn in Serviços externos, whatever the machine or the service', () => {
  const map = factoryStations([
    order('OS-1', [session('Ana', machine('Torno CNC')), session('Bia', service('pintura')), session('Davi', service('montagem')), session('Caio', machine('Máquina nova'))], external),
    order('OS-2', [session('Eva', machine('Serra'))], { resources: { serviceLocation: 'internal' }, locationChanges: [{ at: '2026-01-01T09:00:00Z', from: 'internal', to: 'external' }] }),
    order('OS-3', [session('Fábio', service('solda'))], { ...external, locationChanges: [{ at: '2026-01-01T09:00:00Z', from: 'external', to: 'internal' }] }),
    order('OS-4', ['Gil', 'Hugo'].map((name) => session(name, service('montagem'))), external),
  ], machines)
  assert.deepEqual(['Ana', 'Bia', 'Davi', 'Caio', 'Eva', 'Gil'].map((name) => placeOf(map, name)), [1, 2, 3, 4, 5, 6].map((number) => `externo-${number}`), 'by order of arrival')
  assert.equal(placeOf(map, 'Fábio'), 'bancada-1', 'an OS that came back to Interno leaves the external posts')
  assert.deepEqual(map.outside.map((item) => [item.work[0].employeeName, item.area]), [['Hugo', 'external']], 'the seventh one goes to the cards below the map')
  assert.deepEqual(map.stations.filter((station) => ['torno-cnc', 'serra', 'pintura-1'].includes(station.key)).map((station) => station.work.length), [0, 0, 0])
  assert.equal(map.stations.find((station) => station.key === 'externo-1').machineName, 'Torno CNC')
})

test('the plan has the posts asked on 2026-12-18 and none of them overlaps another', () => {
  const { stations } = factoryStations([], machines), count = (sector) => stations.filter((station) => station.sector === sector).length
  assert.deepEqual(Object.keys(factoryPlan().sectorLayout).map((sector) => [sector, count(sector)]), [['Usinagem', 12], ['Caldeiraria', 12], ['Pintura', 1], ['Serviços externos', 6]])
  assert.deepEqual(['tempera', 'bancada-5', 'lixadeira', 'bancada-4'].map((key) => stations.find((station) => station.key === key).sector), ['Usinagem', 'Usinagem', 'Caldeiraria', 'Caldeiraria'])
  assert.deepEqual(stations.filter((station) => station.area === 'external').map((station) => station.script), ['bricks', 'weldOut', 'plaster', 'bricks', 'weldOut', 'plaster'])
  assert.equal(new Set(stations.map((station) => `${station.center}|${station.y}`)).size, stations.length)
})

test('in the display mode the plan takes the proportion of the screen, between its own width and a limit', () => {
  assert.equal(planWidthFor(1000, 1000), WIDTH)
  assert.equal(planWidthFor(0, 0), WIDTH)
  const wide = planWidthFor(1338, 620), ratio = wide / HEIGHT
  assert.ok(wide > WIDTH && Math.abs(ratio - 1338 / 620) < 0.01, `${wide}`)
  assert.ok(planWidthFor(5000, 500) <= 2700)
  const plan = factoryPlan(wide), edges = [...plan.machinePosts, ...plan.paintBooths, ...plan.externalPosts].map((post) => [post.center - post.block / 2, post.center + post.block / 2])
  assert.ok(edges.every(([left, right]) => left >= 14 && right <= wide - 14), 'every block stays inside the walls')
})

test('the activities of each post come from its machine, its service or its area', () => {
  const { stations } = factoryStations([order('OS-1', [session('Davi', service('montagem'))])], machines), source = (key) => stationSource(stations.find((station) => station.key === key))
  assert.deepEqual(source('torno-cnc'), { machine: 'm0' })
  assert.deepEqual(source('bancada-1'), { service: 'montagem' })
  assert.deepEqual(source('bancada-2'), { area: 'services' })
  assert.deepEqual(source('pintura-1'), { area: 'painting' })
  assert.deepEqual(source('externo-4'), { area: 'external' })
  assert.equal(source('torno-1'), null, 'a machine that is not registered has no history')
})

test('the time of the block is short and the one of the window is written out', () => {
  assert.deepEqual([65000, 3725000, 99 * 3600000, 100 * 3600000 + 5000, -5].map(shortElapsed), ['00:01:05', '01:02:05', '99:00:00', '100 h', '00:00:00'])
  assert.equal(elapsedLabel(3725000), '1 h 02 min 05 s')
  assert.equal(elapsedLabel(65000), '1 min 05 s')
})

const at = (day, hour, minute = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-03:00`
const work = (sessionId, employeeName, resource, start, end, { reason = 'Fim do expediente', stage = 'Tornearia', pieces = 0 } = {}) => {
  const who = { sessionId, employeeId: employeeName, employeeName, ...resource }
  return [{ type: 'started', ...who, workStageName: stage, at: start }, ...(pieces ? [{ type: 'stage_progress', ...who, stageName: stage, quantity: pieces, at: end }] : []), ...(end ? [{ type: 'paused', ...who, reason, at: end }] : [])]
}
const now = Date.parse(at(18, 12))

test('the last ten activities of a machine, newest first, without any value in money', () => {
  const torno = machine('Torno CNC')
  const orders = [
    { code: 'OS-1', title: 'Eixo da esteira', service: 'Eixo', totalCents: 999, operation: { activeSessions: [] }, operationEvents: Array.from({ length: 12 }, (_, index) => work(`a${index}`, 'Ana', torno, at(index + 1, 8), at(index + 1, 10), { pieces: index === 11 ? 3 : 0 })).flat() },
    { code: 'OS-2', service: 'Polia', operation: { activeSessions: [session('Bia', { ...torno, employeeId: 'Bia', startedAt: at(18, 11) })] }, operationEvents: [...work('Bia', 'Bia', torno, at(18, 11)), ...work('s1', 'Caio', machine('Serra'), at(17, 8), at(17, 9))] },
  ]
  const items = stationActivities(orders, { machine: 'm0' }, now)
  assert.equal(items.length, ACTIVITY_LIMIT)
  assert.deepEqual(items.map((item) => item.startedAt), [...items].sort((left, right) => right.startedAt.localeCompare(left.startedAt)).map((item) => item.startedAt))
  assert.deepEqual([items[0].employeeName, items[0].orderCode, items[0].title, items[0].endedAt, items[0].durationMs, items[0].ending], ['Bia', 'OS-2', 'Polia', null, 3600000, ''])
  assert.deepEqual([items[1].employeeName, items[1].title, items[1].stageName, items[1].durationMs, items[1].pieces, items[1].ending], ['Ana', 'Eixo da esteira', 'Tornearia', 7200000, 3, 'Fim do expediente'])
  assert.ok(items.every((item) => item.resource === 'Torno CNC' && !Object.keys(item).some((key) => /cents|value|rate/i.test(key))))
  assert.deepEqual(stationActivities(orders, { machine: 'm5' }, now).map((item) => item.employeeName), ['Caio'])
  assert.deepEqual(stationActivities(orders, { machine: 'other' }, now), [])
})

test('the external posts show what was done while the OS was Externo', () => {
  const orders = [
    { code: 'OS-1', service: 'Grade', resources: { serviceLocation: 'internal' }, locationChanges: [{ at: at(10, 12), from: 'internal', to: 'external' }, { at: at(12, 12), from: 'external', to: 'internal' }], operation: { activeSessions: [] }, operationEvents: [...work('a', 'Antes', service('montagem'), at(10, 8), at(10, 9)), ...work('b', 'Durante', service('montagem'), at(11, 8), at(11, 9)), ...work('c', 'Depois', service('pintura'), at(13, 8), at(13, 9))] },
    { code: 'OS-2', service: 'Muro', ...external, operation: { activeSessions: [] }, operationEvents: work('d', 'Sempre', machine('Serra'), at(14, 8), at(14, 9)) },
  ]
  const who = (filter) => stationActivities(orders, filter, now).map((item) => item.employeeName)
  assert.deepEqual(who({ area: 'external' }), ['Sempre', 'Durante'])
  assert.deepEqual(who({ area: 'painting' }), ['Depois'])
  assert.deepEqual(who({ area: 'services' }), ['Antes'])
  assert.deepEqual(who({ service: 'montagem' }), ['Durante', 'Antes'])
  assert.deepEqual([at(10, 11), at(10, 13), at(12, 13)].map((time) => locationAt(orders[0], Date.parse(time))), ['internal', 'external', 'internal'])
})

test('the route is of the administration and asks for exactly one post', async () => {
  const fixture = await createWorkflowFixture()
  try {
    const route = (query) => `/operations/station-activities${query}`
    assert.equal((await fixture.request(route('?area=external'))).status, 401)
    for (const query of ['', '?area=other', '?area=external&machine=1']) {
      const { status, data } = await fixture.adminRequest(route(query))
      assert.deepEqual([status, data.message], [400, 'Informe o posto de trabalho.'], query)
    }
    for (const query of ['?area=external', '?area=painting', '?area=services', '?machine=1', '?service=1']) assert.deepEqual((await fixture.adminRequest(route(query))).data, { items: [] }, query)
  } finally { await fixture.close() }
})
