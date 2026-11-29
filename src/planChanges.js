// What an edit changes in an installment plan (2026-11-29), shown for confirmation before saving: the total, the value of
// each classification and the installments whose value or due date changed. A loan charges a different value each month,
// so changing one installment changes the total and the classifications with it; the user confirms that on purpose.
//
// `before` and `after`: { totalCents, classifications: [{ classificationId, valueCents }], installments: [{ label,
// valueCents, dueDate }] }, the installments in the order of the plan. Returns null when none of those changed (an edit of
// the description, the supplier or only the numbering saves without asking).
const byClassification = (parts) => parts.reduce((map, part) => map.set(part.classificationId, (map.get(part.classificationId) || 0) + part.valueCents), new Map())

export function planChanges(before, after) {
  const total = before.totalCents !== after.totalCents ? { before: before.totalCents, after: after.totalCents } : null
  const old = byClassification(before.classifications), now = byClassification(after.classifications)
  const classifications = [...new Set([...old.keys(), ...now.keys()])]
    .filter((id) => (old.get(id) || 0) !== (now.get(id) || 0))
    .map((id) => ({ classificationId: id, before: old.has(id) ? old.get(id) : null, after: now.has(id) ? now.get(id) : null }))
  const count = before.installments.length !== after.installments.length ? { before: before.installments.length, after: after.installments.length } : null
  const installments = []
  for (let index = 0; index < Math.max(before.installments.length, after.installments.length); index++) {
    const was = before.installments[index], is = after.installments[index]
    if (!was) installments.push({ label: is.label, added: true, after: is })
    else if (!is) installments.push({ label: was.label, removed: true, before: was })
    else if (was.valueCents !== is.valueCents || was.dueDate !== is.dueDate) installments.push({ label: is.label, before: was, after: is, value: was.valueCents !== is.valueCents, date: was.dueDate !== is.dueDate })
  }
  return total || classifications.length || count || installments.length ? { total, classifications, count, installments } : null
}
