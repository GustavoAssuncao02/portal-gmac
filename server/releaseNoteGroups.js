// Release notes in groups (2026-12-15): a line with the title of the group (the screen or the subject) and, below it, one
// line per item starting with "•" (or "-"). The notes are kept as always, one entry per line, in src/releaseNotes.js and in
// the edit made by the developers; only the reading changes. Notes without any marked item stay a plain list, like the
// older versions.
const marker = /^(?:[•·]\s*|[-–*]\s+)/
export const isNoteItem = (line) => marker.test(String(line).trim())

// [{ title, items }]: an empty `title` for the group of plain notes and for items written before the first title.
export function releaseNoteGroups(notes = []) {
  const lines = notes.map((line) => String(line).trim()).filter(Boolean)
  if (!lines.some(isNoteItem)) return lines.length ? [{ title: '', items: lines }] : []
  const groups = []
  for (const line of lines) {
    if (!isNoteItem(line)) { groups.push({ title: line, items: [] }); continue }
    const text = line.replace(marker, '').trim()
    if (!text) continue
    if (!groups.length) groups.push({ title: '', items: [] })
    groups.at(-1).items.push(text)
  }
  return groups
}

export const isGrouped = (notes) => releaseNoteGroups(notes).some((group) => group.title)
export const releaseNoteItems = (notes) => releaseNoteGroups(notes).flatMap((group) => group.items)
