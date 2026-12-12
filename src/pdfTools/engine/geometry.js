// Ferramentas PDF (2026-12-10): page geometry shared by the engine (worker) and the screens.
// "Display" space is the page as it is seen: points, origin at the top-left corner, after the page's own rotation and
// crop box. "Page" space is the PDF's own space: points, origin at the bottom-left of the media box, y going up.
// A matrix is [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f.

// From page space to display space, for a crop box [left, bottom, right, top] and a rotation in quarter turns clockwise.
export function displayMatrix(box, rotation) {
  const [L, B, R, T] = box
  switch (((rotation % 4) + 4) % 4) {
    case 1: return [0, 1, 1, 0, -B, -L]
    case 2: return [-1, 0, 0, 1, R, -B]
    case 3: return [0, -1, -1, 0, T, R]
    default: return [1, 0, 0, -1, -L, T]
  }
}

export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2]
  if (!det) return [1, 0, 0, 1, 0, 0]
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det]
}

// m1 then m2.
export const multiply = (m1, m2) => [
  m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
  m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
  m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
]

// A page-space rectangle [l, b, r, t] seen on the screen: { x, y, width, height } in display points.
export function toDisplayRect(m, [l, b, r, t]) {
  const points = [apply(m, l, b), apply(m, r, b), apply(m, l, t), apply(m, r, t)]
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

// A display rectangle back in page space: [l, b, r, t].
export function toPageRect(m, { x, y, width, height }) {
  const inverse = invert(m)
  const points = [apply(inverse, x, y), apply(inverse, x + width, y), apply(inverse, x, y + height), apply(inverse, x + width, y + height)]
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

export const intersects = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
export const contains = (outer, inner) => inner[0] >= outer[0] - 0.01 && inner[1] >= outer[1] - 0.01 && inner[2] <= outer[2] + 0.01 && inner[3] <= outer[3] + 0.01
