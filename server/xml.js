// A small reader of the XML files of the notes (NF-e, NFS-e and their events): no dependency, no DTD and no external
// entities. A node is { name, attributes, children, text }; the prefix of the namespace ("ds:Signature") is dropped.
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (text) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, decimal, name) => {
  if (name) return entities[name.toLowerCase()] ?? whole
  const code = hex ? parseInt(hex, 16) : Number(decimal)
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
})
const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
const local = (name) => name.slice(name.indexOf(':') + 1)

export function parseXml(source) {
  const root = { name: '', attributes: {}, children: [], text: '' }, stack = [root]
  let end = 0
  for (const match of String(source).matchAll(token)) {
    const [whole, cdata, closing, opening, attributes, selfClosing, text] = match, current = stack.at(-1)
    if (match.index !== end) throw new Error('XML inválido.')
    end = match.index + whole.length
    if (cdata !== undefined) current.text += cdata
    else if (text !== undefined) current.text += decode(text)
    else if (closing !== undefined) {
      if (stack.length < 2 || current.name !== local(closing)) throw new Error('XML inválido.')
      stack.pop()
    } else if (opening !== undefined) {
      const node = { name: local(opening), attributes: {}, children: [], text: '' }
      for (const [, name, double, single] of attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attributes[local(name)] = decode(double ?? single)
      current.children.push(node)
      if (!selfClosing) stack.push(node)
    }
  }
  if (stack.length !== 1 || !root.children.length || end !== String(source).length) throw new Error('XML inválido.')
  return root.children[0]
}

// `path`: "emit/enderEmit/xLgr". The first one found, or undefined.
export const child = (node, path) => path.split('/').reduce((current, name) => current?.children.find((item) => item.name === name), node)
export const childrenOf = (node, name) => node?.children.filter((item) => item.name === name) || []
export const textOf = (node, path) => (path ? child(node, path) : node)?.text.trim() || ''
// Anywhere below the node (the events keep their content under names that change with the kind).
export function find(node, name) {
  if (!node) return undefined
  if (node.name === name) return node
  for (const item of node.children) { const found = find(item, name); if (found) return found }
  return undefined
}
export const escapeXml = (text) => String(text ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
