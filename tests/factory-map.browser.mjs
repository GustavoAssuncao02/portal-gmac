// Mapa da fábrica no Planejamento (Área de trabalho): postos parados em preto e branco, postos em uso em cores com o
// funcionário em movimento e o bloco com o nome, a OS, o tempo e o título; modo de exibição em tela cheia e a janela do
// posto com o resumo da OS e as últimas atividades; a qualidade das animações e o mouse que o funcionário empurra. As regras de quem aparece em qual posto estão em factory-map.test.js.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { externalPosts, machinePosts } from '../src/factoryMapData.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Rafael Teste' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const cpfOf = (number) => {
  const digits = String(number).padStart(9, '0')
  const check = (text) => { const rest = [...text].reduce((sum, digit, index) => sum + Number(digit) * (text.length + 1 - index), 0) * 10 % 11; return rest === 10 ? 0 : rest }
  return `${digits}${check(digits)}${check(`${digits}${check(digits)}`)}`
}
async function open(page, mobile = false) {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  if (mobile) await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
  const planning = page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true })
  if (!await planning.isVisible()) await page.locator('.sidebar').getByRole('button', { name: 'Operação', exact: true }).click()
  await planning.click()
  await page.locator('[data-station="torno-cnc"].factory-station--working').waitFor()
}
// Cada bloco inteiro dentro do mapa, sem cortar o texto e sem cobrir outro bloco, outro posto, o nome de um posto ou uma placa.
const problems = (page) => page.locator('.factory-map-canvas').evaluate((canvas) => {
  const map = canvas.getBoundingClientRect(), found = []
  const box = (element) => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom } }
  const over = (one, other) => Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1 && Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 1
  const blocks = [...canvas.querySelectorAll('.factory-block')].map((element) => ({ key: element.dataset.block, element, ...box(element) }))
  const others = [
    // Quem está em um evento anda, pula e levanta os braços: conta o posto no trabalho normal.
    ...[...canvas.querySelectorAll('.factory-station')].filter((group) => !group.querySelector('[data-event]')).map((group) => {
      const parts = [...group.children].filter((item) => !item.classList.contains('factory-hit')).map(box)
      return { key: `posto ${group.dataset.station}`, left: Math.min(...parts.map((item) => item.left)), right: Math.max(...parts.map((item) => item.right)), top: Math.min(...parts.map((item) => item.top)), bottom: Math.max(...parts.map((item) => item.bottom)) }
    }),
    ...[...canvas.querySelectorAll('.factory-labels text')].map((element) => ({ key: `nome ${element.textContent}`, ...box(element) })),
    ...[...canvas.querySelectorAll('.factory-sign')].map((element) => ({ key: `placa ${element.textContent}`, ...box(element) })),
  ]
  for (const [index, block] of blocks.entries()) {
    if (block.left < map.left - 1 || block.right > map.right + 1 || block.bottom > map.bottom + 1) found.push(`${block.key} sai do mapa`)
    const line = block.element.querySelector('span')
    if (line.scrollWidth > line.clientWidth + 1) found.push(`${block.key}: a OS e o tempo não cabem (${line.scrollWidth} em ${line.clientWidth})`)
    if (line.getBoundingClientRect().right > block.right - 2 || block.element.scrollWidth > block.element.clientWidth + 1) found.push(`${block.key}: o texto passa da borda do bloco`)
    if (block.element.scrollHeight > block.element.clientHeight + 1) found.push(`${block.key}: texto cortado`)
    for (const other of blocks.slice(index + 1)) if (over(block, other)) found.push(`${block.key} cobre o bloco ${other.key}`)
    for (const other of others) if (over(block, other)) found.push(`${block.key} cobre ${other.key} (${Math.round(other.bottom - block.top)} px)`)
  }
  for (const [index, one] of others.entries()) for (const other of others.slice(index + 1)) if (one.key.startsWith('posto') && other.key.startsWith('posto') && over(one, other)) found.push(`${one.key} encosta em ${other.key}`)
  return found
})

