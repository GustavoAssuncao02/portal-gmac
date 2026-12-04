import { useEffect, useState } from 'react'

// Modo de exibição (2026-12-03): the list rolls by itself, slowly, down to the end and back to the top, over and over.
// It stops while someone moves the mouse or touches the screen and starts again after 10 seconds without use.
export const SECONDS_PER_ROW = 4
export const EDGE_STOP_MS = 5000
export const RESUME_AFTER_MS = 10000

// Pixels per millisecond: one OS (average height of the rows) every 4 seconds.
export const scrollSpeed = (contentHeight, rows) => rows > 0 && contentHeight > 0 ? contentHeight / rows / (SECONDS_PER_ROW * 1000) : 0
// One step of the rolling: the new position, the direction and whether it has just reached one of the ends.
export function nextScroll({ position, direction, max, speed, elapsed }) {
  const moved = position + direction * speed * elapsed
  if (direction > 0 && moved >= max) return { position: max, direction: -1, edge: true }
  if (direction < 0 && moved <= 0) return { position: 0, direction: 1, edge: true }
  return { position: moved, direction, edge: false }
}

export default function useAutoScroll(ref, active) {
  const [enabled, setEnabled] = useState(true)
  // Every time the mode opens it starts rolling.
  useEffect(() => { if (active) setEnabled(true) }, [active])
  useEffect(() => {
    const box = ref.current
    if (!active || !enabled || !box) return undefined
    let frame = 0, last = performance.now(), direction = 1, stopUntil = last + EDGE_STOP_MS
    let position = box.scrollTop, speed = 0, measuredAt = -Infinity, pointer = null
    const used = () => { stopUntil = Math.max(stopUntil, performance.now() + RESUME_AFTER_MS) }
    // The browser repeats the mouse position when the content passes under it: only a real move counts.
    const moved = (event) => {
      const here = `${event.screenX},${event.screenY}`
      if (pointer !== null && pointer !== here) used()
      pointer = here
    }
    const step = (time) => {
      frame = requestAnimationFrame(step)
      const elapsed = Math.min(100, Math.max(0, time - last))
      last = time
      if (time < stopUntil) { position = box.scrollTop; return }
      if (time - measuredAt > 1000) {
        measuredAt = time
        const body = box.querySelector('tbody')
        speed = body ? scrollSpeed(body.getBoundingClientRect().height, body.rows.length) : 0
      }
      const max = box.scrollHeight - box.clientHeight
      if (max < 2 || !speed) { position = box.scrollTop; direction = 1; return }
      const next = nextScroll({ position: Math.min(position, max), direction, max, speed, elapsed })
      position = next.position
      direction = next.direction
      box.scrollTop = position
      if (next.edge) stopUntil = time + EDGE_STOP_MS
    }
    const listeners = [['pointermove', moved], ['pointerdown', used], ['touchstart', used], ['touchmove', used], ['wheel', used], ['keydown', used]]
    for (const [name, listener] of listeners) window.addEventListener(name, listener, { passive: true, capture: true })
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      for (const [name, listener] of listeners) window.removeEventListener(name, listener, { capture: true })
    }
  }, [active, enabled])
  return [enabled, () => setEnabled((current) => !current)]
}
