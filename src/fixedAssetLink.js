import { ASSET_PARAMETER } from '../server/fixedAssetRules.js'

// The label of an asset, read by a phone, opens the portal with ?patrimonio=PAT-0001. The number waits in this tab while the
// person signs in, and the address goes back to normal, so reloading the page does not open the asset again.
const KEY = 'gmac-fixed-asset-open'
export function keepAssetLink() {
  const address = new URL(window.location.href), number = address.searchParams.get(ASSET_PARAMETER)
  if (number === null) return
  if (number.trim()) window.sessionStorage.setItem(KEY, number.trim().slice(0, 40))
  address.searchParams.delete(ASSET_PARAMETER)
  window.history.replaceState(window.history.state, '', `${address.pathname}${address.search}${address.hash}`)
}
export const waitingAsset = () => window.sessionStorage.getItem(KEY)
export function takeAsset() {
  const number = waitingAsset()
  window.sessionStorage.removeItem(KEY)
  return number
}
