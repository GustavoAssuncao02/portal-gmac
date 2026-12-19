// Lotes (2026-12-18): the settlements made together get one sequential number (Lote 1, Lote 2...), shown on each account and in
// Tesouraria. Shared by the server and the screens.
export const LOT_NAME_MAX = 80
export const lotOrigins = { batch: 'Baixa em Lote', payables: 'Baixa em massa de Contas a Pagar', receivables: 'Recebimento em massa de Contas a Receber', card: 'Pagamento de fatura', manual: 'Criado pelo usuário' }
export const lotTitle = (lot) => lot ? `Lote ${lot.number}${lot.name ? ` · ${lot.name}` : ''}` : ''
// What the account carries to the screens: enough to show its lot and open it.
export const lotRef = (lot) => lot ? { id: lot.id, number: lot.number, name: lot.name || '' } : null
export const lotLabels = { lot_created: 'Lote criado', lot_added: 'Adicionado ao lote', lot_moved: 'Mudança de lote', lot_removed: 'Saiu do lote', lot_renamed: 'Nome do lote alterado', lot_deleted: 'Lote excluído' }
