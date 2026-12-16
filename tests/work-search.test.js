import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkSearch, foldSearch } from '../src/workSearch.js'

// The magnifier of Ofertas e serviços, Serviços em andamento and Serviços concluídos (src/workSearch.js).
test('the search finds quote numbers and attachments, of the offer and of its OS, ignoring accents and capitals', () => {
  const offers = [
    { id: 'o1', code: 'OF-2026-0049', service: 'Bucha de bronze TM-23', company: 'A L de Jesus', labelNumber: '', orderCode: 'OS-2026-0010', proposal: { document: { model: 'model-a', quoteNumber: '13483' } }, attachments: [{ id: 'f1', name: 'desenho-bucha.pdf' }], proposalEmails: [{ attachments: [{ id: 'f2', name: 'Catálogo Bronze.pdf' }] }] },
    { id: 'o2', code: 'OF-2026-0050', service: 'Eixo', company: 'Belgo', labelNumber: '4521', proposal: null, attachments: [] },
  ]
  const orders = [
    { code: 'OS-2026-0010', offerId: 'o1', service: 'Bucha de bronze TM-23', company: 'A L de Jesus', attachments: [], purchaseOrders: [{ id: 'f3', name: 'Pão de queijo - pedido 778.pdf' }], proposal: { document: { quoteNumber: '13483' } } },
    { code: 'OS-2026-0011', offerId: 'o3', service: 'Etiqueta', company: 'Belgo', labelNumber: '4600', labelQuote: { versions: [{ number: '4600' }, { number: '13490' }] }, attachments: [{ id: 'f4', name: 'foto.jpg' }], purchaseOrders: [] },
  ]
  const search = createWorkSearch(offers, orders)
  const offersFor = (query) => offers.filter((offer) => search.offer(offer, query)).map((offer) => offer.code)
  const ordersFor = (query) => orders.filter((order) => search.order(order, query)).map((order) => order.code)

  assert.deepEqual(offersFor(''), ['OF-2026-0049', 'OF-2026-0050'], 'an empty search keeps everything')
  assert.deepEqual([offersFor('13483'), ordersFor('13483')], [['OF-2026-0049'], ['OS-2026-0010']], 'the quote number')
  assert.deepEqual(ordersFor('13490'), ['OS-2026-0011'], 'an etiqueta quote number')
  // An administrative attachment of the OS ("pão") finds the OS and its offer.
  assert.deepEqual([offersFor('pao'), ordersFor('PÃO')], [['OF-2026-0049'], ['OS-2026-0010']])
  // An attachment of the offer (also of its proposal e-mail) finds the OS too.
  assert.deepEqual([offersFor('desenho'), ordersFor('desenho')], [['OF-2026-0049'], ['OS-2026-0010']])
  assert.deepEqual(ordersFor('catalogo bronze'), ['OS-2026-0010'])
  assert.deepEqual([offersFor('foto'), ordersFor('foto')], [[], ['OS-2026-0011']])
  assert.deepEqual([offersFor('4521'), offersFor('belgo'), offersFor('os-2026-0010')], [['OF-2026-0050'], ['OF-2026-0050'], ['OF-2026-0049']])
  assert.equal(foldSearch('  Ação  '), 'acao')
})

// 2026-12-16: the office searched Ofertas by the description of the service and found nothing; a phrase had to be typed
// exactly as in the title.
test('the search finds the descriptions and each word typed, in any order and in any field', () => {
  const offers = [
    { id: 'o1', code: 'OF-2026-0052', service: 'COMPLEMENTO DE ROSCA DA ENVASADORA', description: 'RECUPERAÇÃO DO EIXO DO ROLO', company: 'NESTLÉ NORDESTE', orderCode: 'OS-2026-0054', requester: 'ADENILSON OLIVEIRA', proposal: { document: { model: 'nestle', number: '2022969' } }, quoteHistory: [{ id: 'q1', number: '2022953', model: 'nestle' }], attachments: [] },
    { id: 'o2', code: 'OF-2026-0114', service: 'CONJUNTO PARA ALINHAMENTO DO EMPURRADOR', description: 'FABRICAÇÃO', itemDescription: 'MÃO FRANCESA DIREITA: 1 UNIDADE', company: 'NESTLÉ NORDESTE', purchaseOrderNumber: '4583184424', attachments: [],
      extraItems: [{ id: 'i2', service: 'PLACA DE APOIO', description: 'CHAPA DE 3/8 COM FUROS OBLONGOS', quantity: 2 }] },
    { id: 'o3', code: 'OF-2026-0177', service: 'SACAR DA BOMBA', description: 'FABRICAR 01 PEÇA CONFORME AMOSTRA', company: 'BELGO', attachments: [] },
  ]
  const orders = [{ code: 'OS-2026-0054', offerId: 'o1', service: 'COMPLEMENTO DE ROSCA DA ENVASADORA', description: 'RECUPERAÇÃO DO EIXO DO ROLO', itemDescription: 'ROSCA M42 PASSO 3', company: 'NESTLÉ NORDESTE', attachments: [], proposal: { document: { model: 'nestle', number: '2022969' } } }]
  const search = createWorkSearch(offers, orders)
  const offersFor = (query) => offers.filter((offer) => search.offer(offer, query)).map((offer) => offer.code)
  const ordersFor = (query) => orders.filter((order) => search.order(order, query)).map((order) => order.code)

  assert.deepEqual([offersFor('eixo do rolo'), ordersFor('Eixo do Rolo')], [['OF-2026-0052'], ['OS-2026-0054']], 'the description of the offer')
  assert.deepEqual(offersFor('mao francesa'), ['OF-2026-0114'], 'the description of item 1')
  assert.deepEqual(offersFor('furos oblongos'), ['OF-2026-0114'], 'the description of another item')
  assert.deepEqual([offersFor('m42'), ordersFor('m42')], [['OF-2026-0052'], ['OS-2026-0054']], 'the description of the item on the OS finds its offer too')
  assert.deepEqual(offersFor('rosca envasadora'), ['OF-2026-0052'], 'words that are not side by side')
  assert.deepEqual(offersFor('ENVASADORA rosca'), ['OF-2026-0052'], 'in any order')
  assert.deepEqual(offersFor('  complemento   de  rosca '), ['OF-2026-0052'], 'extra spaces')
  assert.deepEqual(offersFor('nestle rosca'), ['OF-2026-0052'], 'one word in the client, the other in the service')
  assert.deepEqual(offersFor('peca amostra'), ['OF-2026-0177'], 'accents do not matter')
  assert.deepEqual(offersFor('nestle bomba'), [], 'every word has to be found')
  assert.deepEqual([offersFor('2022953'), ordersFor('2022953')], [['OF-2026-0052'], ['OS-2026-0054']], 'the number of a quote made before the current one')
  assert.deepEqual(offersFor('4583184424'), ['OF-2026-0114'], 'the purchase order typed on the offer before the acceptance')
  assert.deepEqual(offersFor('adenilson 0054'), ['OF-2026-0052'], 'requester and OS together')

  // Built once for the same lists; new lists (the screen read them again) are searched as they are now.
  assert.equal(createWorkSearch(offers, orders), search)
  const renamed = offers.map((offer) => offer.id === 'o3' ? { ...offer, description: 'EIXO NOVO' } : offer)
  const again = createWorkSearch(renamed, orders)
  assert.notEqual(again, search)
  assert.deepEqual(renamed.filter((offer) => again.offer(offer, 'eixo novo')).map((offer) => offer.code), ['OF-2026-0177'])
})
