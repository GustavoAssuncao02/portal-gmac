import { apply } from '../engine/geometry.js'

// Editar PDF: the text objects of a page (engine pageObjects) grouped as the person sees them: lines, each made of runs
// (objects of the same font, size and color, one after the other). A click on a line edits the whole line; a run whose
// text or style changed is written again (engine editLine) and the rest of the line moves along. All in display points
// (y down, after the page's rotation).

const SAME_LINE = 0.3 // baselines closer than this × size are the same line
const GAP_SPLIT = 1.2 // a gap wider than this × size starts another line (table columns, text far apart)
const SPACE_GAP = 0.18 // a gap wider than this × size with no space letter reads as a space

function describe(object, display) {
  const m = object.matrix
  const origin = apply(display, m[4], m[5])
  const along = [display[0] * m[0] + display[2] * m[1], display[1] * m[0] + display[3] * m[1]]
  const up = [display[0] * m[2] + display[2] * m[3], display[1] * m[2] + display[3] * m[3]]
  const length = Math.hypot(along[0], along[1]) || 1
  const dir = [along[0] / length, along[1] / length]
  const size = object.size * (Math.hypot(up[0], up[1]) || 1)
  const [l, b, r, t] = object.bounds
  const corners = [[l, b], [r, b], [l, t], [r, t]].map(([x, y]) => apply(display, x, y))
  const box = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))]
  // Where the text starts and ends along its direction (projections of the box), and its baseline across it.
  const project = (point) => point[0] * dir[0] + point[1] * dir[1]
  const start = Math.min(...corners.map(project)), end = Math.max(...corners.map(project))
  const across = (point) => point[1] * dir[0] - point[0] * dir[1]
  return { object, origin, dir, size, box, start: Math.min(start, project(origin)), end, baseline: across(origin), angle: Math.atan2(dir[1], dir[0]) }
}

const styleKey = (item) => `${item.object.font?.key}|${Math.round(item.size * 20)}|${(item.object.color || []).slice(0, 3).join(',')}|${item.object.mode}`
const endsWithSpace = (text) => /\s$/.test(text)
const startsWithSpace = (text) => /^\s/.test(text)

export function buildLines({ geometry, objects }) {
  const display = geometry.matrix
  const items = objects.filter((object) => object.type === 'text' && object.text && object.text.trim() && object.bounds && object.mode !== 7).map((object) => describe(object, display))
  // Lines of the same direction and baseline, in reading order.
  const groups = []
  for (const item of items) {
    const group = groups.find((other) => Math.abs(other.angle - item.angle) < 0.02 && Math.abs(other.baseline - item.baseline) < SAME_LINE * Math.min(other.size, item.size))
    if (group) { group.items.push(item); group.size = Math.max(group.size, item.size) } else groups.push({ angle: item.angle, baseline: item.baseline, size: item.size, items: [item] })
  }
  const lines = []
  for (const group of groups) {
    group.items.sort((a, b) => a.start - b.start)
    let current = null
    for (const item of group.items) {
      const gap = current ? item.start - current.end : Infinity
      if (!current || gap > GAP_SPLIT * Math.max(item.size, current.size) || gap < -0.5 * item.size) {
        current = { items: [item], end: item.end, size: item.size }
        lines.push(current)
      } else { current.items.push(item); current.end = Math.max(current.end, item.end); current.size = Math.max(current.size, item.size) }
    }
  }
  return lines.map((line) => finishLine(line)).sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x)
}

function finishLine(line) {
  const runs = []
  let previous = null
  for (const item of line.items) {
    const text = item.object.text
    const gap = previous ? item.start - previous.end : 0
    const space = previous && gap > SPACE_GAP * item.size && !endsWithSpace(previous.object.text) && !startsWithSpace(text)
    const run = runs.at(-1)
    if (run && styleKey(previous) === styleKey(item)) {
      // "SACAR DA " + " BOMBA": one space, not two.
      run.text += (space ? ' ' : '') + (endsWithSpace(run.text) ? text.replace(/^\s+/, '') : text)
      run.indices.push(item.object.index)
    } else {
      // A space seen only as a gap between two runs belongs to neither: it is kept on the screen and not written.
      if (run && space) run.gapAfter = true
      runs.push({ indices: [item.object.index], text, size: item.size, color: (item.object.color || [0, 0, 0]).slice(0, 3), font: item.object.font, mode: item.object.mode, added: Boolean(item.object.added) })
    }
    previous = item
  }
  const first = line.items[0]
  const box = [Math.min(...line.items.map((item) => item.box[0])), Math.min(...line.items.map((item) => item.box[1])), Math.max(...line.items.map((item) => item.box[2])), Math.max(...line.items.map((item) => item.box[3]))]
  return {
    key: runs.map((run) => run.indices.join('.')).join('|'),
    x: first.origin[0], y: first.origin[1], angle: first.angle, box, runs,
    indices: runs.flatMap((run) => run.indices),
    text: runs.map((run) => run.text + (run.gapAfter ? ' ' : '')).join(''),
    scanned: runs.every((run) => run.mode === 3),
    added: runs.every((run) => run.added),
    size: Math.max(...runs.map((run) => run.size)),
  }
}

// The pictures and the boxes the editor inserted: what can be selected, moved, resized and removed. Display boxes.
export function buildShapes({ geometry, objects }) {
  return objects.filter((object) => object.bounds && (object.type === 'image' || (object.type === 'path' && object.added))).map((object) => {
    const [l, b, r, t] = object.bounds
    const corners = [[l, b], [r, b], [l, t], [r, t]].map(([x, y]) => apply(geometry.matrix, x, y))
    const box = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))]
    return { index: object.index, type: object.type, added: Boolean(object.added), box }
  })
}

// A scanned page: no visible text, and a picture over most of it.
export function looksScanned({ geometry, objects }) {
  const visibleText = objects.some((object) => object.type === 'text' && object.mode !== 3 && object.text?.trim())
  if (visibleText) return false
  const area = geometry.width * geometry.height
  return objects.some((object) => object.type === 'image' && object.bounds && ((object.bounds[2] - object.bounds[0]) * (object.bounds[3] - object.bounds[1])) / area > 0.4)
}
export const hasOcrLayer = ({ objects }) => objects.some((object) => object.type === 'text' && object.mode === 3)
