import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { maxPurchaseOrders, purchaseOrderMaxLength } from '../server/purchaseOrderNumbers.js'

// "Nº do pedido de compra" of an OS, one field for each number (2026-12-28, server/purchaseOrderNumbers.js): "Adicionar pedido
// de compra" opens another one, with the cursor on it, and the X takes it out. Used by the acceptance of an offer and by Ver
// OS. `required`: at least one number.
export default function PurchaseOrderFields({ values, onChange, required = false }) {
  const list = values.length ? values : [''], [cursor, setCursor] = useState(null)
  const set = (index, value) => onChange(list.map((item, position) => position === index ? value : item))
  const add = () => { setCursor(list.length); onChange([...list, '']) }
  return <div className="purchase-order-fields" role="group" aria-label="Pedidos de compra">
    {list.map((value, index) => <div className="purchase-order-row" key={index}>
      <label>{index === 0 && 'Nº do pedido de compra'}<input value={value} maxLength={purchaseOrderMaxLength} aria-label={index ? `Nº do pedido de compra ${index + 1}` : undefined} onChange={(event) => set(index, event.target.value)} placeholder="Número enviado pelo cliente" required={required && index === 0 && !list.some((item) => item.trim())} autoFocus={index === cursor} /></label>
      {list.length > 1 && <button className="purchase-order-remove" type="button" onClick={() => { setCursor(null); onChange(list.filter((_, position) => position !== index)) }} aria-label={`Remover pedido de compra ${index + 1}`} title="Remover pedido de compra"><X size={15} aria-hidden="true" /></button>}
    </div>)}
    {list.length < maxPurchaseOrders && <button className="purchase-order-add" type="button" onClick={add}><Plus size={14} aria-hidden="true" />Adicionar pedido de compra</button>}
  </div>
}
