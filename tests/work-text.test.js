import test from 'node:test'
import assert from 'node:assert/strict'
import { sameWorkText, sentenceLines, sentenceText, upperText, upperWork, upperWorkTexts } from '../server/workText.js'

// 2026-11-30: peça/serviço and descrição are kept in capitals; the proposal PDF and e-mail show them as a sentence.
test('peça/serviço, descrição and the old detail text of offers, OS and cancelled OS go to capitals; documents stay', () => {
  const data = {
    offers: [
      { service: 'Rosca de saída do percolado de pena', description: 'Fabricaçao de rosca com 6600mm', resources: { serviceDescription: 'detalhe antigo' }, proposal: { document: { subject: 'Rosca de saída do percolado de pena', scope: ['Fabricação de rosca'] } }, proposalEmails: [{ subject: 'Proposta comercial nº 1 · Rosca' }] },
      { service: 'JÁ EM MAIÚSCULAS', description: 'NADA MUDA' },
    ],
    orders: [{ service: 'eixo do rolo', description: 'recuperação', company: 'Cliente Ltda' }],
    cancelledOrders: [{ service: 'tampa', description: 'fabricar tampa' }],
    payables: [{ description: 'continua como digitado' }],
  }
  assert.equal(upperWorkTexts(data), 3, 'only the records that had small letters change')
  assert.deepEqual([data.offers[0].service, data.offers[0].description, data.offers[0].resources.serviceDescription], ['ROSCA DE SAÍDA DO PERCOLADO DE PENA', 'FABRICAÇAO DE ROSCA COM 6600MM', 'DETALHE ANTIGO'])
  assert.deepEqual(data.offers[0].proposal.document, { subject: 'Rosca de saída do percolado de pena', scope: ['Fabricação de rosca'] }, 'a proposal already generated stays as it was sent')
  assert.equal(data.offers[0].proposalEmails[0].subject, 'Proposta comercial nº 1 · Rosca')
  assert.deepEqual([data.orders[0].service, data.orders[0].company, data.cancelledOrders[0].description], ['EIXO DO ROLO', 'Cliente Ltda', 'FABRICAR TAMPA'], 'the client name is not part of it')
  assert.equal(data.payables[0].description, 'continua como digitado', 'other descriptions are not touched')
  assert.equal(upperWorkTexts(data), 0)
  assert.equal(upperWork(null), false)
  assert.equal(upperText('ação e pç'), 'AÇÃO E PÇ')
})

// 2026-12-04: solicitantes and comprador of offers and OS, and the names of Cadastros › Solicitantes and Compradores.
test('requesters and buyers go to capitals too, in offers, OS and their registries', () => {
  const data = {
    offers: [{ service: 'EIXO', requester: 'Ana Lima, Bruno', requesters: [{ name: 'Ana Lima', id: 'r1' }, { name: 'Bruno', id: null }], buyer: 'Ranusio' }],
    orders: [{ service: 'EIXO', requester: 'GENESIO', buyer: '' }],
    requesters: [{ id: 'r1', name: 'Ana Lima', email: 'ana@exemplo.com' }],
    buyers: [{ id: 'b1', name: 'RANUSIO' }, { id: 'b2', name: 'Carla' }],
  }
  assert.equal(upperWorkTexts(data), 3, 'the offer, one requester and one buyer of the registries')
  assert.deepEqual([data.offers[0].requester, data.offers[0].requesters.map((item) => item.name), data.offers[0].buyer], ['ANA LIMA, BRUNO', ['ANA LIMA', 'BRUNO'], 'RANUSIO'])
  assert.deepEqual([data.requesters[0].name, data.requesters[0].email, data.buyers.map((row) => row.name)], ['ANA LIMA', 'ana@exemplo.com', ['RANUSIO', 'CARLA']])
  assert.equal(upperWorkTexts(data), 0)
})

