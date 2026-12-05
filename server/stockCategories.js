import express from 'express'
import { randomUUID } from 'node:crypto'
import { adminMaterialIcons, materialIcons } from './materialIcons.js'

// Categorias do estoque (2026-12-05, ticket of the stock entry by the supplier's note): each stock has its own list of
// categories, the tiles of the stock filter and the "Categoria" of each material (kept in the `icon` column of the
// material, as the fixed icons were). Administrators and administrative employees create, rename and delete them on the
// stock screen ("Categorias") and in the entry window ("+ Nova categoria"). The lists start from the fixed icons of
// server/materialIcons.js; deleting a category moves its materials to another one, so no material is left without one.
export const stockCategoryTable = `CREATE TABLE IF NOT EXISTS stock_categories (
  stock VARCHAR(10) NOT NULL,
  category_key VARCHAR(24) NOT NULL,
  label VARCHAR(60) NOT NULL,
  icon VARCHAR(40) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  PRIMARY KEY (stock, category_key)
)`

export const stockCategoryKinds = {
  factory: { label: 'Estoque', table: 'inventory_materials', defaults: materialIcons },
  admin: { label: 'Estoque Administrativo', table: 'admin_inventory_materials', defaults: adminMaterialIcons },
}

// The icons a category may use (lucide names, drawn by src/MaterialAppearance.jsx): the ones of the first lists plus a
// gallery for the categories created later.
export const categoryIcons = [...new Set([
  ...materialIcons.map((item) => item.icon), ...adminMaterialIcons.map((item) => item.icon),
  'Spline', 'Plug', 'Cable', 'Gauge', 'Zap', 'Filter', 'Magnet', 'Tag', 'Ruler', 'Droplet', 'Fan', 'Shield', 'Star', 'Circle', 'Square',
  'Triangle', 'Pipette', 'Anchor', 'Drill', 'Scissors', 'Battery', 'Truck', 'Recycle', 'Thermometer', 'Paintbrush', 'Waves', 'Shirt',
  'Printer', 'Paperclip', 'Trash2', 'Construction', 'Cuboid', 'Shapes', 'Spool', 'Nut', 'Unplug', 'Pickaxe', 'Brush', 'Container', 'Fuel', 'Wind',
])]

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const text = (value, limit) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
const same = (left, right) => text(left, 60).toLocaleLowerCase('pt-BR') === text(right, 60).toLocaleLowerCase('pt-BR')
const kindOf = (stock) => Object.hasOwn(stockCategoryKinds, stock || '') ? stockCategoryKinds[stock] : fail('Estoque não encontrado.', 404)

// Creates the table and, for a stock without any category yet, its first list.
export async function ensureStockCategories(pool) {
  await pool.query(stockCategoryTable)
  for (const [stock, kind] of Object.entries(stockCategoryKinds)) {
    const [[row]] = await pool.query('SELECT COUNT(*) AS total FROM stock_categories WHERE stock = ?', [stock])
    if (Number(row.total)) continue
    for (const [index, item] of kind.defaults.entries()) await pool.query('INSERT IGNORE INTO stock_categories (stock, category_key, label, icon, position) VALUES (?, ?, ?, ?, ?)', [stock, item.key, item.label, item.icon, index])
  }
}

// The categories of a stock, in their order: { key, label, icon }. Without the table yet (a database of before), the fixed list.
export async function loadStockCategories(pool, stock) {
  const kind = kindOf(stock)
  if (typeof pool?.query !== 'function') return kind.defaults.map(({ key, label, icon }) => ({ key, label, icon }))
  try {
    const [rows] = await pool.query('SELECT category_key AS `key`, label, icon FROM stock_categories WHERE stock = ? ORDER BY position, label', [stock])
    return rows.length ? rows.map((row) => ({ key: row.key, label: row.label, icon: row.icon })) : kind.defaults.map(({ key, label, icon }) => ({ key, label, icon }))
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') return kind.defaults.map(({ key, label, icon }) => ({ key, label, icon }))
    throw error
  }
}

