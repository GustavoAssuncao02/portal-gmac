import { Component } from 'react'
import { RefreshCw } from 'lucide-react'
import { reportClientError } from './clientLog.js'

// A screen that breaks shows this notice instead of a blank page (2026-12-03). The session stays open: "Recarregar" opens
// the portal again where it was. The error still goes to the system logs.
export default class ScreenErrorBoundary extends Component {
  state = { broken: false }

  static getDerivedStateFromError() { return { broken: true } }

  componentDidCatch(error, info) {
    reportClientError({ kind: 'tela', message: error?.message || String(error), stack: `${error?.stack || ''}\n${info?.componentStack || ''}` })
  }

  render() {
    if (!this.state.broken) return this.props.children
    return <main className="screen-error" role="alert">
      <h1>Esta tela parou de responder</h1>
      <p>Clique em Recarregar para continuar. O que já foi salvo não se perde.</p>
      <button type="button" onClick={() => window.location.reload()}><RefreshCw size={18} aria-hidden="true" />Recarregar</button>
    </main>
  }
}
