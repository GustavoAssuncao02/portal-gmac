import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Calculator } from 'lucide-react'
import { chargeSituationNames, labelLetterPricing } from '../server/labelQuoteRules.js'
import { itemTotal, letterTotal, round2 } from '../server/proposalMath.js'

// "Cálculo pelas horas da OS" of the letter models (A and B) in the etiqueta quote (server/labelQuotes.js labelLetterCalc):
// the hours charged in "Não faturado" at the hourly rate of the machine or service, with the surcharge of the situation,
// plus the material and the gross profit, as an offer is priced. The price of the composition follows the result while it
// is not changed by hand; the PDF shows only the price.
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const hours = (value) => `${Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} h`
const percent = (value) => `${Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
const parse = (text) => { const value = String(text ?? '').trim().replace(',', '.'); return value === '' ? NaN : Number(value) }
const apiMoney = (value) => Number(value) ? Number(value).toFixed(2) : ''
const rateSources = { sheet: 'Linha da planilha do cliente', machine: 'Cadastro da máquina', service: 'Cadastro do serviço', order: 'Valor da hora da OS' }
// The total of the composition matches a price when its single line charges it (the unit price is rounded per piece).
const charges = (item, price) => Math.abs(itemTotal({ quantity: Number(item.quantity) || 1, unitPrice: Number(item.unitPrice) || 0 }) - price) <= Math.max(0.01, (Number(item.quantity) || 1) * 0.005)
const priced = (item, price) => ({ ...item, unitPrice: apiMoney(round2(price / (Number(item.quantity) || 1))) })

export default function LabelQuotePricing({ calc, draft, setDraft }) {
  const margin = Number(draft.labelPricing?.margin ?? calc.margins[0]?.margin ?? 0)
  const [typed, setTyped] = useState(String(margin).replace('.', ','))
  const pricing = labelLetterPricing({ lines: calc.lines, materials: calc.materialsTotal, margin, surcharges: calc.surcharges })
  const setMargin = (value, text = String(value).replace('.', ',')) => { setTyped(text); if (Number.isFinite(value) && value >= 0 && value <= 1000) setDraft((current) => ({ ...current, labelPricing: { margin: value } })) }

  // The single line of the composition follows the calculated price while it charges the previous one.
  const previous = useRef(pricing.total)
  useEffect(() => {
    const before = previous.current
    previous.current = pricing.total
    if (before === pricing.total) return
    setDraft((current) => current.items.length === 1 && charges(current.items[0], before) ? { ...current, items: [priced(current.items[0], pricing.total)] } : current)
  }, [pricing.total])

  const documentTotal = letterTotal({ items: draft.items.map((item) => ({ ...item, unitPrice: Number(item.unitPrice) || 0 })) })
  const differs = draft.items.length === 1 ? !charges(draft.items[0], pricing.total) : Math.abs(documentTotal - pricing.total) > 0.005
  const rows = pricing.rows
  return <section className="proposal-doc-section label-pricing" aria-labelledby="label-pricing-title">
    <h3 id="label-pricing-title"><Calculator size={17} aria-hidden="true" />Cálculo pelas horas da OS</h3>
    <p className="payable-hint">As horas são as de <strong>Cobrar</strong>, na janela Não faturado (feche este documento para mudá-las). O valor da hora vem do cadastro da máquina ou do serviço, com o acréscimo da situação. O PDF mostra só o preço.</p>
    <div className="proposal-table-wrap"><table className="proposal-table label-pricing-table"><thead><tr><th>Etapa</th><th>Situação</th><th>Horas</th><th>Valor da hora</th><th>Total</th></tr></thead>
      <tbody>{calc.lines.flatMap((line) => line.parts.map((part, index) => { const row = rows.find((item) => item.code === line.code && item.situation === part.situation); return <tr key={`${line.code}-${part.situation}`}>
        <td>{index === 0 && <><strong>{line.stage}</strong><small>{line.resource !== line.stage ? line.resource : ''}</small></>}</td>
        <td>{chargeSituationNames[part.situation]}{row.percent > 0 && <small>+{percent(row.percent)}</small>}</td>
        <td>{hours(part.hours)}</td>
        <td>{line.rate > 0 ? <>{money(row.rate)}<small>{row.percent > 0 ? `${money(line.rate)} + ${percent(row.percent)}` : rateSources[line.rateSource]}</small></> : <span className="label-pricing-missing"><AlertTriangle size={13} aria-hidden="true" />Sem valor por hora no cadastro</span>}</td>
        <td>{money(row.total)}</td></tr> }))}
        {!calc.lines.length && <tr><td colSpan={5} className="payable-empty">Nenhuma hora a cobrar nesta OS.</td></tr>}</tbody></table></div>
    <dl className="label-pricing-sum">
      <div><dt>Mão de obra</dt><dd>{money(pricing.labor)}</dd></div>
      <div><dt>{calc.materials.length ? <details><summary>Material consumido ({calc.materials.length})</summary><ul>{calc.materials.map((item, index) => <li key={index}>{item.name}: {item.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {item.unit} × {money(item.unitPrice)} = {money(item.total)}</li>)}</ul></details> : 'Material consumido'}</dt><dd>{money(pricing.materials)}</dd></div>
      <div className="label-pricing-cost"><dt>Custo</dt><dd>{money(pricing.cost)}</dd></div>
      <div className="label-pricing-margin"><dt><span id="label-pricing-margin">Lucro bruto</span><span className="label-pricing-options">{calc.margins.map((option) => <button key={option.key} type="button" className="label-pricing-option" aria-pressed={margin === option.margin} title={`Lucro bruto da opção ${option.key} das ofertas`} onClick={() => setMargin(option.margin)}>{option.key} · {percent(option.margin)}</button>)}
        <span className="label-pricing-percent"><input inputMode="decimal" aria-labelledby="label-pricing-margin" value={typed} onChange={(event) => setMargin(parse(event.target.value), event.target.value)} /><span>%</span></span></span></dt><dd>{money(pricing.profit)}</dd></div>
      <div className="label-pricing-total"><dt>Preço calculado</dt><dd>{money(pricing.total)}</dd></div>
    </dl>
    {differs && <p className="label-pricing-differs" role="status">O preço da composição ({money(documentTotal)}) é diferente do calculado ({money(pricing.total)}).{draft.items.length === 1 && <> <button type="button" className="payable-link" onClick={() => setDraft((current) => ({ ...current, items: [priced(current.items[0], pricing.total)] }))}>Usar o preço calculado</button></>}</p>}
  </section>
}
