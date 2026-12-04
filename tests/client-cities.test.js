import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture } from './workflowFixture.js'
import { createClientCityFiller } from '../server/clientCities.js'

// Cidade / UF pelo CNPJ, sozinha (2026-12-04): the clients with a CNPJ and no city get it from the CNPJ query, all of them
// once the portal starts and then each client saved without a city. A typed city is never replaced.
const notFound = () => { throw Object.assign(new Error('Este CNPJ não foi encontrado na consulta pública.'), { status: 404 }) }

test('the filler asks only for a CNPJ without city, once, and again after forget', async () => {
  const clients = [
    { id: 1, documentType: 'cnpj', document: '11222333000181', city: '' },
    { id: 2, documentType: 'cnpj', document: '44555666000172', city: 'CANDEIAS / BA' },
    { id: 3, documentType: 'cpf', document: '12345678901', city: '' },
    { id: 4, documentType: 'cnpj', document: '99888777000166', city: null },
  ]
  const asked = [], saved = []
  const lookup = async (cnpj) => cnpj === '11222333000181' ? 'CATU / BA' : notFound()
  const filler = createClientCityFiller({ clients: async () => clients, setCity: async (id, city) => { saved.push([id, city]); return true }, lookup: async (cnpj) => { asked.push(cnpj); return lookup(cnpj) }, pauseMs: 0, log: {} })
  assert.equal(await filler.run(), 1)
  assert.deepEqual(asked, ['11222333000181', '99888777000166'], 'the typed city and the CPF are left alone')
  assert.deepEqual(saved, [[1, 'CATU / BA']])
  assert.equal(await filler.run(), 0)
  assert.equal(asked.length, 2, 'not asked twice')
  filler.forget(4)
  await filler.run()
  assert.deepEqual(asked.slice(2), ['99888777000166'], 'saved again by a person: asked again')
})

test('a client saved without a city gets the city of its CNPJ, shown in the history; a typed one stays', async (t) => {
  const asked = []
  const fixture = await createWorkflowFixture({ clientCityLookup: async (cnpj) => { asked.push(cnpj); return cnpj === '11222333000181' ? 'CATU / BA' : notFound() } })
  t.after(() => fixture.close())
  const request = (...args) => fixture.adminRequest(...args)
  const clientOf = async (id) => (await request('/clients')).data.items.find((item) => String(item.id) === String(id))
  const created = (await request('/clients', 'POST', { name: 'Cliente Teste', documentType: 'cnpj', document: '11222333000181' })).data.item
  await fixture.clientCities.run()
  assert.equal((await clientOf(created.id)).city, 'CATU / BA')
  const history = (await request(`/registry-history/clients/${created.id}`)).data.items
  assert.ok(history.some((event) => event.userName === 'Sistema' && /consulta do CNPJ/.test(event.note)), JSON.stringify(history))
  // A city typed by a person is never looked up nor replaced.
  const typed = (await request('/clients', 'POST', { name: 'Outro cliente', documentType: 'cnpj', document: '44555666000172', city: 'SALVADOR / BA' })).data.item
  await fixture.clientCities.run()
  assert.equal((await clientOf(typed.id)).city, 'SALVADOR / BA')
  assert.ok(!asked.includes('44555666000172'))
  // Not found: the city stays empty, to be typed or asked again when the client is saved again.
  const unknown = (await request('/clients', 'POST', { name: 'Sem cadastro público', documentType: 'cnpj', document: '99888777000166' })).data.item
  await fixture.clientCities.run()
  assert.equal((await clientOf(unknown.id)).city, '')
  assert.equal(asked.filter((cnpj) => cnpj === '99888777000166').length, 1)
})
