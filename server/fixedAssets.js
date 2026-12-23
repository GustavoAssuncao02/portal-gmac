import express from 'express'
import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { dataDirectory } from './dataDirectory.js'
import { exportPdf, exportWorkbook } from './documentExports.js'
import { employeeRecords, isPanel } from './employeeAccess.js'
import { MAX_QUANTITY, assetCategoryIcons, assetNumber, defaultAssetCategories, labelLayouts, limits, nextAssetNumber, plateNumber, situationLabel, situationOf, situations, totalCents, writeOffLabel, writeOffReasons } from './fixedAssetRules.js'
import { assetLabelsPdf } from './fixedAssetLabels.js'
import { cents, todayBahia, validDate } from './payableRules.js'
import { assetAuthors } from './recordAuthors.js'
import { ensureLists, mutateStore, readStore } from './store.js'
import { receiveFile, sendStoredFile, uploadLimits } from './uploads.js'

// Patrimônio (2026-12-19): the register of what the company owns (the rules are in server/fixedAssetRules.js). It stands alone:
// the suggestions come from the other registrations, but nothing here changes them nor depends on them. The photos and the
// attachments are files of the data folder; assets registered together share them, so a file only leaves the disk when no
// asset uses it anymore.
const directory = path.join(dataDirectory, 'fixed-asset-files')
const MB = 1024 * 1024, DAY = 86400000, MAX_PHOTO_MB = 25, MAX_LABELS = 1000, MAX_EXPORT = 5000, MAX_FILES = 20
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
const upper = (value) => String(value ?? '').toLocaleUpperCase('pt-BR')
const day = (value) => value ? value.split('-').reverse().join('/') : ''
const money = (value) => value == null ? '' : (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
const fileId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const photoFile = (id) => path.join(directory, id), miniFile = (id) => path.join(directory, `${id}-mini`)
const init = (store) => ensureLists(store, ['fixedAssets', 'fixedAssetEvents', 'fixedAssetUploads'])
const find = (store, id) => store.fixedAssets.find((item) => item.id === id) || fail('Patrimônio não encontrado.', 404)
const categoriesOf = (store) => store.fixedAssetCategories?.length ? store.fixedAssetCategories : defaultAssetCategories
const record = (store, actor, type, asset, extra = {}) => store.fixedAssetEvents.push({ id: randomUUID(), at: new Date().toISOString(), type, assetId: asset.id, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', ...extra })
const inOrder = (left, right) => left.number.localeCompare(right.number, 'pt-BR', { numeric: true })

const overview = (store) => {
  const authors = assetAuthors(store.fixedAssetEvents), items = [...store.fixedAssets].sort(inOrder).map(({ requestId, ...asset }) => ({ ...asset, ...authors.get(asset.id) }))
  return { today: todayBahia(), items, categories: categoriesOf(store), nextNumber: nextAssetNumber(items) }
}
function categoriesView(store) {
  const items = categoriesOf(store), counts = new Map(items.map((item) => [item.key, 0]))
  for (const asset of store.fixedAssets) counts.set(asset.category, (counts.get(asset.category) || 0) + 1)
  return { items: items.map((item) => ({ ...item, count: counts.get(item.key) || 0 })), icons: assetCategoryIcons }
}

const optionalDate = (value, message) => !value ? '' : validDate(value) ? value : fail(message)
function fieldsOf(store, body, today) {
  const name = clean(body.name, limits.name), category = String(body.category || ''), situation = String(body.situation || '')
  if (!name) fail('Informe o nome do patrimônio.')
  if (!categoriesOf(store).some((item) => item.key === category)) fail('Selecione a categoria.')
  if (!situations.some(([key]) => key === situation)) fail('Selecione a situação.')
  const purchaseDate = optionalDate(body.purchaseDate, 'Informe uma data de compra válida.'), warrantyUntil = optionalDate(body.warrantyUntil, 'Informe uma data válida para o fim da garantia.')
  if (purchaseDate > today) fail('A data da compra não pode ser depois de hoje.')
  if (warrantyUntil && purchaseDate && warrantyUntil < purchaseDate) fail('O fim da garantia deve ser depois da data da compra.')
  let valueCents = null
  if (body.value != null && body.value !== '') { try { valueCents = cents(body.value) } catch (error) { fail(error.message) } }
  return {
    name, category, situation, brand: clean(body.brand, limits.brand), model: clean(body.model, limits.model), serialNumber: clean(body.serialNumber, limits.serialNumber), place: clean(body.place, limits.place), responsible: clean(body.responsible, limits.responsible),
    purchaseDate, valueCents, supplier: clean(body.supplier, limits.supplier), invoiceNumber: clean(body.invoiceNumber, limits.invoiceNumber), warrantyUntil, notes: String(body.notes ?? '').trim().slice(0, limits.notes),
  }
}
// A plate that already exists: free text with a shape of its own, and never the number of another asset.
function informedNumber(store, value, current = null) {
  const number = plateNumber(value) || fail(`Informe o número da plaqueta com até ${limits.plate} letras e números.`), owner = store.fixedAssets.find((item) => item.number === number && item.id !== current?.id)
  if (owner) fail(`O número ${number} já é de ${upper(owner.name)}${owner.writeOff ? ', que está baixado' : ''}.`, 409)
  return number
}

// The files sent before the form is saved: each one is used by who sent it, once.
function claim(store, actor, id, kind) {
  const upload = store.fixedAssetUploads.find((item) => item.id === id && item.kind === kind && String(item.userId) === String(actor.id))
  return upload || fail(kind === 'photo' ? 'Envie a foto novamente.' : 'Envie o anexo novamente.')
}
function filesOf(store, actor, body, current = null) {
  const ids = body.fileIds === undefined ? (current?.files || []).map((file) => file.id) : Array.isArray(body.fileIds) ? [...new Set(body.fileIds.map(String))] : fail('Anexos inválidos.')
  if (ids.length > MAX_FILES) fail(`Cada patrimônio pode ter até ${MAX_FILES} anexos.`)
  const files = ids.map((id) => {
    const kept = current?.files.find((file) => file.id === id)
    if (kept) return kept
    const { name, contentType, size, at } = claim(store, actor, id, 'file')
    return { id, name, contentType, size, at, byName: actor.name }
  })
  const photoId = body.photoId === undefined ? current?.photoId || null : body.photoId ? String(body.photoId) : null
  if (photoId && photoId !== current?.photoId) claim(store, actor, photoId, 'photo')
  const used = new Set([...ids, photoId])
  store.fixedAssetUploads = store.fixedAssetUploads.filter((item) => !used.has(item.id))
  return { files, photoId }
}
const usedFiles = (store) => new Set([...store.fixedAssets.flatMap((asset) => [asset.photoId, ...asset.files.map((file) => file.id)]), ...store.fixedAssetUploads.map((item) => item.id)])
// After the change is saved: a file no asset uses leaves the disk.
async function discardUnused(ids) {
  if (!ids.length) return
  const store = await readStore(); init(store)
  const used = usedFiles(store)
  for (const id of ids) if (id && !used.has(id)) for (const file of [photoFile(id), miniFile(id)]) await rm(file, { force: true }).catch(() => {})
}

const labels = { number: 'Número', name: 'Nome', category: 'Categoria', situation: 'Situação', place: 'Setor ou local', responsible: 'Responsável', brand: 'Marca', model: 'Modelo', serialNumber: 'Número de série', purchaseDate: 'Data da compra', valueCents: 'Valor', supplier: 'Fornecedor', invoiceNumber: 'Nota fiscal', warrantyUntil: 'Fim da garantia' }
// What an edition changed, as its history shows it: [label, before, after]; what has no before and after is a text.
function changesOf(store, before, after) {
  const show = (key, value) => key === 'category' ? categoriesOf(store).find((item) => item.key === value)?.label || '' : key === 'situation' ? situationLabel(value) : key === 'valueCents' ? money(value) : /Date|Until/.test(key) ? day(value) : key === 'number' ? value : upper(value)
  const changes = Object.keys(labels).filter((key) => (before[key] ?? '') !== (after[key] ?? '')).map((key) => [labels[key], show(key, before[key]) || '—', show(key, after[key]) || '—'])
  const kept = new Set(after.files.map((file) => file.id)), known = new Set(before.files.map((file) => file.id))
  const texts = [
    before.notes !== after.notes && 'Observação alterada', before.photoId !== after.photoId && (!after.photoId ? 'Foto removida' : before.photoId ? 'Foto trocada' : 'Foto adicionada'),
    ...after.files.filter((file) => !known.has(file.id)).map((file) => `Anexo adicionado: ${file.name}`), ...before.files.filter((file) => !kept.has(file.id)).map((file) => `Anexo removido: ${file.name}`),
  ].filter(Boolean)
  return changes.length || texts.length ? { changes, text: texts.join(' · ') } : null
}

// Every column in Excel; in the PDF, the ones that fit a page.
function report(store, assets, format, filters) {
  const categories = new Map(categoriesOf(store).map((item) => [item.key, item.label])), excel = format === 'xlsx', reais = (value) => value == null ? '' : value / 100
  const columns = [
    ['Número', (item) => item.number], ['Patrimônio', (item) => excel ? upper(item.name) : [upper(item.name), upper([item.brand, item.model].filter(Boolean).join(' '))].filter(Boolean).join(' · ')], ['Categoria', (item) => categories.get(item.category) || ''],
    ['Situação', (item) => situationLabel(situationOf(item))], ['Setor ou local', (item) => upper(item.place)], ['Responsável', (item) => upper(item.responsible)],
    ...excel ? [['Marca', (item) => upper(item.brand)], ['Modelo', (item) => upper(item.model)], ['Número de série', (item) => upper(item.serialNumber)], ['Data da compra', (item) => day(item.purchaseDate)], ['Fornecedor', (item) => upper(item.supplier)], ['Nota fiscal', (item) => item.invoiceNumber], ['Fim da garantia', (item) => day(item.warrantyUntil)], ['Observação', (item) => item.notes],
      ['Motivo da baixa', (item) => item.writeOff ? writeOffLabel(item.writeOff.reason) : ''], ['Data da baixa', (item) => day(item.writeOff?.date)], ['Observação da baixa', (item) => item.writeOff?.note || ''], ['Cadastrado em', (item) => new Date(item.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })], ['Cadastrado por', (item) => upper(item.createdByName)]] : [],
    ['Valor (R$)', (item) => reais(item.valueCents)],
  ]
  const rows = assets.map((item) => columns.map(([, value]) => value(item))), total = totalCents(assets)
  // The PDF already says the total on top.
  if (excel && rows.length > 1) rows.push(columns.map((_column, index) => index === 0 ? 'TOTAL' : index === columns.length - 1 ? reais(total) : ''))
  return {
    title: 'Patrimônio', eyebrow: 'Patrimônio', generatedAt: new Date().toISOString(), start: '', end: '', summary: [['Patrimônios', String(assets.length)], ['Valor total', money(total)]],
    notes: (Array.isArray(filters) ? filters : []).slice(0, 20).map((text) => clean(text, 300)).filter(Boolean), sections: [{ name: 'Patrimônio', columns: columns.map(([label]) => label), rows, ...(rows.length > assets.length ? { totalRow: true } : {}) }],
  }
}

export default function createFixedAssetsRouter(accounts, pool, requireAdmin) {
  const router = express.Router()
  router.use('/fixed-assets', requireAdmin, async (request, _response, next) => { try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) } })
  const handle = (fn) => async (req, res, next) => { try { await fn(req, res) } catch (error) { next(error) } }
  const read = async () => { const store = await readStore(); init(store); return store }
  // Every change answers with the whole list, already updated.
  const change = (fn, status = 200) => handle(async (req, res) => {
    const leaving = [], result = await mutateStore((store) => { init(store); const extra = fn(store, req, leaving); return { ...overview(store), ...(extra || {}) } })
    await discardUnused(leaving)
    res.status(status).json(result)
  })
  const chosen = (store, ids, most) => {
    if (!Array.isArray(ids) || !ids.length) fail('Selecione pelo menos um patrimônio.')
    if (ids.length > most) fail(`Selecione até ${most.toLocaleString('pt-BR')} patrimônios de cada vez.`)
    const known = new Map(store.fixedAssets.map((item) => [item.number, item]))
    return ids.map((number) => known.get(String(number)) || fail('Patrimônio não encontrado.', 404))
  }
  const send = (res, output, name, type) => { res.set('Cache-Control', 'no-store').attachment(name); res.setHeader('Content-Type', type); res.send(Buffer.from(output)) }

  router.get('/fixed-assets', handle(async (_req, res) => res.set('Cache-Control', 'no-store').json(overview(await read()))))
  // What the form suggests while typing; another text is always accepted.
  router.get('/fixed-assets/options', handle(async (_req, res) => {
    const [store, employees, admins] = await Promise.all([read(), employeeRecords(pool), accounts.admins()]), names = (list) => {
      const found = new Map()
      for (const name of list.map((item) => clean(item, 120)).filter(Boolean)) if (!found.has(upper(name))) found.set(upper(name), name)
      return [...found.values()].sort((left, right) => left.localeCompare(right, 'pt-BR'))
    }
    const used = (field) => store.fixedAssets.map((item) => item[field])
    res.set('Cache-Control', 'no-store').json({
      people: names([...employees.filter((item) => item.active !== false && !isPanel(item)).map((item) => item.name), ...admins.map((item) => item.name), ...used('responsible')]),
      places: names([...(store.sectors || []).map((item) => item.name), ...used('place')]), suppliers: names([...(store.suppliers || []).map((item) => item.name), ...used('supplier')]), brands: names(used('brand')),
    })
  }))

  // The categories answer as the ones of the stock do (src/StockCategories.jsx shows both).
  const categoryFields = (store, body, key = null) => {
    const label = clean(body?.label, 40), icon = String(body?.icon || ''), same = categoriesOf(store).find((item) => item.key !== key && upper(item.label) === upper(label))
    if (!label) fail('Informe o nome da categoria.')
    if (!assetCategoryIcons.includes(icon)) fail('Escolha um ícone da lista.')
    if (same) fail(`Já existe a categoria "${same.label}".`, 409)
    return { label, icon }
  }
  const changeCategories = (fn, status = 200) => handle(async (req, res) => res.status(status).json(await mutateStore((store) => {
    init(store); store.fixedAssetCategories = categoriesOf(store).map((item) => ({ ...item }))
    const extra = fn(store, req)
    return { ...categoriesView(store), ...extra }
  })))
  const categoryOf = (store, key) => store.fixedAssetCategories.find((item) => item.key === key) || fail('Categoria não encontrada.', 404)
  router.get('/fixed-assets/categories', handle(async (_req, res) => res.set('Cache-Control', 'no-store').json(categoriesView(await read()))))
  router.post('/fixed-assets/categories', changeCategories((store, req) => {
    const item = { key: `c-${randomUUID().slice(0, 8)}`, ...categoryFields(store, req.body) }
    store.fixedAssetCategories.push(item)
    return { item }
  }, 201))
  router.put('/fixed-assets/categories/:key', changeCategories((store, req) => ({ item: Object.assign(categoryOf(store, req.params.key), categoryFields(store, req.body, req.params.key)) })))
  router.delete('/fixed-assets/categories/:key', changeCategories((store, req) => {
    const item = categoryOf(store, req.params.key), assets = store.fixedAssets.filter((asset) => asset.category === item.key), moveTo = String(req.body?.moveTo || '')
    if (store.fixedAssetCategories.length === 1) fail('O patrimônio precisa de pelo menos uma categoria.', 409)
    if (assets.length && (moveTo === item.key || !store.fixedAssetCategories.some((other) => other.key === moveTo))) fail('Escolha para qual categoria vão os patrimônios desta.')
    for (const asset of assets) asset.category = moveTo
    store.fixedAssetCategories = store.fixedAssetCategories.filter((other) => other !== item)
    return { moved: assets.length }
  }))

  // The photo and the attachments are sent before the form is saved; what was never used leaves after a day.
  router.post('/fixed-assets/uploads', handle(async (req, res) => {
    const photo = req.query.kind === 'photo', file = { id: randomUUID(), kind: photo ? 'photo' : 'file', name: path.basename(clean(req.query.name, 200)), contentType: clean(req.query.type, 160) || 'application/octet-stream', userId: req.actor.id, at: new Date().toISOString() }
    if (!file.name) fail('Nome de arquivo inválido.')
    const received = await receiveFile(req, directory, file.id, photo ? { ...uploadLimits(), maxBytes: MAX_PHOTO_MB * MB } : undefined)
    if (!received) fail(photo ? 'Selecione uma foto.' : 'Selecione um arquivo.')
    const discard = async () => { await received.discard(); await rm(miniFile(file.id), { force: true }).catch(() => {}) }, old = []
    try {
      file.size = received.size
      if (photo) {
        const input = await readFile(photoFile(file.id)), image = (width, quality) => sharp(input, { limitInputPixels: 120e6 }).rotate().resize(width, width, { fit: 'inside', withoutEnlargement: true }).webp({ quality }).toBuffer()
        const [large, mini] = await Promise.all([image(1400, 80), image(160, 72)]).catch(() => fail('Não foi possível abrir esta foto. Escolha uma imagem JPG, PNG ou WebP.'))
        await writeFile(photoFile(file.id), large); await writeFile(miniFile(file.id), mini)
        Object.assign(file, { contentType: 'image/webp', size: large.length })
      }
      await mutateStore((store) => {
        init(store)
        const limit = new Date(Date.now() - DAY).toISOString()
        old.push(...store.fixedAssetUploads.filter((item) => item.at < limit).map((item) => item.id))
        store.fixedAssetUploads = [...store.fixedAssetUploads.filter((item) => item.at >= limit), file]
      })
    } catch (error) { await discard(); throw error }
    await discardUnused(old)
    res.status(201).json({ item: { id: file.id, name: file.name, size: file.size, contentType: file.contentType } })
  }))
  // The small pictures of the rows on the screen, in one answer; a photo never changes, a new one has another id.
  router.get('/fixed-assets/photos', handle(async (req, res) => {
    const ids = [...new Set(String(req.query.ids || '').split(','))].filter((id) => fileId.test(id)).slice(0, 100), items = {}
    await Promise.all(ids.map(async (id) => { try { items[id] = `data:image/webp;base64,${(await readFile(miniFile(id))).toString('base64')}` } catch { items[id] = null } }))
    res.set('Cache-Control', 'no-store').json({ items })
  }))
  router.get('/fixed-assets/photos/:id', handle(async (req, res) => {
    const store = await read(), id = req.params.id
    if (!store.fixedAssets.some((item) => item.photoId === id)) fail('Foto não encontrada.', 404)
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=604800' })
    await sendStoredFile(res, photoFile(id))
  }))

  router.post('/fixed-assets/labels', handle(async (req, res) => {
    const store = await read(), assets = chosen(store, req.body.numbers, MAX_LABELS), layout = Object.hasOwn(labelLayouts, req.body.layout) ? req.body.layout : fail('Escolha o tamanho da etiqueta.')
    const address = URL.canParse(String(req.body.origin)) ? new URL(String(req.body.origin)) : null
    if (!/^https?:$/.test(address?.protocol)) fail('Endereço do portal inválido.')
    const output = await assetLabelsPdf(assets.map((asset) => ({ number: asset.number, name: upper(asset.name), detail: upper([asset.brand, asset.model].filter(Boolean).join(' ')) })), { layout, origin: address.origin })
    send(res, output, assets.length === 1 ? `etiqueta-${assets[0].number.replace(/[^\w-]+/g, '-')}.pdf` : 'etiquetas-patrimonio.pdf', 'application/pdf')
  }))
  router.post('/fixed-assets/export', handle(async (req, res) => {
    const store = await read(), { format } = req.body
    if (!['pdf', 'xlsx'].includes(format)) fail('Formato inválido.')
    const data = report(store, chosen(store, req.body.numbers, MAX_EXPORT), format, req.body.filters)
    send(res, format === 'pdf' ? await exportPdf(data, { orientation: 'landscape' }) : await exportWorkbook(data), `gmac-patrimonio.${format}`, format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  }))

  // Several equal units are registered at once, each one with its number.
  router.post('/fixed-assets', change((store, req) => {
    const requestId = clean(req.body.requestId, 60), repeated = requestId && store.fixedAssets.filter((item) => item.requestId === requestId)
    if (repeated?.length) return { created: repeated.map((item) => item.number) }
    const quantity = Number(req.body.quantity ?? 1)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) fail(`Informe a quantidade, de 1 a ${MAX_QUANTITY}.`)
    const fields = fieldsOf(store, req.body, todayBahia()), plate = clean(req.body.number, 40)
    if (quantity > 1 && plate) fail('O número da plaqueta é informado em um patrimônio de cada vez.')
    if (quantity > 1 && fields.serialNumber) fail('O número de série é informado em um patrimônio de cada vez.')
    const informed = plate ? informedNumber(store, plate) : '', first = nextAssetNumber(store.fixedAssets), media = filesOf(store, req.actor, req.body), at = new Date().toISOString()
    const created = Array.from({ length: quantity }, (_, index) => ({ id: randomUUID(), number: informed || assetNumber(first + index), ...(informed ? { informedNumber: true } : {}), ...fields, photoId: media.photoId, files: media.files.map((file) => ({ ...file })), writeOff: null, revision: 1, createdAt: at, createdByName: req.actor.name, ...(requestId ? { requestId } : {}) }))
    store.fixedAssets.push(...created)
    for (const asset of created) record(store, req.actor, 'created', asset, { text: [asset.responsible && `Responsável: ${upper(asset.responsible)}`, asset.place && `Setor ou local: ${upper(asset.place)}`, asset.valueCents != null && `Valor: ${money(asset.valueCents)}`].filter(Boolean).join(' · ') })
    return { created: created.map((item) => item.number) }
  }, 201))
  router.put('/fixed-assets/:id', change((store, req, leaving) => {
    const asset = find(store, req.params.id)
    if (asset.writeOff) fail('Este patrimônio está baixado. Desfaça a baixa antes de alterar.', 409)
    if (req.body.revision !== undefined && Number(req.body.revision) !== asset.revision) fail('Outra pessoa alterou este patrimônio agora há pouco. Feche a janela e abra de novo para ver como ficou.', 409)
    const before = { ...asset, files: [...asset.files] }, number = asset.informedNumber && req.body.number !== undefined ? informedNumber(store, req.body.number, asset) : asset.number
    const after = { ...fieldsOf(store, req.body, todayBahia()), number, ...filesOf(store, req.actor, req.body, asset) }, changes = changesOf(store, before, after)
    if (!changes) return
    Object.assign(asset, after, { revision: asset.revision + 1 })
    record(store, req.actor, 'edited', asset, changes)
    leaving.push(before.photoId, ...before.files.map((file) => file.id))
  }))
  router.post('/fixed-assets/:id/write-off', change((store, req) => {
    const asset = find(store, req.params.id), today = todayBahia(), { reason, date } = req.body, note = String(req.body.note ?? '').trim().slice(0, limits.writeOffNote)
    if (asset.writeOff) fail('Este patrimônio já está baixado.', 409)
    if (!writeOffReasons.some(([key]) => key === reason)) fail('Selecione o motivo da baixa.')
    if (!validDate(date)) fail('Informe uma data de baixa válida.')
    if (date > today) fail('A data da baixa não pode ser depois de hoje.')
    if (asset.purchaseDate && date < asset.purchaseDate) fail(`A baixa deve ser depois da compra, em ${day(asset.purchaseDate)}.`)
    if (reason === 'other' && !note) fail('Informe o motivo da baixa na observação.')
    asset.writeOff = { reason, date, note, at: new Date().toISOString(), byName: req.actor.name }
    asset.revision += 1
    record(store, req.actor, 'written_off', asset, { text: [writeOffLabel(reason), day(date), note].filter(Boolean).join(' · ') })
  }))
  router.delete('/fixed-assets/:id/write-off', change((store, req) => {
    const asset = find(store, req.params.id)
    if (!asset.writeOff) fail('Este patrimônio não está baixado.', 409)
    asset.writeOff = null
    asset.revision += 1
    record(store, req.actor, 'restored', asset, { text: `De volta como ${situationLabel(asset.situation).toLocaleLowerCase('pt-BR')}` })
  }))
  router.get('/fixed-assets/:id/history', handle(async (req, res) => { const store = await read(); find(store, req.params.id); res.set('Cache-Control', 'no-store').json({ items: store.fixedAssetEvents.filter((item) => item.assetId === req.params.id).reverse() }) }))
  router.get('/fixed-assets/:id/files/:fileId', handle(async (req, res) => {
    const file = find(await read(), req.params.id).files.find((item) => item.id === req.params.fileId) || fail('Arquivo não encontrado.', 404)
    res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`); res.setHeader('X-Content-Type-Options', 'nosniff')
    await sendStoredFile(res, path.join(directory, file.id))
  }))
  return router
}
