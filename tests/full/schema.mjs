import { readFile } from 'node:fs/promises'

export async function applyTestSchema(connection, database) {
  if (!/^gmac_test_[a-z0-9_]+$/.test(database)) throw new Error('O esquema requer um banco descartável.')
  const schema = await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8')
  await connection.query(schema.replaceAll('portal_gmac', database))
}