test('a text in capitals becomes a sentence for the client: siglas, codes and measures are kept readable', () => {
  const cases = [
    ['ROSCA DO PERCOLADO DE PENA', 'Rosca do percolado de pena'],
    ['FABRICAR UMA ROSCA EM AÇO CARBONO COM TUBO DE 3”SCH 80 COMPRIMENTO 7500MM PASSO 280 DIÂMETRO 250MM', 'Fabricar uma rosca em aço carbono com tubo de 3”SCH 80 comprimento 7500mm passo 280 diâmetro 250mm'],
    ['FABRICAÇÃO DE PEÇAS DO PACOTE02,COMFORME DESENHO', 'Fabricação de peças do pacote02,comforme desenho'],
    ['RECUPERAÇÃO DO PERFIL DE SUSTENTAÇÃO DA ESTRUTURA DA ETE', 'Recuperação do perfil de sustentação da estrutura da ETE'],
    ['SUPORTE DO ROLAMENTO DA ESTEIRA DO WM', 'Suporte do rolamento da esteira do WM'],
    ['FABRICAR MD-EP 0016', 'Fabricar MD-EP 0016'],
    ['FABRICAÇÃO DE ROLETE NO COLARINHO CPW L02 COM PINO M10 EM AÇO SAE1020', 'Fabricação de rolete no colarinho CPW L02 com pino M10 em aço SAE1020'],
    ['CHAPA 1/4"X1200X2000MM (02PÇ) E AÇO 1045Ø3"X300MM', 'Chapa 1/4"x1200x2000mm (02pç) e aço 1045Ø3"x300mm'],
    ['TUBO Ø3" SCH 80 S/C X 7500 MM, 96 KG', 'Tubo Ø3" SCH 80 S/C x 7500 mm, 96 kg'],
    ['MEDIDA "A": 1.220 MM', 'Medida "A": 1.220 mm'],
    ['FABRICAR PESCADO CONFORME DESENHO. OBS: ROSCA ESQUERDA', 'Fabricar pescado conforme desenho. Obs: rosca esquerda'],
    ['HH: 01 CALDEIREIRO + 01 AJUDANTE', 'HH: 01 caldeireiro + 01 ajudante'],
    ['02 PINTORES PARA PINTURA DE FAIXA', '02 pintores para pintura de faixa'],
    ['PORTA-FERRAMENTA E GUARDA-CORPO DA NR-12', 'Porta-ferramenta e guarda-corpo da NR-12'],
    ['PAINEL ELÉTRICO 220V COM CLP E IHM', 'Painel elétrico 220V com CLP e IHM'],
    ['MECÂNICO R$ 78,00, HH 176, TOTAL (R$ 13.728,00)', 'Mecânico R$ 78,00, HH 176, total (R$ 13.728,00)'],
    ['VALOR EM R$/HORA OU US$ 20,00 E U$ 10,00', 'Valor em R$/hora ou US$ 20,00 e U$ 10,00'],
  ]
  for (const [text, expected] of cases) assert.equal(sentenceText(text), expected, text)
  // Each line is a sentence (the topics of the Escopo); a text already written with small letters only gets its first
  // letter in capitals.
  assert.equal(sentenceText('MÃO FRANCESA DIREITA\nPLACA DA MÃO FRANCESA'), 'Mão francesa direita\nPlaca da mão francesa')
  assert.equal(sentenceText('fabricação de peças do pacote 02 da Belgo'), 'Fabricação de peças do pacote 02 da Belgo')
  assert.equal(sentenceText('  '), '')
  assert.equal(sentenceText(null), '')
  assert.deepEqual(sentenceLines('FABRICAR TAMPA\n\n  CONFORME DESENHO  \n'), ['Fabricar tampa', 'Conforme desenho'])
})

test('two texts are the same when only letter case, spaces or blank lines differ', () => {
  assert.equal(sameWorkText('Rosca do percolado de pena', 'ROSCA DO PERCOLADO  DE PENA'), true)
  assert.equal(sameWorkText('A\n\nB', 'a\nb '), true)
  assert.equal(sameWorkText('Rosca do percolador de pena', 'ROSCA DO PERCOLADO DE PENA'), false)
  assert.equal(sameWorkText(undefined, ''), true)
})
