import { call } from '../engine/client.js'

// Editar PDF: what the editor holds. `docs`: the PDF opened (main) and the ones its pages came from (pages of another
// PDF, blank pages), each with its original bytes and the list of changes made to it (`ops`). `plan`: the pages of the
// result, in order. Undo goes back one change: a change of the pages' order is just the previous plan; a change of a
// document opens its original again and makes its changes once more, without the last one (fast: a change is a few
// milliseconds of the engine), so nothing is ever kept as a copy of the whole file.

export function runOp(id, op) {
  switch (op.kind) {
    case 'editLine': return call('editLine', [id, op.page, op.runs])
    case 'addText': return call('addText', [id, op.page, op.spec])
    case 'addImage': return call('addImage', [id, op.page, op.spec])
    case 'addRect': return call('addRect', [id, op.page, op.spec])
    case 'transform': return call('transformObjects', [id, op.page, op.indices, op.spec])
    case 'remove': return call('removeObjects', [id, op.page, op.indices])
    case 'rotate': return call('rotatePage', [id, op.page, op.quarters])
    case 'textLayer': return call('addTextLayer', [id, op.page, op.words])
    default: throw new Error(`Alteração desconhecida: ${op.kind}`)
  }
}

export const emptyModel = () => ({ docs: {}, plan: [], undo: [], redo: [], versions: {}, serial: 1 })
export const versionKey = (doc, index) => `${doc}:${index}`

// The changes run one after the other, never two at the same time on the same document.
let chain = Promise.resolve()
export function serial(task) {
  const next = chain.then(task, task)
  chain = next.catch(() => {})
  return next
}

async function reopen(doc) {
  await call('close', [doc.id]).catch(() => {})
  const id = await call('open', [doc.bytes, doc.password || ''])
  for (const op of doc.ops) await runOp(id, op)
  const info = await call('info', [id])
  return { ...doc, id, pages: info.pages }
}

const bump = (versions, doc, pages) => {
  const next = { ...versions }
  for (const index of pages) next[versionKey(doc, index)] = (next[versionKey(doc, index)] || 0) + 1
  return next
}
const allPages = (doc) => doc.pages.map((_, index) => index)

// A change of a document: `get()` / `set(model)` read and write the model (usePersistent).
export function applyOp(get, set, docKey, op) {
  return serial(async () => {
    const doc = get().docs[docKey]
    const result = await runOp(doc.id, op)
    let pages = doc.pages
    if (op.kind === 'rotate') pages = pages.map((page, index) => index === op.page ? result : page)
    const model = get()
    set({
      ...model,
      docs: { ...model.docs, [docKey]: { ...doc, pages, ops: [...doc.ops, op] } },
      undo: [...model.undo, { type: 'op', doc: docKey, op }],
      redo: [],
      versions: bump(model.versions, docKey, [op.page]),
    })
    return result
  })
}
export function setPlan(get, set, plan) {
  const model = get()
  set({ ...model, plan, undo: [...model.undo, { type: 'plan', before: model.plan, after: plan }], redo: [] })
}

export function undo(get, set) {
  return serial(async () => {
    const model = get()
    const entry = model.undo.at(-1)
    if (!entry) return
    if (entry.type === 'plan') { set({ ...model, plan: entry.before, undo: model.undo.slice(0, -1), redo: [...model.redo, entry] }); return }
    const doc = model.docs[entry.doc]
    const reopened = await reopen({ ...doc, ops: doc.ops.slice(0, -1) })
    const now = get()
    set({ ...now, docs: { ...now.docs, [entry.doc]: reopened }, undo: now.undo.slice(0, -1), redo: [...now.redo, entry], versions: bump(now.versions, entry.doc, allPages(reopened)) })
  })
}
export function redo(get, set) {
  return serial(async () => {
    const model = get()
    const entry = model.redo.at(-1)
    if (!entry) return
    if (entry.type === 'plan') { set({ ...model, plan: entry.after, redo: model.redo.slice(0, -1), undo: [...model.undo, entry] }); return }
    const doc = model.docs[entry.doc]
    const result = await runOp(doc.id, entry.op)
    let pages = doc.pages
    if (entry.op.kind === 'rotate') pages = pages.map((page, index) => index === entry.op.page ? result : page)
    const now = get()
    set({ ...now, docs: { ...now.docs, [entry.doc]: { ...doc, pages, ops: [...doc.ops, entry.op] } }, redo: now.redo.slice(0, -1), undo: [...now.undo, entry], versions: bump(now.versions, entry.doc, [entry.op.page]) })
  })
}

// The finished PDF: the main document as it is when the pages are its own in their order (keeps everything of the file),
// otherwise arranged (engine arrange keeps the form fields, bookmarks and properties of the main document).
export async function exportBytes(model) {
  const main = model.docs.main
  const identity = model.plan.length === main.pages.length && model.plan.every((item, position) => item.doc === 'main' && item.index === position)
  return serial(async () => {
    if (identity) return call('save', [main.id])
    const arranged = await call('arrange', [main.id, model.plan.map((item) => ({ id: model.docs[item.doc].id, index: item.index }))])
    try { return await call('save', [arranged]) } finally { call('close', [arranged]).catch(() => {}) }
  })
}
export function closeModel(model) {
  for (const doc of Object.values(model?.docs || {})) call('close', [doc.id]).catch(() => {})
}