try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const admin = { Authorization: `Bearer ${token}` }, operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const api = async (route, method, body, headers = admin) => { const result = await fixture.request(route, method, body, headers); assert.ok(result.status < 300, `${route}: ${JSON.stringify(result.data)}`); return result.data }
  const services = (await api('/labor-services')).items
  const painting = services.find((item) => /pintura/i.test(item.name)), assembly = services.find((item) => !/pintura|usinagem/i.test(item.name))
  let people = 0
  async function start(name, resource, fields = {}, resources = {}) {
    const number = ++people, employee = (await api('/employees', 'POST', { name, birthDate: '1990-01-01', cpf: cpfOf(number), email: `pessoa${number}@example.invalid`, identification: String(number).padStart(3, '0') })).item
    const offer = (await api('/offers', 'POST', { ...offerDraft, service: `Peça ${number}`, ...fields })).item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], strictProcess: false, stages: ['turning'], stageResources: { turning: resource }, ...resources })
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 4321, deadline: offerDraft.deadline } })
    const order = (await api(`/offers/${offer.id}/accept`, 'POST')).item
    const begin = () => api(`/operations/orders/${order.code}/start`, 'POST', { employeeId: employee.id, ...(resource.type === 'machine' ? { machineId: resource.id } : { laborServiceId: resource.id }) }, operator)
    return { order, begin, session: await begin() }
  }
  const made = {}
  const registered = (post) => post.key === 'torno-cnc' ? 'Torno CNC' : post.names[0]
  for (const post of machinePosts.filter((item) => !item.service && item.key !== 'plaina')) made[post.key] = { type: 'machine', id: (await api('/machines', 'POST', { name: registered(post), type: 'Teste', sector: post.sector, hourlyRate: 100 })).item.id }
  const labor = (item) => ({ type: 'labor-service', id: item.id }), long = 'Fabricação e montagem do suporte reforçado da esteira transportadora de embalagens da linha três'

  // Primeiro, pouca gente: Torno CNC (com 12 períodos de trabalho), pintura e uma OS externa feita na Serra.
  const ana = await start('Ana Paula Lima', made['torno-cnc'], { title: 'Eixo da esteira', service: 'Eixo A' }, { urgency: 'emergency' })
  let last = ana.session
  for (let index = 0; index < 11; index++) {
    await api(`/operations/orders/${ana.order.code}/pause`, 'POST', { sessionId: last.session.id, sessionToken: last.sessionToken, reason: 'Horário de almoço' }, operator)
    last = await ana.begin()
  }
  await start('Carla Reis', labor(painting), { service: 'Tampa C' })
  const outside = await start('Bruno Dias', made.serra, { service: 'Reforma do portão' }, { serviceLocation: 'external' })

  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const errors = [], writes = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => { if (request.method() !== 'GET' && request.url().includes('/api/') && !request.url().includes('/auth/')) writes.push(`${request.method()} ${request.url()}`) })
  await open(page)
  const map = page.locator('.factory-map'), block = (key) => page.locator(`[data-block="${key}"]`), dialog = page.locator('.station-modal')
  await map.scrollIntoViewIfNeeded()
  assert.deepEqual(await page.locator('.factory-station--working').evaluateAll((items) => items.map((item) => item.dataset.station).sort()), ['externo-1', 'pintura-1', 'torno-cnc'], 'the external OS leaves its machine free on the map')
  assert.equal(await page.locator('.factory-block').count(), 3, 'only who is working has a block')
  assert.equal(await page.locator('[data-station="centro"] .factory-worker').count(), 0, 'an idle post has no worker')

  // O bloco: nome, OS, tempo que anda a cada segundo e título da OS.
  const text = await block('torno-cnc').innerText()
  assert.match(text, new RegExp(`^ANA LIMA\\s+${ana.order.code}\\s+00:0\\d:\\d\\d\\s+EIXO DA ESTEIRA$`))
  await page.waitForTimeout(1300)
  assert.notEqual(await block('torno-cnc').innerText(), text, 'the time keeps running')
  assert.match(await block('externo-1').innerText(), new RegExp(`BRUNO DIAS\\s+${outside.order.code}[\\s\\S]*REFORMA DO PORTÃO`))

  // O movimento, na qualidade Média: 30 quadros por segundo, com todos os postos mudando juntos e o equipamento parado.
  const motion = await page.evaluate(() => new Promise((resolve) => {
    const posts = [...document.querySelectorAll('.factory-station--working')], drawings = new Map(posts.map((post) => [post.dataset.station, new Set()])), times = new Set()
    const watch = new MutationObserver(() => { times.add(Math.round(performance.now())); for (const post of posts) drawings.get(post.dataset.station).add([...post.querySelectorAll('.factory-worker')].map((item) => item.innerHTML).join('')) })
    for (const post of posts) watch.observe(post, { subtree: true, childList: true, attributes: true })
    setTimeout(() => { watch.disconnect(); resolve({ updates: times.size, drawings: Object.fromEntries([...drawings].map(([key, set]) => [key, set.size])) }) }, 2000)
  }))
  assert.ok(motion.updates >= 36 && motion.updates <= 64, `30 por segundo: ${motion.updates} mudanças em 2 s`)
  for (const [key, count] of Object.entries(motion.drawings)) assert.ok(count >= 24, `${key}: ${count} desenhos em 2 s`)
  // Qualidade das animações: a explicação, as três opções e a escolha, que fica guardada no computador.
  const quality = map.getByRole('button', { name: 'Qualidade das animações', exact: true }), options = map.getByRole('menuitemradio')
  const chosen = () => options.evaluateAll((items) => items.find((item) => item.getAttribute('aria-checked') === 'true').innerText.split('\n')[0])
  await quality.click()
  assert.deepEqual(await options.allInnerTexts(), ['Baixa\nMelhor desempenho · 15 quadros por segundo', 'Média\nPadrão · 30 quadros por segundo', 'Alta\nMelhor qualidade · 60 quadros por segundo'])
  assert.match(await map.locator('.factory-quality-note').innerText(), /lentidão ou travamento/)
  assert.equal(await chosen(), 'Média')
  await page.screenshot({ path: 'test-results/mapa-qualidade.png' })
  await options.filter({ hasText: 'Alta' }).click()
  await map.getByRole('button', { name: 'Recolher', exact: true }).click()
  await map.getByRole('button', { name: 'Mostrar mapa', exact: true }).click()
  await quality.click()
  assert.equal(await chosen(), 'Alta', 'the choice is kept')
  await options.filter({ hasText: 'Média' }).click()
  assert.equal(await page.getByRole('button', { name: 'Testar animações', exact: true }).count(), 0, 'the test screen is not in the published version')

  // Os eventos, com o relógio adiantado e o sorteio fixo em 2%: o primeiro sai em 1 min e 5 s e é o de limpar o suor; depois
  // dele, o trabalho continua. O sorteio de verdade está em factory-motion.test.js.
  const later = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  later.on('pageerror', (error) => errors.push(error.message))
  await later.addInitScript(() => { Math.random = () => 0.02 })
  await later.clock.install()
  await open(later)
  const acting = () => later.locator('[data-event]').evaluateAll((items) => items.map((item) => `${item.closest('.factory-station').dataset.station}: ${item.dataset.event}`).sort())
  await later.clock.runFor(55000)
  assert.deepEqual(await acting(), [], 'no event before one minute')
  const seenEvents = new Set()
  for (let second = 0; second < 15; second++) { await later.clock.runFor(1000); for (const item of await acting()) seenEvents.add(item) }
  assert.deepEqual([...seenEvents].sort(), ['externo-1: sweat', 'pintura-1: sweat', 'torno-cnc: sweat'])
  assert.deepEqual(await acting(), [], 'everyone is back to work')
  // As três qualidades, com o relógio de mentira: a conta não depende da velocidade deste computador.
  for (const [label, low, high] of [['Baixa', 28, 32], ['Média', 56, 62], ['Alta', 112, 126]]) {
    await later.getByRole('button', { name: 'Qualidade das animações', exact: true }).click()
    await later.getByRole('menuitemradio').filter({ hasText: label }).click()
    await later.evaluate(() => {
      window.times = new Set(); window.watch?.disconnect()
      window.watch = new MutationObserver(() => window.times.add(Math.round(performance.now())))
      window.watch.observe(document.querySelector('[data-station="torno-cnc"]'), { subtree: true, childList: true, attributes: true })
    })
    await later.clock.runFor(2000)
    const updates = await later.evaluate(() => window.times.size)
    assert.ok(updates >= low && updates <= high, `${label}: ${updates} quadros em 2 s`)
  }
  await later.close()

  // Mouse em um posto parado: por que ele está parado. Em um posto com alguém, o bloco já diz tudo.
  const details = page.locator('.factory-details')
  await page.locator('[data-station="centro"] .factory-hit').hover()
  assert.match(await details.innerText(), /CENTRO DE USINAGEM\s+Parado agora/)
  await page.locator('[data-station="torno-cnc"] .factory-hit').hover()
  await details.waitFor({ state: 'hidden' })

  // O mouse parado em cima de quem trabalha: duas vezes, o funcionário xinga e o empurra para fora do posto; na terceira, um
  // chute o leva para o outro lado da planta.
  const canvas = page.locator('.factory-map-canvas'), area = await page.locator('[data-station="torno-cnc"] .factory-hit').boundingBox(), spot = { x: area.x + area.width * 0.6, y: area.y + area.height * 0.4 }
  const shown = () => page.evaluate(() => { const { x, y } = document.querySelector('.factory-mouse').getBoundingClientRect(), pushed = document.querySelector('.factory-map-canvas').hasAttribute('data-pushed'); return { x, y, pushed, cursor: getComputedStyle(document.querySelector('.factory-map-canvas')).cursor } })
  await page.evaluate(() => {
    window.insults = []
    new MutationObserver(() => {
      const open = document.querySelector('.factory-insult'), last = window.insults.at(-1)
      if (open && (!last || last.end)) window.insults.push({ text: open.textContent, start: performance.now() })
      if (!open && last && !last.end) last.end = performance.now()
    }).observe(document.querySelector('.factory-map-canvas'), { childList: true })
  })
  for (const [turn, reaction] of ['push', 'push', 'punt'].entries()) {
    await page.mouse.move(spot.x, area.y + area.height + 330, { steps: 6 })
    assert.equal((await shown()).pushed, false, 'moving the mouse brings it back')
    await page.mouse.move(spot.x, spot.y, { steps: 12 })
    await page.locator(`[data-station="torno-cnc"] [data-event="${reaction}"]`).waitFor({ timeout: 8000 })
    await page.waitForFunction((count) => window.insults.length === count && window.insults.at(-1).end, turn + 1)
    await page.waitForFunction(() => !document.querySelector('.factory-mouse').getAnimations().length)
    const now = await shown(), moved = now.x - spot.x
    assert.deepEqual([now.pushed, now.cursor], [true, 'none'], 'the real cursor is hidden while it is out of place')
    if (reaction === 'push') assert.ok(Math.abs(moved) < 250 && (now.x > area.x + area.width || now.x < area.x), `empurrado ${moved} px`)
    else assert.ok(moved > 800, `chutado ${moved} px`)
    // O clique vale onde o mouse aparece, e não no posto de onde ele saiu.
    if (turn === 0) { await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(200); assert.equal(await dialog.count(), 0) }
  }
  const insults = await page.evaluate(() => window.insults)
  for (const { text: said, start, end } of insults) { assert.match(said, /^[#@$%&!*]+$/); assert.ok(end - start > 900 && end - start < 1500, `${Math.round(end - start)} ms`) }
  await page.mouse.move(spot.x + 40, area.y + area.height + 330, { steps: 8 })
  assert.equal((await shown()).pushed, false)
  // Um posto parado não reage, nem quem recebe só a passagem do mouse.
  await page.locator('[data-station="centro"] .factory-hit').hover()
  await page.waitForTimeout(2200)
  assert.deepEqual([(await shown()).pushed, await page.locator('[data-event="push"], [data-event="punt"]').count()], [false, 0])

  // O clique abre a janela: resumo da OS, sem valores, e as últimas 10 atividades da máquina.
  await block('torno-cnc').click()
  await dialog.locator('tbody tr').first().waitFor()
  const summary = await dialog.locator('.station-order').innerText()
  assert.match(await dialog.locator('h2').innerText(), /TORNO CNC/)
  for (const part of [ana.order.code, 'Emergência', 'EIXO DA ESTEIRA', 'ANA PAULA LIMA', 'EIXO A', 'TESTE DE FLUXO', '0 de 10', '20/12/2026']) assert.ok(summary.includes(part), `${part} em ${summary}`)
  assert.equal(await dialog.locator('tbody tr').count(), 10)
  assert.match(await dialog.locator('tbody tr').first().innerText(), /Em andamento[\s\S]*ANA PAULA LIMA[\s\S]*EIXO DA ESTEIRA/)
  assert.ok(!/R\$|4\.321/.test(await dialog.innerText()), 'no value in money')
  await page.screenshot({ path: 'test-results/mapa-posto.png' })
  await dialog.getByRole('button', { name: 'Ver OS completa', exact: true }).click()
  const order = page.locator('.planning-os-modal')
  await order.waitFor()
  assert.match(await order.locator('#planning-os-title').innerText(), new RegExp(ana.order.code))
  await order.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click()
  await order.waitFor({ state: 'hidden' })
  await dialog.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  // Um posto parado também abre, só com as atividades; a Serra guarda o que foi feito nela para a OS externa.
  await page.locator('[data-station="serra"] .factory-hit').click()
  await dialog.locator('tbody tr').first().waitFor()
  assert.match(await dialog.innerText(), /Parado agora[\s\S]*BRUNO DIAS/)
  assert.equal(await dialog.getByRole('button', { name: 'Ver OS completa', exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  // A data da agenda não muda o mapa, e recolher continua guardando a escolha.
  await page.getByLabel('Data', { exact: true }).fill('2020-01-15')
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.factory-station--working').count(), 3)
  await map.getByRole('button', { name: 'Recolher', exact: true }).click()
  assert.equal(await page.locator('.factory-map-stations').count(), 0)

  // Extensões de tradução e de dicionário embrulham o texto da página num elemento delas (o vídeo de 21/12/2026 mostra uma).
  // Trocar o ícone do botão depois disso derrubava a tela ("insertBefore"): o texto do botão está sempre embrulhado daqui em diante.
  const wrapLabels = () => map.evaluate((section) => { const walker = document.createTreeWalker(section.querySelector('.factory-map-summary'), NodeFilter.SHOW_TEXT), texts = []; while (walker.nextNode()) texts.push(walker.currentNode); for (const text of texts) { if (text.parentElement.localName === 'font') continue; const font = document.createElement('font'); text.replaceWith(font); font.append(text) } })
  const standing = async () => assert.equal(await page.getByText('Esta tela parou de responder').count(), 0)

  // Modo de exibição, mesmo com o mapa recolhido: a tela toda, sem rolagem, e quem começa agora aparece sozinho.
  await wrapLabels()
  await map.getByRole('button', { name: 'Modo de exibição', exact: true }).click()
  await standing()
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains('factory-map'))
  await block('torno-cnc').waitFor()
  const before = Date.now()
  await start('Davi Melo', made.macarico, { service: long })
  await block('macarico').waitFor({ timeout: 9000 })
  console.log(`Entrou no mapa em ${((Date.now() - before) / 1000).toFixed(1)} s, contando a criação da OS`)

  // A fábrica cheia: todos os postos com alguém, nomes e títulos longos, e um a mais nos externos.
  const rest = machinePosts.filter((post) => made[post.key] && !['torno-cnc', 'macarico', 'serra'].includes(post.key))
  const crew = [...rest.map((post) => [made[post.key], {}]), ...machinePosts.filter((post) => post.service).map(() => [labor(assembly), {}]), ...externalPosts.map(() => [labor(assembly), { serviceLocation: 'external' }])]
  for (let index = 0; index < crew.length; index += 6) await Promise.all(crew.slice(index, index + 6).map(([resource, resources], place) => start(`Wanderley ${String.fromCharCode(65 + (index + place) % 26)}lbuquerque Vasconcelos`, resource, { service: long }, resources)))
  const everyone = machinePosts.length - 2 + 1 + externalPosts.length // sem a Plaina (não cadastrada) e a Serra (na OS externa)
  await page.waitForFunction((count) => document.querySelectorAll('.factory-block').length === count, everyone, { timeout: 15000 })
  await page.locator('.factory-map-outside').waitFor()
  const aside = page.locator('.factory-outside-card')
  assert.equal(await aside.count(), 1)
  assert.equal(await aside.locator('.factory-helmet-worker').count(), 1)
  assert.match(await aside.innerText(), /WANDERLEY VASCONCELOS\s+OS-2026-\d{4}\s+00:0\d:\d\d\s+FABRICAÇÃO E MONTAGEM/)

  const fits = () => map.evaluate((section) => { const canvas = section.querySelector('.factory-map-canvas').getBoundingClientRect(), scroll = section.querySelector('.factory-map-scroll'); return { wide: canvas.width >= scroll.clientWidth - 10, left: canvas.left >= 0, right: canvas.right <= innerWidth + 1, bottom: canvas.bottom <= innerHeight + 1, scroll: scroll.scrollWidth <= scroll.clientWidth + 1 && scroll.scrollHeight <= scroll.clientHeight + 1 } })
  const failures = []
  for (const [width, height] of [[1180, 820], [1280, 720], [1366, 768], [1440, 900], [1920, 1080], [2560, 1440]]) {
    // O navegador não muda de tamanho em tela cheia: sai, muda e entra de novo.
    await wrapLabels()
    await map.getByRole('button', { name: 'Sair do modo de exibição', exact: true }).click()
    await standing()
    await page.waitForFunction(() => !document.fullscreenElement)
    await page.setViewportSize({ width, height })
    await map.getByRole('button', { name: 'Modo de exibição', exact: true }).click()
    await page.waitForFunction((count) => document.fullscreenElement && document.querySelectorAll('.factory-block').length === count, everyone)
    await page.waitForTimeout(150)
    const fit = await fits()
    if (!Object.values(fit).every(Boolean)) failures.push(`${width}x${height}: ${JSON.stringify(fit)}`)
    failures.push(...(await problems(page)).map((problem) => `${width}x${height}: ${problem}`))
    const aside = await page.locator('.factory-map-outside').boundingBox()
    if (aside.y + aside.height > height) failures.push(`${width}x${height}: os cartões de fora da planta passam da tela`)
    if (width === 1366 || width === 1920) await page.screenshot({ path: `test-results/mapa-exibicao-${width}.png` })
  }
  assert.deepEqual(failures, [])

  // O cartão de quem está fora da planta abre a mesma janela.
  await aside.click()
  await dialog.locator('tbody tr').first().waitFor()
  assert.match(await dialog.locator('.station-order').innerText(), /FABRICAÇÃO E MONTAGEM/)
  await dialog.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click()
  // A janela do posto e a OS abrem por cima da tela cheia.
  await block('externo-1').click()
  await dialog.locator('tbody tr').nth(6).waitFor()
  assert.match(await dialog.locator('h2').innerText(), /SERVIÇOS EXTERNOS/)
  assert.match(await dialog.locator('.station-order').innerText(), /REFORMA DO PORTÃO/)
  await dialog.getByRole('button', { name: 'Ver OS completa', exact: true }).click()
  await order.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click()
  await dialog.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click()
  await map.getByRole('button', { name: 'Sair do modo de exibição', exact: true }).click()
  await page.waitForFunction(() => !document.fullscreenElement)
  assert.equal(await page.locator('.factory-map--display').count(), 0)
  assert.equal(await page.locator('.factory-map-stations').count(), 0, 'the map goes back to how it was')
  await map.getByRole('button', { name: 'Mostrar mapa', exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await block('torno-cnc').waitFor()
  assert.deepEqual(await problems(page), [], 'the map inside the page')
  assert.ok(await page.locator('.factory-map-scroll').evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'the whole plan fits a 1440 screen without scrolling')
  await map.screenshot({ path: 'test-results/mapa-fabrica.png' })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await block('torno-cnc').click()
  await dialog.locator('tbody tr').first().waitFor()
  await page.screenshot({ path: 'test-results/mapa-posto-escuro.png' })
  await dialog.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click()
  await page.evaluate(() => { delete document.documentElement.dataset.theme })
  assert.deepEqual(writes, [], 'the map only reads')

  // Celular: rola de lado, o toque abre a janela e, sem tela cheia no navegador (iPhone), o mapa cobre a página.
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await phone.addInitScript(() => { Element.prototype.requestFullscreen = undefined })
  const mobile = await phone.newPage()
  mobile.on('pageerror', (error) => errors.push(error.message))
  await open(mobile, true)
  assert.ok(await mobile.locator('.factory-map-scroll').evaluate((element) => element.scrollWidth > element.clientWidth), 'the map scrolls sideways on the phone')
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'the page itself does not')
  assert.deepEqual(await problems(mobile), [])
  await mobile.locator('[data-block="torno-cnc"]').tap()
  await mobile.locator('.station-modal tbody tr').first().waitFor()
  assert.ok(await mobile.locator('.station-modal .payable-modal-body').evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'the window does not scroll sideways')
  await mobile.screenshot({ path: 'test-results/mapa-posto-celular.png' })
  await mobile.locator('.station-modal footer').getByRole('button', { name: 'Fechar', exact: true }).tap()
  await mobile.getByRole('button', { name: 'Modo de exibição', exact: true }).tap()
  const cover = await mobile.locator('.factory-map--display').boundingBox()
  assert.deepEqual([cover.x, cover.y, cover.width, cover.height], [0, 0, 390, 800])
  await mobile.screenshot({ path: 'test-results/mapa-exibicao-celular.png' })
  await mobile.keyboard.press('Escape')
  await mobile.locator('.factory-map--display').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('Mapa da fábrica: OK')
} finally {
  await browser.close()
  await fixture.close()
}
