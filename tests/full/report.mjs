import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

export async function report(directory, started, results) {
  const seconds = Math.round((Date.now() - started) / 1000)
  const counts = Object.fromEntries(['passou', 'falhou', 'bloqueado'].map((status) => [status, results.filter((row) => row.status === status).length]))
  const lines = ['# Regressão completa do Portal GMAC', '',
    `Duração de ${Math.floor(seconds / 60)} min ${seconds % 60} s. Etapas aprovadas: ${counts.passou}. Falhas: ${counts.falhou}. Bloqueadas: ${counts.bloqueado}.`, '']
  for (const row of results) {
    if (!row.log) continue
    const content = await readFile(path.join(directory, row.log), 'utf8')
    const totals = Object.fromEntries([...content.matchAll(/^# (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$/gm)].map((match) => [match[1], Number(match[2])]))
    if ('tests' in totals) {
      row.tests = totals
      lines.push(`- [${row.name}](./${row.log}) — ${totals.pass} de ${totals.tests} testes aprovados.`)
    }
    if (row.status === 'falhou') {
      const exceptions = content.split(/\r?\n/).map((line) => line.trim()).filter((line) =>
        /^(not ok |(?:[\w.]+Error|Error)(?:\s|:)|(?:locator|page|browserType)\.\w+:|AssertionError|ERRO\s)/.test(line))
      row.diagnostics = exceptions.slice(0, 12).map((line) => line.slice(0, 350))
    }
  }
  lines.push('', '## Falhas e bloqueios', '')
  const failures = results.filter((row) => row.status !== 'passou')
  if (!failures.length) lines.push('Todas as etapas passaram.')
  for (const row of failures) {
    lines.push(`- **${row.name}** — ${row.status}. ${row.reason || row.diagnostics?.[0] || ''} ${row.log ? '[Log](./' + row.log + ')' : ''}`)
  }
  lines.push('', '## Todas as etapas', '', '| Etapa | Resultado | Segundos |', '| --- | --- | ---: |')
  for (const row of results) lines.push(`| ${row.log ? '[' + row.name + '](./' + row.log + ')' : row.name} | ${row.status} | ${row.seconds ?? '—'} |`)
  await writeFile(path.join(directory, 'resumo.md'), lines.join('\n') + '\n')
  await writeFile(path.join(directory, 'resultado.json'), JSON.stringify({ startedAt: new Date(started), seconds, counts, results }, null, 2))
  return failures
}
