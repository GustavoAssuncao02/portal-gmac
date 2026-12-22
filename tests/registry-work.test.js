import test from 'node:test'
import assert from 'node:assert/strict'
import { clientWork, contactWork, namesContact, offerRows, offerStatus, orderRows, orderStatus, valueTotal } from '../src/registryWork.js'

// Cadastros › "i" of Clientes, Solicitantes and Compradores (2026-12-22): which OS and offers belong to the registration, and
// the lines of their tabs. Fictitious data only.
const proposal = (osValue) => ({ key: 'A', osValue, document: { model: 'model-a', total: osValue }, generatedAt: '2026-11-03T12:00:00.000Z', deadline: '2026-11-20' })
const offers = [
  { id: 'o1', code: 'OF-2026-0001', cnpj: '11.222.333/0001-81', company: 'ALFA', title: 'Eixo', requesters: [{ name: 'ANA', id: 'r1' }, { name: 'BRUNO', id: 'r2' }], requester: 'ANA, BRUNO', buyer: 'CARLA', buyerId: 'b1', requestedAt: '2026-11-01T13:00:00.000Z', status: 'accepted', orderCode: 'OS-2026-0001', proposal: proposal(1000) },
  // Made while the client was not registered: the names have no registration.
  { id: 'o2', code: 'OF-2026-0002', cnpj: '11222333000181', company: 'ALFA', service: 'Bucha', requester: 'Ána', requesterId: null, buyer: 'carla', buyerId: null, requestedAt: '2026-11-05', status: 'proposed', proposal: proposal(500) },
  // Same names, another client: not theirs.
  { id: 'o3', code: 'OF-2026-0003', cnpj: '99.888.777/0001-00', company: 'BETA', service: 'Flange', requester: 'ANA', requesterId: null, buyer: 'CARLA', buyerId: null, requestedAt: '2026-11-06', status: 'rejected', proposalDecline: { key: 'B' } },
  { id: 'o4', code: 'OF-2026-0004', cnpj: '11.222.333/0001-81', company: 'ALFA', service: 'Pino', requesters: [{ name: 'DAVI', id: 'r9' }], status: 'creating', openForTeam: true, requestedAt: '2026-11-07' },
]
const orders = [
  { code: 'OS-2026-0001', offerId: 'o1', cnpj: '11.222.333/0001-81', company: 'ALFA', title: 'Eixo', createdAt: '2026-11-04T15:00:00.000Z', deadline: '2026-11-25', proposal: proposal(1000), operation: { status: 'completed', completedAt: '2026-11-18T18:00:00.000Z', completionAcknowledgedAt: '2026-11-19T12:00:00.000Z' } },
  { code: 'OS-2026-0002', offerId: 'o9', cnpj: '99.888.777/0001-00', company: 'BETA', service: 'Tampa', createdAt: '2026-11-10T15:00:00.000Z', deadline: '2026-11-30', operation: { status: 'running' } },
]
const client = { id: 7, name: 'ALFA', document: '11222333000181' }

test('a client has the offers and the OS with its CPF/CNPJ, written with or without the mask', () => {
  const work = clientWork(client, offers, orders)
  assert.deepEqual(work.offers.map((offer) => offer.code), ['OF-2026-0001', 'OF-2026-0002', 'OF-2026-0004'])
  assert.deepEqual(work.orders.map((order) => order.code), ['OS-2026-0001'])
  // A client without a document has nothing (never every offer without one).
  assert.deepEqual(clientWork({ id: 8, name: 'X', document: '' }, offers, orders), { offers: [], orders: [] })
})

test('a requester or a buyer is found by its registration, else by the name with the client', () => {
  const ana = { id: 'r1', name: 'ANA', clientId: '7' }
  assert.deepEqual(contactWork('requesters', ana, client.document, offers, orders).offers.map((offer) => offer.code), ['OF-2026-0001', 'OF-2026-0002'])
  assert.deepEqual(contactWork('requesters', ana, client.document, offers, orders).orders.map((order) => order.code), ['OS-2026-0001'])
  // Another requester registered with the same name: the offer that names the other registration is not its.
  assert.equal(namesContact('requesters', { id: 'r5', name: 'ANA' }, offers[0], client.document), false)
  const carla = { id: 'b1', name: 'CARLA', clientId: '7' }
  assert.deepEqual(contactWork('buyers', carla, client.document, offers, orders).offers.map((offer) => offer.code), ['OF-2026-0001', 'OF-2026-0002'])
  // Without the client's document the names alone find nothing.
  assert.deepEqual(contactWork('buyers', carla, '', offers, orders).offers.map((offer) => offer.code), ['OF-2026-0001'])
})

test('the status says what the screens of Operação say', () => {
  assert.deepEqual(orderStatus(orders[0]), { label: 'Concluída', tone: 'done' })
  assert.deepEqual(orderStatus({ operation: { status: 'completed' } }), { label: 'Não faturado', tone: 'warn' })
  assert.deepEqual(orderStatus(orders[1]), { label: 'Em execução', tone: 'active' })
  assert.deepEqual(orderStatus({}), { label: 'Aguardando', tone: 'neutral' })
  assert.equal(offerStatus(offers[0], orders).label, 'OS concluída')
  assert.equal(offerStatus(offers[0], []).label, 'Aceita')
  assert.equal(offerStatus(offers[1], orders).label, 'Proposta gerada')
  assert.equal(offerStatus(offers[2], orders).label, 'Proposta B recusada')
  assert.equal(offerStatus(offers[3], orders).label, 'Em aberto')
})

test('the lines carry the dates, the value and the people of the offer', () => {
  const [line] = orderRows([orders[0]], offers)
  assert.deepEqual(line, { key: 'OS-2026-0001', code: 'OS-2026-0001', title: 'Eixo', status: { label: 'Concluída', tone: 'done' }, created: '2026-11-04', delivery: '2026-11-20', completed: '2026-11-18', value: 1000, requesters: 'ANA, BRUNO', buyer: 'CARLA' })
  const lines = offerRows(offers.slice(0, 2), orders)
  assert.deepEqual(lines.map((row) => [row.code, row.title, row.requested, row.quoted, row.value, row.requesters, row.orders]), [
    ['OF-2026-0001', 'Eixo', '2026-11-01', '2026-11-03', 1000, 'ANA, BRUNO', 'OS-2026-0001'],
    ['OF-2026-0002', 'Bucha', '2026-11-05', '2026-11-03', 500, 'Ána', ''],
  ])
  // Without a proposal there is no value, and it does not count in the total.
  assert.equal(offerRows([offers[3]], orders)[0].value, null)
  assert.equal(valueTotal([...lines, ...offerRows([offers[3]], orders)]), 1500)
})
