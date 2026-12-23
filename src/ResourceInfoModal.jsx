import { ChartColumn } from 'lucide-react'
import RegistryHistoryModal from './RegistryHistoryModal.jsx'
import { CurrentUse, Failure, Insights, People, Ranking, Tile, resourceWords, useAnalysis } from './ResourceAnalysis.jsx'
import { ResourceUses, resourcePaths } from './ResourceUses.jsx'
import { hours, percent, periodTitle, plural, rangeOf, todayIso } from './periodText.js'
import { upper } from './displayCase.js'

// The "i" of Máquinas and Serviços (2026-12-23), as the one of Funcionários: a summary of the current month (use, who uses it
// most, the ranking, when it usually stands still), every use with the period, and the changes of the registration.
function Summary({ kind, reading, onOpenAnalysis }) {
  const { data: report, error, retry } = reading, words = resourceWords[kind]
  if (!report) return error ? <Failure error={error} retry={retry} /> : <p role="status">Carregando o resumo...</p>
  const { totals, ranking } = report
  return <div className="resource-analysis resource-summary">
    <div className="resource-summary-heading"><div><CurrentUse report={report} /><p>{periodTitle('month', report)}</p></div><button type="button" className="admin-tool-button admin-tool-button--primary" onClick={onOpenAnalysis}><ChartColumn size={16} aria-hidden="true" />Abrir painel de análise</button></div>
    <div className="ra-tiles">
      <Tile label="Horas de uso" value={hours(totals.used)}><small>{plural(totals.usedDays, 'dia', 'dias')} com uso</small></Tile>
      <Tile label="Ocupação do expediente" value={percent(totals.occupancy)}><small>{plural(totals.workingDays, 'dia', 'dias')} de expediente</small></Tile>
      <Tile label={words.stopped} value={hours(totals.idle)}><small>{totals.unusedDays ? `${plural(totals.unusedDays, 'dia', 'dias')} sem nenhum uso` : 'Dentro do expediente'}</small></Tile>
      <Tile label="Posição no ranking" value={ranking.own ? `${ranking.own.position}º` : '—'}><small>{ranking.own ? `de ${plural(ranking.total, words.one, words.many)}` : 'Sem uso no período'}</small></Tile>
    </div>
    <div className="ra-pair">
      <section className="ra-card"><header className="ra-card-heading"><h2>Quem mais utiliza</h2></header><People people={report.people} limit={5} /></section>
      <section className="ra-card"><header className="ra-card-heading"><h2>{words.ranking}</h2></header><Ranking report={report} /></section>
    </div>
    <section className="ra-card"><header className="ra-card-heading"><div><h2>Padrões de uso</h2><p>Últimos 90 dias</p></div></header><Insights items={report.patterns.recent.insights} limit={4} /></section>
  </div>
}

export default function ResourceInfoModal({ kind, record, onOpenAnalysis, onSelectOrder, onClose }) {
  const month = rangeOf('month', todayIso())
  const reading = useAnalysis(`${resourcePaths[kind]}/${encodeURIComponent(record.id)}/analysis?start=${month.start}&end=${month.end}`)
  return <RegistryHistoryModal registry={kind === 'machine' ? 'machines' : 'laborServices'} record={record} title={`${kind === 'machine' ? 'Máquina' : 'Serviço'} · ${upper(record.name)}`} historyLast onClose={onClose} tabs={[
    { key: 'summary', label: 'Resumo', scroll: true, render: () => <Summary kind={kind} reading={reading} onOpenAnalysis={onOpenAnalysis} /> },
    { key: 'uses', label: 'Uso', render: () => <ResourceUses kind={kind} resource={record} onSelectOrder={onSelectOrder} /> },
  ]} />
}
