import { useEffect, useRef, useState } from 'react'
import { menuOrder } from '../server/menuOrder.js'
import { payableRequest } from './payablesApi.js'

// A ordem do menu lateral of the account (Configurações › Menu lateral, 2026-12-04): read from this computer at once, so
// the menu never shows the old order first, then from the server. A change shows at once and is saved; a failure puts
// back the order last saved.
const cacheKey = (id) => `gmac-menu-order-${id}`
const cached = (id) => { try { return menuOrder(JSON.parse(localStorage.getItem(cacheKey(id)) || 'null')) } catch { return menuOrder(null) } }
const remember = (id, order) => { try { localStorage.setItem(cacheKey(id), JSON.stringify(order)) } catch { /* the server keeps it */ } }
const idle = { busy: false, error: '', message: '' }

export function useMenuOrder(user, restoring) {
  const id = restoring ? null : user?.id ?? null
  const [order, setOrder] = useState(() => id == null ? menuOrder(null) : cached(id))
  const [state, setState] = useState(idle)
  const saved = useRef(order), last = useRef(0), identity = useRef(id)
  identity.current = id
  useEffect(() => {
    const start = id == null ? menuOrder(null) : cached(id)
    setOrder(start); saved.current = start; setState(idle)
    if (id == null) return undefined
    let active = true
    const since = last.current
    payableRequest('/account/menu-order').then((data) => {
      // A change made meanwhile wins: its answer brings the saved order.
      if (!active || last.current !== since) return
      saved.current = menuOrder(data.order); setOrder(saved.current); remember(id, saved.current)
    }).catch(() => { /* the order of this computer stays */ })
    return () => { active = false }
  }, [id])
  async function change(next) {
    if (id == null) return
    const request = ++last.current
    setOrder(menuOrder(next)); setState({ busy: true, error: '', message: '' })
    try {
      const data = await payableRequest('/account/menu-order', 'PUT', next)
      if (identity.current !== id) return
      saved.current = menuOrder(data.order); remember(id, saved.current)
      if (request === last.current) { setOrder(saved.current); setState({ busy: false, error: '', message: 'Ordem do menu salva.' }) }
    } catch (caught) {
      if (identity.current !== id || request !== last.current) return
      setOrder(saved.current); setState({ busy: false, error: caught.message, message: '' })
    }
  }
  return { order, change, ...state }
}
