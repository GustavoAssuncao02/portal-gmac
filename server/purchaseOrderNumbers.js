// The client may send more than one purchase order for the same job (2026-12-28). They stay together in the one field that
// already existed, `purchaseOrderNumber`, joined by ", " as the names of the requesters are: the panels, the tablet, the search,
// the filters and the exports show every number without knowing how many there are. The comma is what separates two numbers, so
// "4500, 4501" typed in one field is two purchase orders. Shared by the server and the screens (no Node imports here).
export const maxPurchaseOrders = 10
export const purchaseOrderMaxLength = 80
const separator = ', '

// The numbers of a list of fields or of the text saved: no blanks and none repeated.
export function purchaseOrderNumbers(value) {
  const numbers = (Array.isArray(value) ? value : [value]).flatMap((item) => String(item ?? '').split(/[,;\n]/)).map((item) => item.trim().slice(0, purchaseOrderMaxLength)).filter(Boolean)
  return numbers.filter((number, index) => numbers.findIndex((other) => other.toLowerCase() === number.toLowerCase()) === index)
}

// The text that is saved.
export const purchaseOrderText = (value) => purchaseOrderNumbers(value).join(separator)

// What arrives at the server, ready to be saved: the same text, refused when there are too many.
export function receivedPurchaseOrders(value) {
  const numbers = purchaseOrderNumbers(value)
  if (numbers.length > maxPurchaseOrders) throw Object.assign(new Error(`Informe no máximo ${maxPurchaseOrders} pedidos de compra.`), { status: 400 })
  return numbers.join(separator)
}

export const purchaseOrderLabel = (value) => purchaseOrderNumbers(value).length > 1 ? 'Nº dos pedidos de compra' : 'Nº do pedido de compra'
