import { TriangleAlert } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { money, dateLabel } from './payablesApi.js'
import { classificationLabel } from '../server/accountPlanRules.js'

// "Tem certeza que deseja fazer essas alterações?" before saving an installment plan whose values changed (src/planChanges.js):
// the new total, the new value of each classification and the installments changed, so nothing changes by mistake.
const LISTED = 10
const difference = (before, after) => `${after > before ? '+' : '−'} ${money(Math.abs(after - before))}`

export default function PlanChangesConfirm({ changes, classifications = [], paidKept = false, onClose, onConfirm }) {
  const name = (id) => classificationLabel(classifications.find((item) => item.id === id)) || 'Classificação'
  const listed = changes.installments.slice(0, LISTED), more = changes.installments.length - listed.length
  return <PayableModal title="Confirmar alterações no parcelamento" onClose={onClose} footer={<><button className="admin-tool-button" type="button" onClick={onClose}>Voltar e revisar</button><button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onConfirm}>Confirmar alterações</button></>}>
    <div className="plan-changes">
      <p className="plan-changes-question"><TriangleAlert size={18} aria-hidden="true" />Tem certeza que deseja fazer estas alterações?</p>
      {changes.total && <section><h3>Valor total do parcelamento</h3><ul><li><span>{money(changes.total.before)} → <strong>{money(changes.total.after)}</strong></span><small>{difference(changes.total.before, changes.total.after)}</small></li></ul></section>}
      {changes.classifications.length > 0 && <section><h3>Valor das classificações</h3><ul>{changes.classifications.map((part) => <li key={part.classificationId}>
        <span className="plan-changes-name">{name(part.classificationId)}</span>
        <span>{part.before === null ? 'nova' : money(part.before)} → <strong>{part.after === null ? 'removida' : money(part.after)}</strong></span>
      </li>)}</ul></section>}
      {changes.count && <section><h3>Quantidade de parcelas</h3><ul><li><span>{changes.count.before} → <strong>{changes.count.after}</strong></span></li></ul></section>}
      {listed.length > 0 && <section><h3>Parcelas alteradas</h3><ul>{listed.map((item, index) => <li key={index}>
        <span className="plan-changes-name">Parcela {item.label}</span>
        {item.added ? <span>nova: <strong>{money(item.after.valueCents)}</strong>, vence em {dateLabel(item.after.dueDate)}</span>
          : item.removed ? <span>será excluída ({money(item.before.valueCents)}, vencimento {dateLabel(item.before.dueDate)})</span>
          : <span className="plan-changes-values">{item.value && <span>valor {money(item.before.valueCents)} → <strong>{money(item.after.valueCents)}</strong></span>}{item.date && <span>vencimento {dateLabel(item.before.dueDate)} → <strong>{dateLabel(item.after.dueDate)}</strong></span>}</span>}
      </li>)}</ul>{more > 0 && <p className="payable-hint">e mais {more} {more === 1 ? 'parcela alterada' : 'parcelas alteradas'}.</p>}</section>}
      {paidKept && <p className="payable-hint">As parcelas já pagas continuam como estão.</p>}
    </div>
  </PayableModal>
}
