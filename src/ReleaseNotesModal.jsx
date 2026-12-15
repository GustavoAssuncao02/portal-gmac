import { PayableModal } from './PayableModal.jsx'
import { currentVersion } from './releaseNotes.js'
import { useReleaseNotes } from './useReleaseNotes.js'
import { releaseNoteGroups } from '../server/releaseNoteGroups.js'
import './payables.css'

const formatDate = (date) => date.split('-').reverse().join('/')

// The notes of one version: a plain list, or the groups (title and its items) when the items are marked with "•".
export function ReleaseNoteList({ notes }) {
  const groups = releaseNoteGroups(notes)
  if (!groups.some((group) => group.title)) return <ul>{(groups[0]?.items || []).map((note, index) => <li key={index}>{note}</li>)}</ul>
  return <div className="release-notes-groups">{groups.map((group, index) => <section className="release-notes-group" key={index}>
    {group.title && <h4>{group.title}</h4>}
    {group.items.length > 0 && <ul>{group.items.map((note, item) => <li key={item}>{note}</li>)}</ul>}
  </section>)}</div>
}

export default function ReleaseNotesModal({ onClose }) {
  const releaseNotes = useReleaseNotes()
  return <PayableModal title="Notas de atualização" className="release-notes-modal" onClose={onClose} footer={<button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onClose}>Fechar</button>}>
    <ol className="release-notes">{releaseNotes.map(({ version, date, notes }) => <li key={version}>
      <header><h3>Versão {version}</h3><time dateTime={date}>{formatDate(date)}</time>{version === currentVersion && <span className="release-notes-current">Atual</span>}</header>
      <ReleaseNoteList notes={notes} />
    </li>)}</ol>
  </PayableModal>
}
