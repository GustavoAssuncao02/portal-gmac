// Máquinas e serviços de hora homem liberados para um operador (Cadastros › Funcionários, 2026-12-03). Shared by the API and
// the browser. `null`: everything is marked, so nothing is locked and the machines registered later are allowed too. With
// some unmarked, the operator starts work only on the marked ones (the manual entry of the office is never locked).
const ids = (list) => [...new Set((Array.isArray(list) ? list : []).map((id) => String(id ?? '').trim().slice(0, 64)).filter(Boolean))].slice(0, 500)
export function allowedResources(value) {
  let found = value
  if (typeof found === 'string') try { found = JSON.parse(found) } catch { found = null }
  return found && typeof found === 'object' && !Array.isArray(found) ? { machines: ids(found.machines), laborServices: ids(found.laborServices) } : null
}
export const resourceAllowed = (allowed, type, id) => !allowed || (type === 'machine' ? allowed.machines : allowed.laborServices).includes(String(id))
export const notAllowedLabel = (type) => type === 'machine' ? 'Máquina não liberada para você' : 'Serviço não liberado para você'
