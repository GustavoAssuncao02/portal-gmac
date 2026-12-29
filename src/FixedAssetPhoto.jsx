import { useEffect, useState } from 'react'
import { CategorySymbol } from './MaterialAppearance.jsx'
import { fileError, payableRequest } from './payablesApi.js'
import { readBody } from './responseBody.js'

// Patrimônio: the photos. The small ones of the rows on the screen come together in one answer and are kept in this tab (a
// photo never changes: a new one has another id); the large one is read when the asset is opened.
const headers = () => ({ Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}` })
const minis = new Map()
export function useMiniPhotos(ids) {
  const [, redraw] = useState(0), wanted = [...new Set(ids.filter(Boolean))], key = wanted.join(',')
  useEffect(() => {
    const missing = wanted.filter((id) => !minis.has(id))
    if (!missing.length) return undefined
    let open = true
    payableRequest(`/fixed-assets/photos?ids=${missing.join(',')}`).then(({ items }) => { for (const [id, url] of Object.entries(items)) minis.set(id, url); if (open) redraw((count) => count + 1) }).catch(() => {})
    return () => { open = false }
  }, [key])
  return (id) => minis.get(id) || null
}
export function usePhoto(id) {
  const [url, setUrl] = useState(''), [error, setError] = useState('')
  useEffect(() => {
    setUrl(''); setError('')
    if (!id) return undefined
    let created = '', open = true
    fetch(`/api/fixed-assets/photos/${id}`, { headers: headers() }).then(async (response) => {
      if (!response.ok) throw await fileError(response, 'abrir')
      const blob = await response.blob()
      if (!open) return
      created = URL.createObjectURL(blob); setUrl(created)
    }).catch((caught) => { if (open) setError(caught.message) })
    return () => { open = false; if (created) URL.revokeObjectURL(created) }
  }, [id])
  return [url, error]
}

// The photo, or the icon of the category.
export const AssetVisual = ({ url, icon, name, size = 22, className = '' }) => <span className={`asset-visual ${className}`.trim()}>{url ? <img src={url} alt={`Foto de ${name}`} /> : <CategorySymbol icon={icon} size={size} />}</span>

// A photo of a phone has several MB: what travels is at most 1600 pixels wide. What the browser cannot open goes as it is and
// the server says whether it can be used.
const LARGEST = 1600
export async function reducePhoto(file) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, LARGEST / Math.max(image.naturalWidth, image.naturalHeight))
    if (scale === 1 && file.size < 1024 * 1024) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale)
    const context = canvas.getContext('2d')
    // A picture without background does not turn black.
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.86))
  } catch { return file } finally { URL.revokeObjectURL(url) }
}
export async function uploadAssetFile(file, kind = 'file') {
  const body = kind === 'photo' ? await reducePhoto(file) : file
  const response = await fetch(`/api/fixed-assets/uploads?kind=${kind}&name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(body.type || 'application/octet-stream')}`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/octet-stream' }, body })
  const result = await readBody(response, 'POST')
  if (!response.ok) throw new Error(result.message || 'Não foi possível enviar o arquivo.')
  return result.item
}
