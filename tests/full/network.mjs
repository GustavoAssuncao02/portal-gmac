// The standalone LAN check expects three employees and four orders with history.
// Supply that baseline through the same endpoints a user would use.
import assert from 'node:assert/strict'
import { todayBahia, shiftMonth } from '../../server/payableRules.js'

const env = process.env
const url = new URL(env.LAN_URL)
assert.equal(url.hostname, '127.0.0.1')
assert.match(env.DB_NAME, /^gmac_test_full_[a-f0-9]+$/)
let token
async function request(route, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(new URL('/api' + route, url), { method, headers: {
    'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }),
  }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json()
  assert.ok(response.ok, `${method} ${route} (${response.status}): ${data.message || ''}`)
  return data
}
token = (await request('/auth/login', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).token
assert.ok(token)
for (let i = 1; i <= 3; i++) await request('/employees', { name: 'Pessoa da rede ' + i, cpf: '0000000050' + i,
  birthDate: '1990-01-01', email: `rede-${i}@example.invalid`, identification: '50' + i })
const labor = (await request('/labor-services')).items[0]
const deadline = shiftMonth(todayBahia(), 1)
for (let i = 1; i <= 4; i++) {
  const offer = (await request('/offers', { company: 'Cliente da rede', cnpj: '12345678000190', service: 'Ordem da rede ' + i,
    deadline, description: 'Ordem de serviço para verificar o histórico', quantity: 1 })).item
  const prefix = '/offers/' + offer.id
  await request(prefix + '/resources', { entryMode: 'total', kind: 'service', urgency: 'normal', serviceLocation: 'internal', stages: ['painting'], materials: [], laborEntries: [],
    stageTimes: { painting: 60 }, stageResources: { painting: { type: 'labor-service', id: labor.id } } }, 'PUT')
  await request(prefix + '/finish', {})
  await request(prefix + '/proposal', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
  await request(prefix + '/accept', {})
}
await import('../local-network.browser.mjs')
