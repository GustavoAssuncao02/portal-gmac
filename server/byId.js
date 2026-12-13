// The first record of each id, as `list.find((row) => row.id === id)` gives. For a list that looks up another one at each
// line (the supplier of every account, the account of every bank movement): searching again from the start at each line
// took seconds with the lists of 2026-12-13 (458 movements × 1,146 accounts × 433 suppliers).
export function byId(list, idOf = (row) => row.id) {
  const records = new Map()
  for (const row of list || []) {
    const id = idOf(row)
    if (!records.has(id)) records.set(id, row)
  }
  return records
}

// Worked out at the first use and kept for the next ones of the same answer.
export function once(compute) {
  let done = false, value
  return () => {
    if (!done) { value = compute(); done = true }
    return value
  }
}
