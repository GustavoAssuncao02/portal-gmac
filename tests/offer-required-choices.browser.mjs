import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Details of the offer (2026-12-18): Tipo, Tipo de proposta and Tipo de serviço have the asterisk and come unchecked;
// "Fazer proposta" names the ones still missing and goes on once they are chosen. What was saved before stays chosen.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env, fillStageTimes: false })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
try {
  await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01' }] })
  const planned = { materials: [], laborEntries: [], stages: ['turning'], stageTimes: { turning: 60 }, stageResources: { turning: { type: 'machine', id: 'torno', name: 'Torno 01' } } }
  const older = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Oferta antiga' })).data.item
  await fixture.mutateStore((store) => { store.offers.find((item) => item.id === older.id).resources = { ...planned, kind: 'product' } })
  for (const viewport of [{ width: 1440, height: 900 }, { width: 393, height: 852 }]) {
    const service = `Eixo com escolhas ${viewport.width}`
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', planned)
    const page = await browser.newPage({ viewport })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    const open = async (item) => {
      if (viewport.width < 760) await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
      await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
      await page.locator('.offers-table-row').filter({ hasText: item.service }).locator('.offer-review-button, .offer-creating-badge').click()
      await page.getByRole('heading', { name: `Detalhes da oferta ${item.code}`, exact: true }).waitFor()
    }
    const group = (name) => page.getByRole('group', { name, exact: true })
    const checked = (name) => group(name).getByRole('radio', { checked: true }).count()
    const choose = async (name, option) => {
      const saved = page.waitForResponse((response) => response.url().endsWith(`/offers/${offer.id}/resources`) && response.request().method() === 'PUT')
      await group(name).getByRole('radio', { name: option, exact: true }).check()
      assert.equal((await saved).status(), 200)
      await page.getByRole('button', { name: 'Fazer proposta', exact: true }).waitFor()
    }
    const required = ['Tipo *', 'Tipo de proposta *', 'Tipo de serviço *']
    // 2026-12-22: what is still missing after "Fazer proposta" is in red (title and options), until it is chosen.
    const red = () => Promise.all(required.map(async (name) => /offer-choice-missing/.test(await group(name).getAttribute('class') || '')))
    const colorOf = (name, part) => group(name).locator(part).first().evaluate((element) => getComputedStyle(element).color)

    await open(offer)
    for (const name of required) assert.equal(await checked(name), 0, `${name} comes unchecked`)
    assert.deepEqual(await red(), [false, false, false], 'nothing in red before Fazer proposta')
    for (const name of ['Fabricado a partir de', 'Têmpera']) assert.equal(await checked(name), 0, `${name}: optional, without the asterisk`)
    const proposal = page.getByRole('button', { name: 'Fazer proposta', exact: true })
    await proposal.click()
    await page.getByRole('alert').getByText('Selecione os campos obrigatórios: Tipo, Tipo de proposta e Tipo de serviço.').waitFor()
    assert.deepEqual(await red(), [true, true, true])
    for (const name of required) assert.deepEqual([await colorOf(name, 'legend'), await colorOf(name, 'label')], ['rgb(196, 32, 43)', 'rgb(196, 32, 43)'], `${name}: title and options in red`)
    assert.equal(await colorOf('Têmpera', 'legend') === 'rgb(196, 32, 43)', false, 'an optional field stays as it was')
    await group('Tipo *').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `test-results/offer-required-choices-${viewport.width}.png` })

    // Choosing one does not choose the others, and the choice stays after reading the offer again.
    await choose('Tipo *', 'Produto')
    assert.deepEqual([await checked('Tipo de proposta *'), await checked('Tipo de serviço *')], [0, 0])
    assert.deepEqual(await red(), [false, true, true], 'chosen: no longer in red')
    await choose('Tipo de proposta *', 'Emergencial')
    await proposal.click()
    await page.getByRole('alert').getByText('Selecione o campo obrigatório: Tipo de serviço.').waitFor()
    assert.deepEqual(await red(), [false, false, true])
    await page.goto(fixture.url)
    await open(offer)
    assert.deepEqual(await red(), [false, false, false], 'opened again: in red only after Fazer proposta')
    assert.deepEqual([await group('Tipo *').getByRole('radio', { name: 'Produto', exact: true }).isChecked(), await group('Tipo de proposta *').getByRole('radio', { name: 'Emergencial', exact: true }).isChecked(), await checked('Tipo de serviço *')], [true, true, 0])
    await choose('Tipo de serviço *', 'Interno')
    await page.screenshot({ path: `test-results/offer-required-choices-chosen-${viewport.width}.png` })
    await proposal.click()
    await page.getByRole('heading', { name: 'Fazer proposta', exact: true }).waitFor()

    // Saved before the two newer fields existed: as it always showed.
    await open(older)
    for (const [name, option] of [['Tipo *', 'Produto'], ['Tipo de proposta *', 'Normal'], ['Tipo de serviço *', 'Interno']]) assert.equal(await group(name).getByRole('radio', { name: option, exact: true }).isChecked(), true, `${name} ${option}`)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Mandatory choices passed at 1440 and 393: unchecked with the asterisk, Fazer proposta names what is missing, the choices stay, older offers as they were.')
} finally {
  await browser.close()
  await fixture.close()
}
