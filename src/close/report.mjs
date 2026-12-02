const esito = (status) => (status === 'green' ? 'verde' : status === 'red' ? 'rosso' : 'saltato');

// REQ-CLS-060: le otto sezioni dell'appendice B.5 in ordine.
export function renderDodReport({ slug, date, branch, commit, gate, criteria, review, numbers, learnings, diffStat, warning }) {
  const minor = (review?.issues ?? []).filter((issue) => issue.severity === 'minor');
  const rows = [
    `# Report sulla definizione di completato: ${slug}`,
    '',
    `Data: ${date}. Branch: ${branch}. Commit: ${commit}.`,
    '',
    '## Gate finali',
    '| Controllo | Esito | Durata |',
    '|---|---|---|',
    ...(gate ?? []).map((row) => `| ${row.name} | ${esito(row.status)} | ${row.seconds}s |`),
    '',
    '## Criteri di accettazione',
    '| Id | Testo | Verifica | File di test | Esito |',
    '|---|---|---|---|---|',
    ...(criteria ?? []).map((row) => `| ${row.id} | ${row.text} | ${row.verify} | ${row.files.join(', ') || '-'} | ${row.esito} |`),
    '',
    '## Controlli manuali',
    ...(manualOf(criteria).length
      ? manualOf(criteria).map((row) => `- [ ] ${row.id}: ${row.text}`)
      : ['- nessuno']),
    '',
    '## Review finale',
    `Verdetto: ${review?.verdict ?? 'necessario'}. Problemi minori: ${minor.length}.`,
    ...minor.map((issue) => `- ${issue.file ?? '-'}: ${issue.problem ?? ''}`),
    '',
    '## Numeri',
    `Task: ${numbers?.tasks ?? 0}. Escalation: ${numbers?.escalation ?? 0}. Fix task: ${numbers?.fixes ?? 0}. Tentativi: ${numbers?.attempts ?? 0}.`,
    '',
    '## Learnings proposti',
    ...(warning ? [`> Avviso: ${warning}`, ''] : []),
    ...(learnings?.length
      ? learnings.map((item, index) => `${index + 1}. [${item.destination}] ${item.text}`)
      : ['- nessuno']),
    '',
    '## Differenze',
    diffStat?.trim() || '(nessuna differenza)',
    '',
  ];
  return rows.join('\n');
}

function manualOf(criteria) {
  return (criteria ?? []).filter((row) => row.verify === 'manual');
}
