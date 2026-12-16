import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeCsv, EMAIL_CONTACTS_TYPE, outlookContacts, parseCsv, suggestContacts } from '../src/emailContacts.js'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// An export of Itens Enviados as Outlook writes it: the sender's address column is also called "Para: (Endereço)",
// messages have line breaks and quotes, colleagues of the same Exchange come as EX, without an e-mail address.
const header = '"Assunto","Corpo","De: (Nome)","Para: (Endereço)","De: (Tipo)","Para: (Nome)","Para: (Endereço)","Para: (Tipo)","CC: (Nome)","CC: (Endereço)","CC: (Tipo)","Cco: (Nome)","Cco: (Endereço)","Cco: (Tipo)","Categorias","Importance"'
const exchange = '/o=ExchangeLabs/ou=Exchange Administrative Group (FYDIBOHF23SPDLT)/cn=Recipients/cn=abc-comercial'
const sentItems = [
  header,
  `"Proposta 1","Olá, Ana!\r\nSegue a proposta ""revisada"".\r\nContato: outro@corpo.example.invalid","Comercial","${exchange}","EX","Ana Souza;Bruno Lima","ana.souza@cliente.example.invalid;Bruno.Lima@Cliente.example.invalid","SMTP;SMTP","Colega da Fábrica;Gustavo Teste","${exchange};gustavo.teste@fornecedor.example.invalid","EX;SMTP",,,,,"Normal"`,
  `"Proposta 2","Texto","Comercial","${exchange}","EX","Souza, Ana","ana.souza@cliente.example.invalid","SMTP","'carla@cliente.example.invalid'","carla@cliente.example.invalid","SMTP",,,,,"Normal"`,
  `"Proposta 3","Texto","Comercial","${exchange}","EX","Ana Souza","ana.souza@cliente.example.invalid","SMTP",,,,"Arquivo","arquivo@gmac.example.invalid","SMTP",,"Normal"`,
].join('\r\n') + '\r\n'

test('the Outlook export of a mail folder gives every recipient of Para, CC and Cco, the most used first', () => {
  const { kind, messages, contacts } = outlookContacts(sentItems)
  assert.equal(kind, 'mail')
  assert.equal(messages, 3)
  assert.deepEqual(contacts, [
    // The name written most often; the address in small letters.
    { email: 'ana.souza@cliente.example.invalid', count: 3, name: 'Ana Souza' },
    { email: 'arquivo@gmac.example.invalid', count: 1, name: 'Arquivo' },
    { email: 'bruno.lima@cliente.example.invalid', count: 1, name: 'Bruno Lima' },
    // A display name that is the address itself is no name.
    { email: 'carla@cliente.example.invalid', count: 1, name: '' },
    { email: 'gustavo.teste@fornecedor.example.invalid', count: 1, name: 'Gustavo Teste' },
  ])
  // Neither the sender, nor the colleague of the same Exchange, nor an address in the text of a message.
  assert.ok(!contacts.some((item) => /corpo|exchange/i.test(item.email)))
})

test('the file is read in UTF-8 or in the Windows code page, with comma, semicolon or tab', () => {
  const latin = Buffer.from(sentItems.replace(/[^\x00-\xff]/g, '?'), 'latin1')
  assert.equal(decodeCsv(latin).slice(0, 60), sentItems.slice(0, 60))
  assert.equal(decodeCsv(Buffer.from(`﻿${sentItems}`, 'utf8')), sentItems)
  assert.deepEqual(outlookContacts(decodeCsv(latin)).contacts.map((item) => item.email), outlookContacts(sentItems).contacts.map((item) => item.email))
  assert.deepEqual(parseCsv('a;b;c\r\n1;"x;y";3\r\n'), [['a', 'b', 'c'], ['1', 'x;y', '3']])
  assert.deepEqual(parseCsv('"a","b"\n"duas\nlinhas","com ""aspas"""\n,fim,\n'), [['a', 'b'], ['duas\nlinhas', 'com "aspas"'], ['', 'fim', '']])
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']])
})

test('the export of the Contatos folder gives the name and every e-mail of each contact', () => {
  const csv = ['"Nome","Segundo nome","Sobrenome","Empresa","Endereço de email","Tipo de email","Nome para exibição do email","Endereço de email 2"',
    '"Maria","","Pereira","Cliente","maria@cliente.example.invalid","SMTP","Maria Pereira (maria@cliente.example.invalid)","m.pereira@pessoal.example.invalid"',
    '"","","","Fornecedor","vendas@fornecedor.example.invalid","SMTP","vendas@fornecedor.example.invalid",""'].join('\r\n')
  const { kind, contacts } = outlookContacts(csv)
  assert.equal(kind, 'contacts')
  assert.deepEqual(contacts.map(({ email, name }) => [email, name]), [['m.pereira@pessoal.example.invalid', 'Maria Pereira'], ['maria@cliente.example.invalid', 'Maria Pereira'], ['vendas@fornecedor.example.invalid', '']])
  assert.throws(() => outlookContacts('"Produto","Valor"\n"Eixo","10"'), /não parece uma exportação do Outlook/)
})

