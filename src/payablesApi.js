import { readBody } from './responseBody.js'

export const money = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const decimal = (cents) => (Number(cents || 0) / 100).toFixed(2)
export const dateLabel = (value) => value ? value.split('-').reverse().join('/') : ''
export async function payableRequest(route, method = 'GET', body) {
  const response = await fetch(`/api${route}`, { method, headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const result = await readBody(response, method)
  // `data`: what the server sent with the refusal (the accounts of a possible duplicate, for example).
  if (!response.ok) throw Object.assign(new Error(result.message || 'Não foi possível concluir a operação.'), { status: response.status, data: result })
  return result
}

// Cache "mostra o que já tinha, confirma no servidor" (stale-while-revalidate) para dados de referência que mudam pouco
// (bancos, setores, máquinas, serviços). Entrega na hora o último valor guardado neste aparelho (localStorage) para a
// tela abrir sem espera e, em paralelo, busca no servidor e substitui. A rede sempre roda, então nada fica velho de
// verdade: o valor guardado só acelera a primeira pintura. `onValue` pode ser chamado duas vezes (cache e depois servidor).
export function cachedResource(route, onValue) {
  const key = `gmac-cache:${route}`
  let hadCache = false
  try { const raw = localStorage.getItem(key); if (raw) { onValue(JSON.parse(raw)); hadCache = true } } catch { /* sem cache utilizável */ }
  return payableRequest(route).then((data) => {
    try { localStorage.setItem(key, JSON.stringify(data)) } catch { /* cota cheia ou indisponível: segue sem guardar */ }
    onValue(data)
    return data
  }).catch((error) => { if (!hadCache) throw error /* já mostramos o cache: não quebra a tela por uma falha de rede */ })
}
export async function uploadPayableFiles(files, accountId) {
  const ids = []
  for (const file of files) {
    const response = await fetch(`/api/payables/${accountId ? `${accountId}/files` : 'uploads'}?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}`, { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/octet-stream' }, body: file })
    const result = await readBody(response, 'POST')
    if (!response.ok) throw new Error(result.message || 'Falha ao enviar arquivo.')
    ids.push(result.item.id)
  }
  return ids
}
export async function downloadPayables(body) {
  const response = await fetch('/api/payables/export', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error((await response.json()).message || 'Falha ao exportar.')
  downloadBlob(await response.blob(), `gmac-${body.id || `contas-a-pagar${body.variant === 'summary' ? '-resumo' : ''}`}.${body.format}`)
}
// The name the server gives to the file (for example "Etiqueta-5319.pdf"), when it sends one.
export function fileNameOf(response) {
  const header = response.headers.get('Content-Disposition') || ''
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) { try { return decodeURIComponent(encoded.trim()) } catch { /* nome malformado: usa o padrão */ } }
  return header.match(/filename="?([^";]+)"?/i)?.[1]?.trim() || ''
}
export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
// Why a file did not open: the server's reason (a document no longer on the server, for example) instead of a generic text.
export async function fileError(response, action = 'baixar') {
  if (response.status === 401) return new Error(`Sua sessão expirou. Entre novamente para ${action} o arquivo.`)
  const result = await response.json().catch(() => ({}))
  return new Error(response.status === 404 && result.message ? result.message : `Não foi possível ${action} o arquivo.`)
}
export async function downloadPayableFile(accountId, file) {
  const response = await fetch(`/api/payables/${accountId}/files/${file.id}`, { headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}` } })
  if (!response.ok) throw await fileError(response)
  downloadBlob(await response.blob(), file.name)
}
const authHeader = () => ({ Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}` })
// Generic file helpers used by Contas a Receber (base is "/receivables").
export async function uploadFiles(base, files, accountId) {
  const ids = []
  for (const file of files) {
    const response = await fetch(`/api${base}/${accountId ? `${accountId}/files` : 'uploads'}?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/octet-stream' }, body: file })
    const result = await readBody(response, 'POST')
    if (!response.ok) throw new Error(result.message || 'Falha ao enviar arquivo.')
    ids.push(result.item.id)
  }
  return ids
}
// `token` is the operator session; without it, the administrator session is used.
export async function downloadFile(url, name, token) {
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : authHeader() })
  if (!response.ok) throw await fileError(response)
  downloadBlob(await response.blob(), fileNameOf(response) || name)
}
