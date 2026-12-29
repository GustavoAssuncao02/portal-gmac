import { readBody } from './responseBody.js'

// Contatos de e-mail (2026-12-16): the addresses suggested while typing Para and Cc of "Enviar proposta por e-mail"
// (ProposalEmailModal.jsx) and the import of the CSV exported by Outlook (Desenvolvedor, DeveloperScreen.jsx). Kept on the server
// by server/emailContacts.js. The file is read here, in the browser: only names and addresses go to the portal, never
// the messages the export also carries.
// The type of the import request (server/emailContacts.js), with a larger size limit than the other requests.
export const EMAIL_CONTACTS_TYPE = 'application/vnd.gmac.email-contacts+json'
export const emailPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
export const plainText = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const MAX_NAME = 120

// Outlook writes the CSV in UTF-8 or in the Windows code page, depending on the version; UTF-16 when saved as Unicode.
export function decodeCsv(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2))
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/^﻿/, '') } catch { return new TextDecoder('windows-1252').decode(data) }
}

// The rows of a CSV with quoted fields (line breaks and "" inside them). The separator is the one of the first line:
// comma (Outlook), semicolon (a CSV saved again by Excel in Portuguese) or tab.
export function parseCsv(text) {
  const header = text.slice(0, (text.indexOf('\n') + 1 || text.length + 1) - 1)
  const count = (char) => header.split(char).length - 1
  const delimiter = [',', ';', '\t'].reduce((best, char) => count(char) > count(best) ? char : best, ',')
  const rows = []
  let row = [], index = 0
  const length = text.length
  while (index <= length) {
    let field
    if (text[index] === '"') {
      field = ''
      let start = index + 1
      for (;;) {
        const quote = text.indexOf('"', start)
        if (quote < 0) { field += text.slice(start); index = length; break }
        field += text.slice(start, quote)
        if (text[quote + 1] === '"') { field += '"'; start = quote + 2; continue }
        index = quote + 1
        break
      }
      // Anything between the closing quote and the separator stays with the field (a badly quoted export).
      const end = nextBreak(text, index, delimiter)
      field += text.slice(index, end)
      index = end
    } else {
      const end = nextBreak(text, index, delimiter)
      field = text.slice(index, end)
      index = end
    }
    row.push(field.replace(/\r$/, ''))
    if (index >= length) { rows.push(row); break }
    if (text[index] === delimiter) { index++; if (index === length) { row.push(''); rows.push(row); break } continue }
    rows.push(row); row = []; index++
    if (index === length) break
  }
  return rows.filter((item) => item.some((cell) => cell.trim()))
}
function nextBreak(text, from, delimiter) {
  const a = text.indexOf(delimiter, from), b = text.indexOf('\n', from)
  if (a < 0 && b < 0) return text.length
  if (a < 0) return b
  if (b < 0) return a
  return Math.min(a, b)
}

