import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import * as icons from 'lucide-react'
import { createWorkflowFixture } from './workflowFixture.js'
import { assetCategoryIcons, assetLink, assetNumber, defaultAssetCategories, nextAssetNumber, numberRange, plateNumber, warrantyState } from '../server/fixedAssetRules.js'
import { menuOrder } from '../server/menuOrder.js'
import { todayBahia } from '../server/payableRules.js'
import { storedFileInventory } from '../server/storedFiles.js'

// Patrimônio (2026-12-19): each thing has a number the system gives (or the one of its plate), nothing is deleted, the history
// keeps who it was with, and administrators and administrative employees do everything.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const notebook = { name: 'Notebook Dell', category: 'informatica', situation: 'in_use' }

async function portal(t) {
  const f = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => f.close())
  const token = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const request = (route, method, body, with_ = token) => f.request(`/fixed-assets${route}`, method, body, { Authorization: `Bearer ${with_}` })
  const add = async (fields = {}) => { const answer = await request('', 'POST', { ...notebook, ...fields }); assert.equal(answer.status, 201, answer.data.message); return answer.data }
  const raw = (route, options = {}) => fetch(`${f.url}/api/fixed-assets${route}`, { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } })
  const upload = async (name, type, body, kind = 'file') => { const response = await raw(`/uploads?kind=${kind}&name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body }); return { status: response.status, data: await response.json() } }
  const byNumber = (data, number) => data.items.find((item) => item.number === number)
  const history = async (id) => (await request(`/${id}/history`)).data.items
  return { f, request, add, raw, upload, byNumber, history }
}

test('the numbers: the next one, the plate that already exists and the link of the label', () => {
  assert.deepEqual([assetNumber(1), assetNumber(123), assetNumber(12345)], ['PAT-0001', 'PAT-0123', 'PAT-12345'])
  assert.deepEqual([nextAssetNumber([]), nextAssetNumber([{ number: 'PAT-0002' }, { number: 'PAT-0040' }, { number: 'ABC 77' }])], [1, 41])
  assert.deepEqual(['45', ' pat-45', 'PAT 0045', '0045', 'gm/12 a', 'A-7'].map(plateNumber), ['PAT-0045', 'PAT-0045', 'PAT-0045', 'PAT-0045', 'GM/12 A', 'A-7'])
  assert.deepEqual(['', '0', 'PAT-0000', '#12', 'A'.repeat(21)].map(plateNumber), [null, null, null, null, null])
  assert.equal(assetLink('https://portal.exemplo', 'GM/12 A'), 'https://portal.exemplo/?patrimonio=GM%2F12%20A')
  assert.deepEqual([numberRange(['PAT-0001']), numberRange(['PAT-0001', 'PAT-0002', 'PAT-0003'])], ['PAT-0001', 'PAT-0001 a PAT-0003'])
  assert.deepEqual([warrantyState({}, '2026-12-19'), warrantyState({ warrantyUntil: '2026-12-19' }, '2026-12-19'), warrantyState({ warrantyUntil: '2026-12-18' }, '2026-12-19')], ['', 'valid', 'expired'])
  assert.ok([...assetCategoryIcons, ...defaultAssetCategories.map((item) => item.icon)].every((name) => icons[name]), 'every icon exists')
  assert.ok(defaultAssetCategories.every((item) => assetCategoryIcons.includes(item.icon)))
})

test('Patrimônio is right below Configurações, also in a menu somebody had already put in order', () => {
  const after = (order) => order.top[order.top.indexOf('Configurações') + 1]
  assert.equal(after(menuOrder(null)), 'Patrimônio')
  assert.equal(after(menuOrder({ top: ['Configurações', 'Ticket', 'Ferramentas PDF'], groups: {} })), 'Patrimônio')
})

test('each unit has its number; the plates that already exist keep theirs and no number is used twice', async (t) => {
  const { request, add, byNumber, history } = await portal(t)
  const empty = (await request('')).data
  assert.deepEqual([empty.items.length, empty.nextNumber, empty.categories.length], [0, 1, 6])
  const one = await add({ brand: 'Dell', model: 'Latitude', serialNumber: 'SN-1', place: 'Escritório', responsible: 'Ana Souza', value: '4500.50', purchaseDate: '2026-03-02', warrantyUntil: '2027-03-02', supplier: 'Loja de Informática', invoiceNumber: '4955' })
  assert.deepEqual(one.created, ['PAT-0001'])
  const { valueCents, situation, createdByName, writeOff, files, photoId } = byNumber(one, 'PAT-0001')
  assert.deepEqual([valueCents, situation, createdByName, writeOff, files, photoId], [450050, 'in_use', 'Gustavo', null, [], null])
  // Three equal ones, each with its number.
  const three = await add({ name: 'Furadeira', category: 'ferramentas', situation: 'stored', quantity: 3, value: '300' })
  assert.deepEqual([three.created, three.nextNumber], [['PAT-0002', 'PAT-0003', 'PAT-0004'], 5])
  // A plate already on the machine: its number is informed, and the next ones come after the largest.
  assert.deepEqual((await add({ name: 'Torno', category: 'maquinas', number: '45' })).created, ['PAT-0045'])
  assert.deepEqual((await add({ name: 'Prensa', category: 'maquinas', number: 'gm 12' })).created, ['GM 12'])
  assert.deepEqual((await add({ name: 'Serra', category: 'maquinas', number: '12' })).created, ['PAT-0012'], 'a smaller plate is still free')
  assert.deepEqual((await add()).created, ['PAT-0046'])
  const refused = async (fields, text) => { const answer = await request('', 'POST', { ...notebook, ...fields }); assert.ok(answer.status >= 400 && answer.status < 500, `${answer.status}`); assert.match(answer.data.message, text) }
  await refused({ number: 'PAT 45' }, /PAT-0045 já é de TORNO/)
  await refused({ number: '#1' }, /número da plaqueta/)
  await refused({ number: '80', quantity: 2 }, /um patrimônio de cada vez/)
  await refused({ serialNumber: 'X', quantity: 2 }, /série/)
  await refused({ quantity: 101 }, /de 1 a 100/)
  await refused({ name: ' ' }, /nome/); await refused({ category: 'x' }, /categoria/); await refused({ situation: 'written_off' }, /situação/)
  await refused({ purchaseDate: '2999-01-01' }, /depois de hoje/); await refused({ purchaseDate: '2026-02-02', warrantyUntil: '2026-01-01' }, /garantia/); await refused({ value: 'abc' }, /valor/)
  assert.equal((await request('')).data.items.length, 8, 'nothing was registered by the refusals')
  // The same press sent twice registers once.
  const twice = [await add({ requestId: 'abc' }), await add({ requestId: 'abc' })]
  assert.deepEqual([twice[0].created, twice[1].created, twice[1].items.length], [['PAT-0047'], ['PAT-0047'], 9])
  assert.equal(twice[1].items.some((item) => 'requestId' in item), false)
  assert.match((await history(byNumber(one, 'PAT-0001').id))[0].text, /Responsável: ANA SOUZA · Setor ou local: ESCRITÓRIO · Valor: R\$ 4\.500,50/)
})

test('the history keeps who the asset was with, and a write-off keeps it out of use without deleting it', async (t) => {
  const { request, add, raw, byNumber, history } = await portal(t)
  const created = byNumber(await add({ responsible: 'Ana Souza', place: 'Escritório', value: '1000', purchaseDate: '2026-05-10' }), 'PAT-0001'), same = { ...notebook, responsible: 'Ana Souza', place: 'Escritório', value: '1000', purchaseDate: '2026-05-10' }
  const edited = await request(`/${created.id}`, 'PUT', { ...same, responsible: 'Bruno Lima', value: '1200.00', notes: 'Tela trocada', revision: created.revision })
  assert.equal(edited.status, 200, edited.data.message)
  const [last] = await history(created.id)
  assert.deepEqual([last.type, last.userName, last.changes, last.text], ['edited', 'Gustavo', [['Responsável', 'ANA SOUZA', 'BRUNO LIMA'], ['Valor', 'R$ 1.000,00', 'R$ 1.200,00']], 'Observação alterada'])
  // Nothing changed, nothing recorded; a window opened before the change of another person does not undo it.
  await request(`/${created.id}`, 'PUT', { ...same, responsible: 'Bruno Lima', value: '1200.00', notes: 'Tela trocada', revision: 2 })
  assert.equal((await history(created.id)).length, 2)
  const late = await request(`/${created.id}`, 'PUT', { ...same, revision: 1 })
  assert.deepEqual([late.status, /Outra pessoa alterou/.test(late.data.message)], [409, true])
  // The number given by the system does not change; the one of a plate may be corrected.
  assert.equal((await request(`/${created.id}`, 'PUT', { ...same, responsible: 'Bruno Lima', number: '99', revision: 2 })).data.items[0].number, 'PAT-0001')
  const plate = byNumber(await add({ number: '300' }), 'PAT-0300')
  assert.equal((await request(`/${plate.id}`, 'PUT', { ...notebook, number: '301' })).data.items.at(-1).number, 'PAT-0301')
  assert.equal((await request(`/${plate.id}`, 'PUT', { ...notebook, number: '1' })).status, 409)

  const off = (body) => request(`/${created.id}/write-off`, 'POST', body), today = todayBahia()
  assert.match((await off({ reason: 'x', date: today })).data.message, /motivo/)
  assert.match((await off({ reason: 'sold', date: '2999-01-01' })).data.message, /depois de hoje/)
  assert.match((await off({ reason: 'sold', date: '2026-01-01' })).data.message, /depois da compra, em 10\/05\/2026/)
  assert.match((await off({ reason: 'other', date: today })).data.message, /observação/)
  const done = await off({ reason: 'sold', date: today, note: 'Vendido para o João' })
  assert.deepEqual([done.status, done.data.items.length, byNumber(done.data, 'PAT-0001').writeOff.reason], [200, 2, 'sold'])
  assert.equal((await off({ reason: 'sold', date: today })).status, 409)
  assert.match((await request(`/${created.id}`, 'PUT', same)).data.message, /Desfaça a baixa/)
  assert.equal(done.data.nextNumber, 302, 'the number of a written off asset is never free again')
  const back = await request(`/${created.id}/write-off`, 'DELETE')
  assert.deepEqual([back.status, byNumber(back.data, 'PAT-0001').writeOff, (await request(`/${created.id}/write-off`, 'DELETE')).status], [200, null, 409])
  assert.deepEqual((await history(created.id)).map((item) => item.type), ['restored', 'written_off', 'edited', 'edited', 'created'])
  assert.match((await history(created.id))[1].text, /^Vendido · .* · Vendido para o João$/)
  assert.equal((await raw(`/${created.id}`, { method: 'DELETE' })).status, 404, 'there is no way to delete')
})

test('the photo and the attachments: shared by the units registered together and gone from the disk when nothing uses them', async (t) => {
  const { f, request, add, raw, upload, byNumber, history } = await portal(t), folder = path.join(f.directory, 'data', 'fixed-asset-files')
  const picture = (color) => sharp({ create: { width: 2400, height: 1800, channels: 3, background: color } }).jpeg().toBuffer()
  const photo = await upload('foto.jpg', 'image/jpeg', await picture('#336699'), 'photo'), note = await upload('nota.pdf', 'application/pdf', Buffer.from('%PDF-1.4 nota'))
  assert.deepEqual([photo.status, note.status, photo.data.item.contentType], [201, 201, 'image/webp'])
  assert.equal((await upload('nada.jpg', 'image/jpeg', Buffer.from('isto não é uma foto'), 'photo')).status, 400)
  const data = await add({ quantity: 2, photoId: photo.data.item.id, fileIds: [note.data.item.id] }), [first, second] = data.items
  assert.deepEqual([first.photoId, second.photoId, first.files[0].name, first.files[0].byName], [photo.data.item.id, photo.data.item.id, 'nota.pdf', 'Gustavo'])
  const large = await sharp(Buffer.from(await (await raw(`/photos/${first.photoId}`)).arrayBuffer())).metadata()
  assert.deepEqual([large.format, large.width, large.height], ['webp', 1400, 1050])
  const minis = (await request(`/photos?ids=${first.photoId},../../offers`)).data.items
  assert.deepEqual(Object.keys(minis), [first.photoId]); assert.match(minis[first.photoId], /^data:image\/webp;base64,/)
  const download = await raw(`/${second.id}/files/${note.data.item.id}`)
  assert.deepEqual([await download.text(), /nota\.pdf/.test(download.headers.get('content-disposition'))], ['%PDF-1.4 nota', true])
  assert.equal((await add({ photoId: photo.data.item.id }).catch((error) => error)).code, 'ERR_ASSERTION', 'a photo already used is sent again')
  const inventory = await f.serverModule('store.js').then(({ readStore }) => readStore()), area = storedFileInventory(inventory, path.join(f.directory, 'data')).find((item) => item.label === 'Patrimônio')
  assert.deepEqual(area.files.map((file) => file.name).sort(), ['Foto', 'nota.pdf'], 'each file once, in the check of the files on the disk')

  const other = await upload('outra.png', 'image/png', await sharp({ create: { width: 90, height: 60, channels: 3, background: '#aa3311' } }).png().toBuffer(), 'photo')
  await request(`/${first.id}`, 'PUT', { ...notebook, photoId: other.data.item.id, fileIds: [] })
  assert.equal((await history(first.id))[0].text, 'Foto trocada · Anexo removido: nota.pdf')
  assert.ok((await readdir(folder)).includes(photo.data.item.id), 'the other unit still uses them')
  await request(`/${second.id}`, 'PUT', { ...notebook, photoId: null, fileIds: [] })
  assert.deepEqual((await readdir(folder)).sort(), [other.data.item.id, `${other.data.item.id}-mini`].sort())
  // Sent and never used: it leaves a day later, when another file is sent.
  const lost = await upload('esquecido.pdf', 'application/pdf', Buffer.from('x'))
  await f.mutateStore((store) => { for (const item of store.fixedAssetUploads) item.at = '2026-01-01T00:00:00.000Z' })
  const fresh = await upload('novo.pdf', 'application/pdf', Buffer.from('y')), left = await readdir(folder)
  assert.deepEqual([left.includes(lost.data.item.id), left.includes(fresh.data.item.id), byNumber((await request('')).data, 'PAT-0001').photoId], [false, true, other.data.item.id])
})

test('the categories are created, renamed and deleted, moving their assets', async (t) => {
  const { request, add } = await portal(t)
  await add(); await add({ category: 'ferramentas', name: 'Alicate' })
  const view = (await request('/categories')).data
  assert.deepEqual(view.items.map((item) => [item.label, item.count]), [['Informática', 1], ['Ferramentas', 1], ['Máquinas', 0], ['Móveis', 0], ['Veículos', 0], ['Outros', 0]])
  const created = await request('/categories', 'POST', { label: 'Segurança', icon: 'Shield' }), { key } = created.data.item
  assert.deepEqual([created.status, created.data.items.length], [201, 7])
  assert.equal((await request('/categories', 'POST', { label: 'segurança', icon: 'Shield' })).status, 409)
  assert.equal((await request('/categories', 'POST', { label: 'Outra', icon: 'Spline' })).status, 400)
  assert.equal((await request(`/categories/${key}`, 'PUT', { label: 'EPI', icon: 'HardHat' })).data.items.at(-1).label, 'EPI')
  assert.equal((await request('/categories/informatica', 'DELETE', {})).status, 400, 'where its assets go is asked')
  const removed = await request('/categories/informatica', 'DELETE', { moveTo: key })
  assert.deepEqual([removed.data.moved, removed.data.items.find((item) => item.key === key).count, (await request('')).data.items[0].category], [1, 1, key])
})

test('administrative employees do everything; the suggestions leave the TV account out; nobody else enters', async (t) => {
  const { f, request, add } = await portal(t), admin = f.admin
  const person = { name: 'Carla Dias', birthDate: '1990-01-01', cpf: '00000000004', email: 'carla@example.invalid', identification: '', type: 'administrative', password: 'senha123', accessCode: '1111' }
  assert.equal((await f.adminRequest('/employees', 'POST', person, admin)).status, 201)
  await f.mutateStore((store) => { store.employees.push({ ...store.employees[0], id: 'tv', name: 'PAINEL TV', cpf: '00000000009', panelAccount: true }); store.sectors = [{ id: 's', name: 'Usinagem' }]; store.suppliers = [{ id: 'f', name: 'Loja Central', document: '1' }] })
  const staff = (await f.request('/auth/login', 'POST', { cpf: person.cpf, password: person.password })).data.token
  const created = await request('', 'POST', { ...notebook, responsible: 'carla dias', place: 'Sala de reunião' }, staff)
  assert.deepEqual([created.status, created.data.items[0].createdByName], [201, 'Carla Dias'])
  assert.equal((await request(`/${created.data.items[0].id}/write-off`, 'POST', { reason: 'lost', date: todayBahia() }, staff)).status, 200)
  await add()
  const options = (await request('/options', 'GET', undefined, staff)).data
  assert.deepEqual([options.people, options.places, options.suppliers], [['Carla Dias', 'Gustavo'], ['Sala de reunião', 'Usinagem'], ['Loja Central']])
  assert.equal((await fetch(`${f.url}/api/fixed-assets`)).status, 401)
  assert.equal((await f.request('/fixed-assets', 'GET', undefined, { Authorization: `Bearer ${f.operatorToken}` })).status, 401)
})

test('Exportar and the labels follow what was chosen on the screen', async (t) => {
  const { add, raw } = await portal(t)
  await add({ quantity: 40, value: '10.50', brand: 'Dell', model: 'Latitude' })
  const post = (route, body) => raw(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const numbers = Array.from({ length: 40 }, (_, index) => assetNumber(40 - index))
  const excel = await post('/export', { format: 'xlsx', numbers: numbers.slice(0, 3), filters: ['Categoria: Informática'] })
  assert.match(excel.headers.get('content-disposition'), /gmac-patrimonio\.xlsx/)
  const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(await excel.arrayBuffer()))
  const sheet = book.worksheets[0], value = sheet.columnCount
  assert.deepEqual([2, 3, 4, 5].map((row) => sheet.getRow(row).getCell(1).value), ['PAT-0040', 'PAT-0039', 'PAT-0038', 'TOTAL'], 'in the order of the screen')
  assert.deepEqual([sheet.getRow(1).getCell(value).value, sheet.getRow(5).getCell(value).value], ['Valor (R$)', 31.5])
  const pdf = Buffer.from(await (await post('/export', { format: 'pdf', numbers })).arrayBuffer())
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert.equal((await post('/export', { format: 'pdf', numbers: [] })).status, 400)

  const pagesOf = (data) => (data.toString('latin1').match(/\/Type \/Page\b/g) || []).length
  const label = async (body) => { const answer = await post('/labels', { origin: 'https://portal.exemplo.com.br', ...body }); return { status: answer.status, name: answer.headers.get('content-disposition'), data: Buffer.from(await answer.arrayBuffer()) } }
  const a4 = await label({ layout: 'sheet', numbers }), single = await label({ layout: 'single', numbers: numbers.slice(0, 2) }), alone = await label({ layout: 'single', numbers: ['PAT-0001'] })
  assert.deepEqual([a4.status, pagesOf(a4.data), pagesOf(single.data), alone.name.includes('etiqueta-PAT-0001.pdf')], [200, 2, 2, true], '33 labels per sheet')
  assert.deepEqual([(await label({ layout: 'x', numbers })).status, (await label({ layout: 'sheet', numbers: ['PAT-9999'] })).status, (await label({ layout: 'sheet', numbers, origin: 'javascript:alert(1)' })).status], [400, 404, 400])
  if (process.env.FIXED_ASSET_LABELS) { await writeFile(path.join(process.env.FIXED_ASSET_LABELS, 'folha.pdf'), a4.data); await writeFile(path.join(process.env.FIXED_ASSET_LABELS, 'uma.pdf'), single.data); await writeFile(path.join(process.env.FIXED_ASSET_LABELS, 'lista.pdf'), pdf) }
})
