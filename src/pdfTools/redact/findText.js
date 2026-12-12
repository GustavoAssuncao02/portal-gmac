// Ocultar informações: finding what to cover in the text of the pages (engine pageChars). Each match becomes the boxes of
// its letters, one box per line it occupies, in page space (points, y up), with a small margin.

export const DETECTORS = [
  { key: 'cpf', label: 'CPF', pattern: /(?<![\d.])\d{3}[.\s]?\d{3}[.\s]?\d{3}[-.\s]?\d{2}(?![\d])/g },
  { key: 'cnpj', label: 'CNPJ', pattern: /(?<![\d.])\d{2}[.\s]?\d{3}[.\s]?\d{3}[/\s]?\d{4}[-.\s]?\d{2}(?![\d])/g },
  { key: 'money', label: 'Valores', pattern: /R\$\s?-?\d{1,3}(?:\.?\d{3})*(?:,\d{1,2})?|(?<![\d.,/])\d{1,3}(?:\.\d{3})*,\d{2}(?![\d,]|\s?%)/g },
  { key: 'bank', label: 'Dados bancários', pattern: /\b(?:ag[êe]ncia|ag\.?)\s*(?:n[º°o.]?\s*)?:?\s*(\d{3,5}(?:-[\dxX])?)|\b(?:conta(?:\s+corrente|\s+poupan[çc]a)?|c\/c|cc)\s*(?:n[º°o.]?\s*)?:?\s*(\d[\d.]{2,14}(?:-[\dxX])?)|\bchave\s+pix\s*:?\s*([^\s,;]+)|\bpix\s*:\s*([^\s,;]+)/gid },
  { key: 'email', label: 'E-mails', pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { key: 'phone', label: 'Telefones', pattern: /(?<![\d.])(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}(?![\d])/g },
]

// The page's letters as one text, knowing which letter each position of the text came from.
export function pageText(chars) {
  let text = ''
  const owner = []
  chars.forEach((item, index) => {
    const char = item.char || ' '
    text += char
    for (let unit = 0; unit < char.length; unit++) owner.push(index)
  })
  return { text, owner }
}

// The boxes of the letters `from`..`to` (indices of `chars`), joined per line.
export function boxesOf(chars, from, to, margin = 1) {
  const boxes = []
  let current = null
  for (let index = from; index <= to; index++) {
    const box = chars[index]?.box
    if (!box || chars[index].generated) continue
    const [l, b, r, t] = box
    if (r - l <= 0 && t - b <= 0) continue
    const middle = (b + t) / 2, height = Math.max(1, t - b)
    if (current && Math.abs(middle - (current[1] + current[3]) / 2) < height * 0.6 && l >= current[0] - height) {
      current[0] = Math.min(current[0], l); current[1] = Math.min(current[1], b); current[2] = Math.max(current[2], r); current[3] = Math.max(current[3], t)
    } else { current = [l, b, r, t]; boxes.push(current) }
  }
  return boxes.map(([l, b, r, t]) => [l - margin, b - margin, r + margin, t + margin])
}

// Every match of `pattern` in a page: [{ text, rects }]. With groups (the bank data), only what the group caught.
export function findIn(chars, pattern) {
  const { text, owner } = pageText(chars)
  const found = []
  const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
  for (const match of text.matchAll(regex)) {
    let start = match.index, end = match.index + match[0].length
    const group = match.indices?.slice(1).find(Boolean)
    if (group) [start, end] = group
    if (end <= start) continue
    const rects = boxesOf(chars, owner[start], owner[end - 1])
    if (rects.length) found.push({ text: text.slice(start, end).replace(/\s+/g, ' ').trim(), rects })
  }
  return found
}

// A typed search, as it is (case and accents ignored).
export function searchPattern(query) {
  const fold = (value) => value.normalize('NFD').replace(/[̀-ͯ]/g, '')
  const escaped = [...query.trim()].map((char) => {
    const base = fold(char)
    if (/\s/.test(char)) return '\\s+'
    if (/[a-z]/i.test(base)) {
      const variants = { a: 'aàáâãä', e: 'eèéêë', i: 'iìíîï', o: 'oòóôõö', u: 'uùúûü', c: 'cç', n: 'nñ' }[base.toLowerCase()]
      return variants ? `[${variants}${variants.toUpperCase()}]` : char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
    return char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }).join('')
  return new RegExp(escaped, 'gi')
}
