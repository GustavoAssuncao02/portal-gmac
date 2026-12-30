// The tables of the two stocks and the movements written in them, shared by "Dar entrada" (stockEntries.js) and by
// Almoxarifado › Separado (separations.js).
export const stocks = {
  factory: { label: 'Estoque', materials: 'inventory_materials', movements: 'inventory_movements', quantity: 'quantity_kg', minimum: 'minimum_kg', moved: 'quantity_kg', price: 'unit_price_kg', balance: 'balance_after_kg', author: false, unit: 'kg' },
  admin: { label: 'Estoque Administrativo', materials: 'admin_inventory_materials', movements: 'admin_inventory_movements', quantity: 'quantity', minimum: 'minimum', moved: 'quantity', price: 'unit_price', balance: 'balance_after', author: true, unit: 'un' },
}
// What came back to the stock by a correction of an OS is not a purchase.
export const RETURNS = ['Devolução da OS', 'Estorno de OS', 'Devolução do grupo de separação']

// Who typed the movement on the screen (2026-12-30, with "Dar baixa"): older movements and those of an OS have no name.
export async function ensureMovementAuthor(pool) {
  const [columns] = await pool.execute("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements'")
  if (columns.some((column) => column.name === 'user_name')) return
  try { await pool.execute('ALTER TABLE inventory_movements ADD COLUMN user_name VARCHAR(160) NULL') }
  catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error }
}

export const materialColumns = (stock) => `id, name, unit, ${stock.quantity} AS quantity, ${stock.minimum} AS minimum, unit_price AS unitPrice`
// The factory stock keeps the number of the OS in its own column; the administrative one, who did it (its OS goes in the notes).
export async function writeMovement(connection, stock, { materialId, type, quantity, unitPrice, balance, destination, notes, orderCode = null, actorName = null }) {
  const columns = ['material_id', 'movement_type', stock.moved, stock.price, stock.balance, 'destination', 'notes', stock.author ? 'user_name' : 'order_code']
  const [result] = await connection.execute(`INSERT INTO ${stock.movements} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, [materialId, type, quantity, unitPrice, balance, destination, notes, stock.author ? actorName : orderCode])
  return result.insertId
}

const round = (value) => Number(Number(value).toFixed(3))
export async function lockMaterial(connection, key, materialId) {
  const stock = stocks[key]
  const [[material]] = await connection.execute(`SELECT ${materialColumns(stock)} FROM ${stock.materials} WHERE id = ? FOR UPDATE`, [materialId])
  return material ? { ...material, quantity: Number(material.quantity), minimum: Number(material.minimum), unitPrice: Number(material.unitPrice) } : null
}
// `quantity` of a material leaves its stock at the average price, which stays as it was. A purchase that goes straight to its
// OS leaves at the price paid (`unitPrice`), and `nextPrice` is the average of what stays. The caller has the row locked
// (lockMaterial) and knows there is enough.
export async function moveOut(connection, key, material, { quantity, unitPrice = material.unitPrice, nextPrice = material.unitPrice, ...movement }) {
  const stock = stocks[key], balance = round(Math.max(0, material.quantity - quantity)), price = unitPrice
  await connection.execute(`UPDATE ${stock.materials} SET ${stock.quantity} = ?, unit_price = ? WHERE id = ?`, [balance, nextPrice, material.id])
  const movementId = await writeMovement(connection, stock, { notes: null, ...movement, materialId: material.id, type: 'exit', quantity, unitPrice: price, balance })
  return { movementId, balance, unitPrice: price, averagePrice: nextPrice }
}
// And comes back to it with what it cost (`cost`, in reais): the average price counts it as every entry.
export async function moveIn(connection, key, material, { quantity, cost, ...movement }) {
  const stock = stocks[key], balance = round(material.quantity + quantity), unitPrice = quantity > 0 ? cost / quantity : 0
  const average = balance > 0 ? (material.quantity * material.unitPrice + cost) / balance : material.unitPrice
  await connection.execute(`UPDATE ${stock.materials} SET ${stock.quantity} = ?, unit_price = ? WHERE id = ?`, [balance, average, material.id])
  const movementId = await writeMovement(connection, stock, { notes: null, ...movement, materialId: material.id, type: 'entry', quantity, unitPrice, balance })
  return { movementId, balance, unitPrice, averagePrice: average }
}