test('the suggestions start with what was typed: the address, the name, a word of the name or a part of the address', () => {
  const book = [
    { email: 'leandro.lawrenz@cliente.example.invalid', name: 'Leandro Lawrenz', uses: 2 },
    { email: 'gustavo.teste@fornecedor.example.invalid', name: 'Gustavo Teste', uses: 1 },
    { email: 'compras@augusto.example.invalid', name: 'Augusto Gusmão', uses: 50 },
    { email: 'gusmao@outro.example.invalid', name: '', uses: 3 },
    { email: 'jose@cliente.example.invalid', name: 'José Gustavo', uses: 9 },
  ]
  const emails = (typed, options) => suggestContacts(book, typed, options).map((item) => item.email)
  // The address that starts with it first, the most used among them; then the name, a word of the name, a part of the address.
  assert.deepEqual(emails('Gus'), ['gusmao@outro.example.invalid', 'gustavo.teste@fornecedor.example.invalid', 'compras@augusto.example.invalid', 'jose@cliente.example.invalid'])
  // Without accents or capitals, and by the company of the address.
  assert.deepEqual(emails('jose gus'), ['jose@cliente.example.invalid'])
  assert.deepEqual(emails('gusmão'), ['gusmao@outro.example.invalid', 'compras@augusto.example.invalid'])
  assert.deepEqual(emails('lawr'), ['leandro.lawrenz@cliente.example.invalid'])
  assert.deepEqual(emails('cliente'), ['jose@cliente.example.invalid', 'leandro.lawrenz@cliente.example.invalid'])
  assert.deepEqual(emails('@fornec'), ['gustavo.teste@fornecedor.example.invalid'])
  // An address already chosen is not suggested again; nothing typed, nothing suggested.
  assert.deepEqual(emails('gus', { exclude: ['gusmao@outro.example.invalid'], limit: 1 }), ['gustavo.teste@fornecedor.example.invalid'])
  assert.deepEqual(emails('  '), [])
})

