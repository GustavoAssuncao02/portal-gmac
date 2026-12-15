import test from 'node:test'
import assert from 'node:assert/strict'
import { currentVersion, releaseNotes } from '../src/releaseNotes.js'

const parts = (version) => version.split('.').map(Number)
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; const index = x.findIndex((value, i) => value !== y[i]); return index >= 0 && x[index] > y[index] }

test('release notes list each version once, newest first, with a date and at least one note', () => {
  assert.equal(currentVersion, releaseNotes[0].version)
  for (const [index, { version, date, notes }] of releaseNotes.entries()) {
    assert.match(version, /^\d+\.\d+\.\d{2,}$/)
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(!Number.isNaN(Date.parse(date)), `${version} has a valid date`)
    assert.ok(notes.length > 0 && notes.every((note) => typeof note === 'string' && note.trim()), `${version} has notes`)
    const previous = releaseNotes[index + 1]
    if (!previous) continue
    assert.ok(newer(version, previous.version), `${version} comes after ${previous.version}`)
    assert.ok(date >= previous.date, `${version} is not dated before ${previous.version}`)
  }
})

// The notes are read by everybody who uses the portal; the Desenvolvedor screen is seen only by the developers
// (2026-11-27 and 2026-11-28: "não é para ter nada de desenvolvimento nas notas de atualização").
test('release notes never mention the Desenvolvedor screen', () => {
  for (const { version, notes } of releaseNotes) {
    for (const note of notes) assert.doesNotMatch(note, /Desenvolvedor/, `${version}: ${note}`)
  }
})

// 2026-12-15: the notes are grouped, a line with the screen or subject and its items starting with "•" (the user's model,
// written in the Desenvolvedor editor, showed the title as an item and "•" twice). Plain notes stay a list.
test('grouped notes: each title gets the "•" items below it; plain notes stay one list', async () => {
  const { releaseNoteGroups, releaseNoteItems } = await import('../server/releaseNoteGroups.js')
  const { releaseNoticeDescription } = await import('../server/notificationEvents.js')
  assert.deepEqual(releaseNoteGroups(['OFERTAS E COTAÇÕES', '• Um', '•Dois', '', 'Orçamentos Nestlé', '- Três', '  • Quatro  ']), [{ title: 'OFERTAS E COTAÇÕES', items: ['Um', 'Dois'] }, { title: 'Orçamentos Nestlé', items: ['Três', 'Quatro'] }])
  assert.deepEqual(releaseNoteGroups(['Ofertas: a, b', 'DRE: c']), [{ title: '', items: ['Ofertas: a, b', 'DRE: c'] }])
  assert.deepEqual(releaseNoteGroups(['-10% no frete', 'DRE: c']), [{ title: '', items: ['-10% no frete', 'DRE: c'] }], 'a dash glued to the text is not a marker')
  assert.deepEqual(releaseNoteGroups(['• Antes do título', 'Tela', '• Item', '•']), [{ title: '', items: ['Antes do título'] }, { title: 'Tela', items: ['Item'] }])
  assert.deepEqual(releaseNoteGroups([]), [])
  assert.deepEqual(releaseNoteItems(['Ofertas', '• Um', 'DRE', '• Dois']), ['Um', 'Dois'])
  // The bell tells the subjects of grouped notes and the first lines of plain ones, as before.
  assert.equal(releaseNoticeDescription(['Ofertas', '• Um', 'Orçamentos Nestlé', '• Dois', 'DRE', '• Três']), 'Ofertas · Orçamentos Nestlé e mais 1')
  assert.equal(releaseNoticeDescription(['Etapas: nova tela', 'Propostas: Enviar E-mail', 'DRE: x']), 'Etapas: nova tela · Propostas: Enviar E-mail e mais 1')
})

test('from 1.0.47 on every version is grouped, one group per screen or subject, each with its items', async () => {
  const { releaseNoteGroups } = await import('../server/releaseNoteGroups.js')
  for (const { version, notes } of releaseNotes.filter((entry) => entry.version === '1.0.47' || newer(entry.version, '1.0.47'))) {
    const groups = releaseNoteGroups(notes)
    assert.ok(groups.length && groups.every((group) => group.title && group.items.length), `${version}: every line is a title or an item of one`)
    assert.equal(new Set(groups.map((group) => group.title.toLocaleLowerCase('pt-BR'))).size, groups.length, `${version}: one group per screen`)
  }
})