export default function createStockCategoriesRouter(pool, requireAdmin) {
  const router = express.Router()
  router.use('/stock-categories', requireAdmin)
  const handle = (work) => async (request, response) => {
    try { await work(request, response) } catch (error) {
      if (error.status) return response.status(error.status).json({ message: error.message })
      console.error('Falha nas categorias do estoque:', error)
      return response.status(500).json({ message: 'Não foi possível salvar as categorias do estoque.' })
    }
  }
  // The list with how many materials each category has (a material of a key no longer listed counts in the first one).
  async function view(stock) {
    const kind = kindOf(stock), items = await loadStockCategories(pool, stock)
    const [rows] = await pool.query(`SELECT icon, COUNT(*) AS total FROM ${kind.table} GROUP BY icon`)
    const counts = new Map(items.map((item) => [item.key, 0]))
    for (const row of rows) { const key = counts.has(row.icon) ? row.icon : items[0]?.key; if (key) counts.set(key, counts.get(key) + Number(row.total)) }
    return { items: items.map((item) => ({ ...item, count: counts.get(item.key) || 0 })), icons: categoryIcons }
  }
  const fields = (body, items, key = null) => {
    const label = text(body?.label, 40), icon = String(body?.icon || '')
    if (!label) fail('Informe o nome da categoria.')
    if (!categoryIcons.includes(icon)) fail('Escolha um ícone da lista.')
    if (items.some((item) => item.key !== key && same(item.label, label))) fail(`Já existe a categoria "${items.find((item) => same(item.label, label)).label}".`, 409)
    return { label, icon }
  }
  async function transaction(work) {
    const connection = await pool.getConnection()
    try { await connection.beginTransaction(); const result = await work(connection); await connection.commit(); return result }
    catch (error) { await connection.rollback().catch(() => {}); throw error }
    finally { connection.release() }
  }

  router.get('/stock-categories/:stock', handle(async (request, response) => {
    response.set('Cache-Control', 'no-store').json(await view(request.params.stock))
  }))

  router.post('/stock-categories/:stock', handle(async (request, response) => {
    const stock = request.params.stock
    const items = await loadStockCategories(pool, stock)
    const { label, icon } = fields(request.body, items)
    const key = `c-${randomUUID().slice(0, 8)}`
    const [[last]] = await pool.query('SELECT COALESCE(MAX(position), -1) AS position FROM stock_categories WHERE stock = ?', [stock])
    await pool.query('INSERT INTO stock_categories (stock, category_key, label, icon, position) VALUES (?, ?, ?, ?, ?)', [stock, key, label, icon, Number(last.position) + 1])
    response.status(201).json({ item: { key, label, icon }, ...await view(stock) })
  }))

  router.put('/stock-categories/:stock/:key', handle(async (request, response) => {
    const { stock, key } = request.params
    const items = await loadStockCategories(pool, stock)
    if (!items.some((item) => item.key === key)) fail('Categoria não encontrada.', 404)
    const { label, icon } = fields(request.body, items, key)
    await pool.query('UPDATE stock_categories SET label = ?, icon = ? WHERE stock = ? AND category_key = ?', [label, icon, stock, key])
    response.json({ item: { key, label, icon }, ...await view(stock) })
  }))

  // Deleting: its materials go to the category chosen (`moveTo`); the last category of a stock stays.
  router.delete('/stock-categories/:stock/:key', handle(async (request, response) => {
    const { stock, key } = request.params, kind = kindOf(stock)
    const moveTo = String(request.body?.moveTo ?? request.query.moveTo ?? '')
    const moved = await transaction(async (connection) => {
      const [rows] = await connection.query('SELECT category_key AS `key`, label FROM stock_categories WHERE stock = ? FOR UPDATE', [stock])
      if (!rows.some((row) => row.key === key)) fail('Categoria não encontrada.', 404)
      if (rows.length === 1) fail('O estoque precisa de pelo menos uma categoria.', 409)
      const [[used]] = await connection.query(`SELECT COUNT(*) AS total FROM ${kind.table} WHERE icon = ?`, [key])
      if (Number(used.total)) {
        if (!moveTo || moveTo === key || !rows.some((row) => row.key === moveTo)) fail('Escolha para qual categoria vão os materiais desta.')
        await connection.query(`UPDATE ${kind.table} SET icon = ? WHERE icon = ?`, [moveTo, key])
      }
      await connection.query('DELETE FROM stock_categories WHERE stock = ? AND category_key = ?', [stock, key])
      return Number(used.total)
    })
    response.json({ moved, ...await view(stock) })
  }))

  return router
}
