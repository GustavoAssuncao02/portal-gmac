import { useEffect, useState } from 'react'
import { Eye, EyeOff, Lock, LockOpen } from 'lucide-react'
import { call } from '../engine/client.js'
import { baseName, Busy, closeDocs, ErrorNote, messageOf, openPdf, pagesLabel, saveFile, ToolHeader, usePersistent } from '../shared.jsx'

// Proteger PDF. A PDF without a password gets one (AES-256), with what the person who opens it may do: print, copy the
// text, change it. A PDF with a password opens with it (asked when the file is chosen) and is downloaded without it.
export default function ProtectTool({ files, onBack, askPassword }) {
  const [doc, setDoc] = usePersistent('pdf.protect.doc', null)
  const [started, setStarted] = usePersistent('pdf.protect.started', false)
  const [password, setPassword] = useState(''), [repeat, setRepeat] = useState(''), [show, setShow] = useState(false)
  const [allow, setAllow] = useState({ print: true, copy: false, edit: false })
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [done, setDone] = useState('')

  useEffect(() => {
    if (started) return
    setStarted(true)
    setBusy('Abrindo o PDF...')
    openPdf(files[0], askPassword).then((opened) => setDoc({ id: opened.id, name: opened.name, pages: opened.info.pages.length, protectedFile: Boolean(opened.password) || opened.info.encrypted, restrictionsOnly: !opened.password && opened.info.encrypted }))
      .catch((caught) => { if (caught.code === 'cancelled') onBack(); else setError(messageOf(caught)) }).finally(() => setBusy(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function protect(event) {
    event.preventDefault()
    if (password.length < 4) { setError('Use uma senha de pelo menos 4 caracteres.'); return }
    if (password !== repeat) { setError('As duas senhas não são iguais.'); return }
    setBusy('Protegendo...'); setError(''); setDone('')
    let copy = null
    try {
      // On a copy: the open document stays without the password (it can be protected again with another one).
      copy = await call('open', [await call('save', [doc.id])])
      const bytes = await call('protect', [copy, { password, allow }])
      const name = `${baseName(doc.name)} (protegido).pdf`
      saveFile(bytes, name)
      setDone(`${name}. Guarde a senha: sem ela o PDF não abre.`)
    } catch (caught) { setError(messageOf(caught)) } finally { closeDocs([copy]); setBusy('') }
  }
  async function unprotect() {
    setBusy('Retirando a senha...'); setError(''); setDone('')
    try {
      const bytes = await call('unprotect', [doc.id])
      const name = `${baseName(doc.name)} (sem senha).pdf`
      saveFile(bytes, name)
      setDone(name)
    } catch (caught) { setError(messageOf(caught)) } finally { setBusy('') }
  }
  function leave() { closeDocs([doc?.id]); onBack() }

  return <section className="pdf-tool pdf-protect">
    <ToolHeader title="Proteger PDF" onBack={leave} note={doc ? `${doc.name} · ${pagesLabel(doc.pages)}` : ''} />
    {busy && <Busy label={busy} />}
    <ErrorNote error={error} onClose={() => setError('')} />
    {done && <p className="pdf-done" role="status">Baixado: {done}</p>}
    {doc && (doc.protectedFile ? <div className="pdf-card">
      <h3><LockOpen size={18} aria-hidden="true" />{doc.restrictionsOnly ? 'Este PDF tem restrições' : 'Este PDF tem senha'}</h3>
      <p>{doc.restrictionsOnly ? 'Ele abre sem senha, mas limita imprimir, copiar ou alterar. Baixe uma cópia sem essas restrições.' : 'A senha informada abriu o arquivo. Baixe uma cópia sem senha: ela abre direto, sem pedir nada.'}</p>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={unprotect}><LockOpen size={16} aria-hidden="true" />Baixar sem senha</button>
    </div> : <form className="pdf-card" onSubmit={protect}>
      <h3><Lock size={18} aria-hidden="true" />Colocar senha</h3>
      <p>Quem abrir o PDF vai precisar desta senha.</p>
      <div className="pdf-password-fields">
        <label>Senha<span className="pdf-password-input"><input type={show ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" autoFocus /><button type="button" className="payable-icon" title={show ? 'Esconder a senha' : 'Mostrar a senha'} aria-label={show ? 'Esconder a senha' : 'Mostrar a senha'} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
        <label>Repita a senha<input type={show ? 'text' : 'password'} value={repeat} onChange={(event) => setRepeat(event.target.value)} autoComplete="new-password" /></label>
      </div>
      <fieldset className="pdf-permissions"><legend>Depois de aberto, quem recebe pode</legend>
        <label className="pdf-check"><input type="checkbox" checked={allow.print} onChange={(event) => setAllow({ ...allow, print: event.target.checked })} />Imprimir</label>
        <label className="pdf-check"><input type="checkbox" checked={allow.copy} onChange={(event) => setAllow({ ...allow, copy: event.target.checked })} />Copiar o texto</label>
        <label className="pdf-check"><input type="checkbox" checked={allow.edit} onChange={(event) => setAllow({ ...allow, edit: event.target.checked })} />Alterar o documento</label>
        <small>Os leitores de PDF respeitam estas permissões; a senha de abertura é a proteção principal.</small>
      </fieldset>
      <button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy) || !password}><Lock size={16} aria-hidden="true" />Proteger e baixar</button>
    </form>)}
  </section>
}
