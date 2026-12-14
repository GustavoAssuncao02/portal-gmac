// "Gerar nova cotação com os dados do sistema" (2026-12-14) may be clicked in Detalhes da oferta: the choice of the number
// ("keep" or "new") waits here until Fazer proposta opens.
let intent = null
export const setQuoteIntent = (offerId, number) => { intent = { offerId, number } }
export const quoteIntentOf = (offerId) => intent?.offerId === offerId ? intent.number : null
export const clearQuoteIntent = () => { intent = null }