test('the addresses e-mailed by the portal, the contacts imported by a developer and those of Cadastros make the book', async (t) => {
  // The demo administrator has a developer CPF (server/developers.js); another administrator does not.
  const env = { DEMO_ADMIN_CPF: '02427847550', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Dev' }
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const importContacts = (body, headers = fixture.admin) => fixture.request('/email-contacts/import', 'POST', body, { ...headers, 'Content-Type': EMAIL_CONTACTS_TYPE })
  assert.equal((await fixture.request('/email-contacts')).status, 401, 'administrators only')
  assert.equal((await importContacts({ contacts: [] }, {})).status, 401)
  assert.equal((await fixture.adminRequest('/admins', 'POST', { cpf: '52998224725', name: 'Comercial', password: env.DEMO_ADMIN_PASSWORD, email: 'comercial@example.invalid', birthDate: '1990-01-01' })).status, 200)
  const other = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: '52998224725', password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  assert.equal((await fixture.request('/email-contacts', 'GET', undefined, other)).status, 200, 'every administrator gets the suggestions')
  const refused = await importContacts({ contacts: [{ email: 'x@example.invalid', count: 1 }] }, other)
  assert.deepEqual([refused.status, refused.data.message], [403, 'Somente os desenvolvedores importam contatos.'])
  assert.deepEqual((await fixture.adminRequest('/email-contacts')).data.items, [])

  // The import: only valid addresses, each once; nothing valid is refused.
  const { contacts } = outlookContacts(sentItems)
  assert.match((await importContacts({ contacts: [{ email: 'sem-arroba', name: 'X', count: 1 }] })).data.message, /Nenhum e-mail válido/)
  assert.equal((await importContacts({ contacts: [] })).status, 400)
  const imported = await importContacts({ contacts: [...contacts, { email: 'ANA.SOUZA@cliente.example.invalid', name: 'Outra', count: 9 }, { email: 'errado', count: 1 }] })
  assert.equal(imported.status, 200)
  assert.deepEqual(imported.data, { added: 5, updated: 0, total: 5 })
  // A long export passes the 100 KB of the other requests.
  const many = Array.from({ length: 3000 }, (_, index) => ({ email: `pessoa.${index}@lista-longa.example.invalid`, name: `Pessoa Número ${index} da Lista Longa de Contatos`, count: 1 }))
  assert.ok(JSON.stringify({ contacts: many }).length > 200 * 1024)
  assert.deepEqual((await importContacts({ contacts: many })).data, { added: 3000, updated: 0, total: 3000 })

  // Cadastros joins in: the client, the buyer and the requester with e-mail, FAI and the fixed recipient of a template.
  const client = (await fixture.adminRequest('/clients', 'POST', { name: 'Cliente Teste', documentType: 'cnpj', document: '60.409.075/0001-52', email: 'compras@cliente.example.invalid' })).data.item
  await fixture.adminRequest('/buyers', 'POST', { name: 'Carla Compradora', clientId: client.id, email: 'carla@cliente.example.invalid' })
  await fixture.adminRequest('/requesters', 'POST', { name: 'Rui Solicitante', clientId: client.id, email: 'rui@cliente.example.invalid' })
  await fixture.adminRequest('/email-recipient-groups/fai', 'PUT', { to: 'Lima, Davi <davi@usina.example.invalid>', cc: '' })
  await fixture.adminRequest('/email-templates/proposal', 'PUT', { name: 'Proposta comercial', subject: 'Proposta {numero}', message: 'Segue.', to: [], cc: ['copia@gmac.example.invalid'] })
  let book = (await fixture.adminRequest('/email-contacts')).data.items
  const entry = (email) => book.find((item) => item.email === email)
  assert.equal(book.length, 3005 + 4)
  // The most used first; the name of Outlook wins over the one of Cadastros, which fills the others.
  assert.deepEqual(book[0], { email: 'ana.souza@cliente.example.invalid', name: 'Ana Souza', uses: 3 })
  assert.deepEqual(entry('carla@cliente.example.invalid'), { email: 'carla@cliente.example.invalid', name: 'CARLA COMPRADORA', uses: 1 })
  assert.deepEqual(entry('compras@cliente.example.invalid'), { email: 'compras@cliente.example.invalid', name: 'Cliente Teste', uses: 0 })
  assert.deepEqual([entry('rui@cliente.example.invalid').name, entry('davi@usina.example.invalid').name, entry('copia@gmac.example.invalid').name], ['RUI SOLICITANTE', 'Lima, Davi', ''])

  // Every address of Para and Cc of an e-mail sent by the portal joins the book or counts once more.
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, cnpj: '60.409.075/0001-52', company: 'Cliente Teste' })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } })
  const send = async (email) => {
    const body = new FormData()
    body.append('email', JSON.stringify({ subject: 'Proposta', message: 'Segue.', cc: [], ...email }))
    return (await fetch(`${fixture.url}/api/offers/${offer.id}/proposal-email`, { method: 'POST', headers: fixture.admin, body })).status
  }
  // A failed e-mail keeps nothing.
  fixture.failNextMail()
  assert.equal(await send({ to: ['nunca@cliente.example.invalid'] }), 502)
  assert.equal(await send({ to: ['Novo@Cliente.example.invalid', 'ana.souza@cliente.example.invalid'], cc: ['gerente@cliente.example.invalid'] }), 201)
  book = (await fixture.adminRequest('/email-contacts')).data.items
  assert.deepEqual(entry('novo@cliente.example.invalid'), { email: 'novo@cliente.example.invalid', name: '', uses: 1 })
  assert.equal(entry('ana.souza@cliente.example.invalid').uses, 4)
  assert.ok(entry('gerente@cliente.example.invalid'))
  assert.equal(entry('nunca@cliente.example.invalid'), undefined)
  assert.equal(await send({ to: ['novo@cliente.example.invalid'] }), 201)
  book = (await fixture.adminRequest('/email-contacts')).data.items
  assert.equal(entry('novo@cliente.example.invalid').uses, 2)

  // A new import updates the name and keeps the larger count and what the portal sent.
  assert.deepEqual((await importContacts({ contacts: [{ email: 'ana.souza@cliente.example.invalid', name: 'Ana P. Souza', count: 7 }] })).data, { added: 0, updated: 1, total: 1 })
  book = (await fixture.adminRequest('/email-contacts')).data.items
  assert.deepEqual([entry('ana.souza@cliente.example.invalid').name, entry('ana.souza@cliente.example.invalid').uses], ['Ana P. Souza', 8])
  await importContacts({ contacts: [{ email: 'ana.souza@cliente.example.invalid', name: '', count: 2 }] })
  book = (await fixture.adminRequest('/email-contacts')).data.items
  assert.deepEqual([entry('ana.souza@cliente.example.invalid').name, entry('ana.souza@cliente.example.invalid').uses], ['Ana P. Souza', 8], 'a shorter export lowers nothing')
})