const cleanAddress = (value) => String(value ?? '').trim().replace(/^['"<\s]+|['">\s]+$/g, '').toLowerCase()
// A display name that is the address itself (or has one) says nothing more than the address.
function cleanName(value) {
  const name = String(value ?? '').replace(/\([^()]*@[^()]*\)/g, ' ').replace(/^['"\s]+|['"\s]+$/g, '').replace(/\s+/g, ' ').trim()
  return name.includes('@') ? '' : name.slice(0, MAX_NAME)
}

// The contacts of an Outlook export, the most used first: { email, name, count }. Two kinds of export are read:
// - a mail folder (Itens Enviados, Caixa de Entrada): "Para: (Nome)", "Para: (Endereço)", "Para: (Tipo)" and the same for
//   CC and Cco ("To: (Name)"... in English), one name and one address per person, separated by ";". The sender (De, From)
//   is left out: it is the company's own account. Outlook names the column of the sender's address "Para: (Endereço)"
//   too, so each address is taken from the column right after its name;
// - the Contatos folder: the e-mail columns ("Endereço de email", "E-mail Address", "E-mail 2 Address"...) with the
//   name of the contact.
// People of the company's own Exchange (type EX, "/o=ExchangeLabs/...") have no e-mail address there and are skipped.
export function outlookContacts(text) {
  const [header = [], ...rows] = parseCsv(text)
  const titles = header.map(plainText)
  const found = new Map()
  const add = (address, name) => {
    const email = cleanAddress(address)
    if (!emailPattern.test(email) || email.length > 190) return
    const entry = found.get(email) || { email, count: 0, names: new Map() }
    entry.count++
    const person = cleanName(name)
    if (person) entry.names.set(person, (entry.names.get(person) || 0) + 1)
    found.set(email, entry)
  }
  const recipients = []
  titles.forEach((title, index) => {
    const match = title.match(/^(.+?):\s*\((nome|name)\)$/)
    if (!match || ['de', 'from'].includes(match[1].trim())) return
    if (!/\((endereco|address)\)$/.test(titles[index + 1] || '')) return
    recipients.push({ name: index, address: index + 1, type: /\((tipo|type)\)$/.test(titles[index + 2] || '') ? index + 2 : -1 })
  })
  let kind = 'mail'
  if (recipients.length) {
    for (const row of rows) for (const column of recipients) {
      const addresses = String(row[column.address] || '').split(';'), names = String(row[column.name] || '').split(';'), types = String(row[column.type] ?? '').split(';')
      addresses.forEach((address, index) => {
        if (column.type >= 0 && /^ex$/i.test(String(types[index] || '').trim())) return
        add(address, addresses.length === names.length ? names[index] : '')
      })
    }
  } else {
    kind = 'contacts'
    const columns = titles.map((title, index) => ({ title, index }))
    const addressColumns = columns.filter(({ title }) => /mail/.test(title) && !/tipo|type|exibi|display|nome|name/.test(title)).map(({ index }) => index)
    if (!addressColumns.length) throw new Error('O arquivo não parece uma exportação do Outlook: faltam as colunas dos destinatários, como "Para: (Endereço)", ou do e-mail dos contatos.')
    const column = (...names) => columns.find(({ title }) => names.includes(title))?.index ?? -1
    const first = column('nome', 'first name', 'primeiro nome'), middle = column('segundo nome', 'middle name'), last = column('sobrenome', 'last name')
    const full = column('name', 'nome completo', 'full name'), display = column('nome para exibicao do email', 'e-mail display name', 'nome para exibicao')
    for (const row of rows) {
      const parts = [first, middle, last].map((index) => index >= 0 ? String(row[index] || '').trim() : '').filter(Boolean).join(' ')
      const name = parts || (full >= 0 ? row[full] : '') || (display >= 0 ? row[display] : '')
      for (const index of addressColumns) for (const address of String(row[index] || '').split(';')) add(address, name)
    }
  }
  const contacts = [...found.values()].map(({ email, count, names }) => ({ email, count, name: [...names].sort((a, b) => b[1] - a[1])[0]?.[0] || '' }))
    .sort((a, b) => b.count - a.count || a.email.localeCompare(b.email))
  return { kind, messages: rows.length, contacts }
}

// The contacts of the book that start with what was typed, best first: the address that starts with it, then the name,
// then any word of the name or part of the address ("lawrenz" finds leandro.lawrenz@..., "vipal" finds every
// @vipal.com.br). Among equals, the most used. `exclude`: the addresses already chosen in Para and Cc.
export function suggestContacts(book, typed, { exclude = [], limit = 8 } = {}) {
  const query = plainText(typed)
  if (!query) return []
  const skip = new Set(exclude.map((item) => String(item).toLowerCase()))
  const scored = []
  for (const contact of book) {
    if (skip.has(contact.email)) continue
    const name = plainText(contact.name)
    let rank = -1
    if (contact.email.startsWith(query)) rank = 0
    else if (name && name.startsWith(query)) rank = 1
    else if (name && name.split(/[\s,.;()'"/-]+/).some((word) => word.startsWith(query))) rank = 2
    else if (contact.email.split(/[.@_+-]/).some((part) => part.startsWith(query)) || (/[@.]/.test(query) && contact.email.includes(query))) rank = 3
    if (rank >= 0) scored.push({ contact, rank })
  }
  return scored.sort((a, b) => a.rank - b.rank || (b.contact.uses || 0) - (a.contact.uses || 0) || a.contact.email.localeCompare(b.contact.email))
    .slice(0, limit).map((item) => item.contact)
}

// Reads the Outlook CSV chosen in Desenvolvedor and sends its contacts: { added, updated, total }.
export async function importOutlookFile(file) {
  const { contacts } = outlookContacts(decodeCsv(await file.arrayBuffer()))
  if (!contacts.length) throw new Error('Nenhum contato com e-mail foi encontrado no arquivo.')
  const response = await fetch('/api/email-contacts/import', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': EMAIL_CONTACTS_TYPE }, body: JSON.stringify({ contacts: contacts.map(({ email, name, count }) => ({ email, name, count })) }) })
  const result = await readBody(response, 'POST')
  if (!response.ok) throw new Error(result.message || 'Não foi possível importar os contatos.')
  return result
}
