// Ferramentas PDF: the screen's side of the engine worker (engine.worker.js). One worker for the whole portal, started the
// first time a tool needs it and kept while the page is open, so going to another screen and back is instant.
let worker = null
let nextCall = 1
const pending = new Map()

function start() {
  if (worker) return worker
  worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }) => {
    const task = pending.get(data.call)
    if (!task) return
    pending.delete(data.call)
    if (data.error) {
      const error = new Error(data.error.message)
      error.code = data.error.code
      task.reject(error)
    } else task.resolve(data.result)
  }
  worker.onerror = (event) => {
    // The worker could not start or broke: every call waiting fails, and the next one starts a new worker.
    const error = new Error(event?.message ? `O processador de PDF parou: ${event.message}` : 'O processador de PDF parou. Tente de novo.')
    for (const task of pending.values()) task.reject(error)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

// `transfer`: byte arrays the screen gives away (they become empty here, without a copy).
export function call(method, args = [], transfer = []) {
  const target = start()
  const id = nextCall++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    target.postMessage({ call: id, method, args }, transfer)
  })
}

// The pages drawn for the thumbnails and the editor: a few at a time, the newest requests first (what is on the screen
// now), and a request nobody wants anymore (scrolled away, closed) is skipped before it reaches the worker.
const queue = []
let running = 0
const MAX_RUNNING = 2
function pump() {
  while (running < MAX_RUNNING && queue.length) {
    const job = queue.pop()
    if (job.cancelled) { job.reject(Object.assign(new Error('cancelled'), { code: 'cancelled' })); continue }
    running++
    call('bitmap', [job.id, job.index, job.options]).then(job.resolve, job.reject).finally(() => { running--; pump() })
  }
}
export function renderPage(id, index, options) {
  let job
  const promise = new Promise((resolve, reject) => { job = { id, index, options, resolve, reject, cancelled: false } })
  queue.push(job)
  queue.sort((a, b) => (a.options?.priority || 0) - (b.options?.priority || 0))
  pump()
  return { promise, cancel: () => { job.cancelled = true } }
}

export const isCancelled = (error) => error?.code === 'cancelled'

// Leaving a tool: the documents it opened are closed in the worker (their memory is freed). Pages still waiting to be
// drawn are dropped.
export function closeAll() {
  for (const job of queue) job.cancelled = true
  if (worker) call('closeAll').catch(() => {})
}
