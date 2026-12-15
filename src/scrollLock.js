// While a modal is open the page behind it does not scroll. Every modal takes its own lock and the page scrolls again
// only when the last one is released, in any order. Each modal used to save the overflow it found and put it back on
// closing: a window opened over another one ("Editar OS finalizada?" → "Sim, editar OS") found "hidden", the one below
// closed first, and closing the last one put "hidden" back, leaving the page without scroll bar or mouse wheel until
// it was reloaded (2026-12-15).
let holders = 0
let before = ''

// Returns the release; calling it more than once releases only once.
export function lockPageScroll() {
  const style = document.body.style
  if (holders === 0) { before = style.overflow === 'hidden' ? '' : style.overflow; style.overflow = 'hidden' }
  holders += 1
  let released = false
  return () => {
    if (released) return
    released = true
    holders -= 1
    if (holders === 0) style.overflow = before
  }
}
