export const usage='Uso: relay <init|validate|status|approve|next|schema|resume|map|plan-prd|plan|run|review|close|close-prd|stats> [argomenti] [opzioni]';
export const errorText=(message)=>`Errore: ${message}`;
export const mapUsage='Uso: relay map [--budget N] [--provider id] [--source cartella]\n     relay map show <parola>... [--budget N]\n     relay map impact <file>... [--depth N]';
export const unknownProvider=(id,ids)=>`Provider sconosciuto: ${id}. Provider disponibili: ${ids.join(', ')}.`;
export const mapMissing='Mappa assente: esegui prima `relay map`.';
export const mapNoMatches='Nessun file corrisponde. Prova un\'altra parola chiave o un percorso.';
export const mapNoImpact=(depth)=>`Nessun file importa questi file entro la profondità ${depth}.`;
export const mapUnknownFile=(file)=>`Non trovato nella mappa: ${file}`;
export const mapMissingQuery='Manca la parola chiave. Usa: relay map show <parola>... [--budget N]';
export const mapMissingTarget='Manca il file. Usa: relay map impact <file>... [--depth N]';
export const mapBadNumber=(name,value)=>`Valore non valido per ${name}: ${value}`;
export const mapMissingValue=(name)=>`Manca il valore dell\'opzione ${name}.`;
export const mapWritten=(o)=>`Mappa scritta in ${o.outDir}: provider ${o.provider}, ${o.codeFiles} file di codice, ${o.codeLines} righe, indice ${o.tokens} token (livello ${o.level}).`;
export const mapOverBudget=(tokens,budget)=>`ATTENZIONE: l'indice supera il budget: ${tokens} token con un budget di ${budget}.`;
export const planPrdUsage='Uso: relay plan-prd <file>... [--prd <slug>] [--mode interactive|print] [--force]';
export const planUsage='Uso: relay plan <slug> [--brief "<testo>" | --brief-file <file>] [--prd <slug>] [--mode interactive|print] [--replan]';
export const planMissingFiles='Manca il file del PRD. Usa: relay plan-prd <file>...';
export const planFileMissing=(file)=>`File non trovato: ${file}`;
export const planBadSlug=(slug)=>`Slug non valido: ${slug}. Usa lettere minuscole, cifre e trattini.`;
export const planBadMode=(mode)=>`Modalità non valida: ${mode}. Sono ammesse interactive e print.`;
export const planUnchanged='PRD invariato.';
export const planNoPlanner='cloud.plannerCommand non è configurato: uso la modalità print.';
export const planPromptWritten=(file)=>`Prompt scritto in ${file}`;
export const planPrintInstructions=(file,validateCmd,approveCmd)=>[
  planPromptWritten(file),
  '',
  'Per usarlo in OpenCode:',
  '1. Apri una sessione di OpenCode nella cartella principale del progetto.',
  '2. Chiedi di leggere il file indicato sopra e di seguire le sue istruzioni.',
  '3. Al termine esegui: ' + validateCmd,
  '4. Poi esegui: ' + approveCmd,
].join('\n');
export const planSessionFailed=(code)=>`La sessione del planner è terminata con il codice ${code}.`;
export const planMapFailed=(message)=>`Mappa non riuscita: ${message}`;
export const planFeatureExists=(slug)=>`La cartella della feature esiste già: ${slug}. Usa --replan per ripianificare.`;
export const planReplanNeedsDraft=(slug)=>`--replan richiede un PLAN.md in status draft: ${slug}`;
export const planNoApproval=(slug)=>`La feature ${slug} non è in un masterplan approvato e non ha un brief.`;
export const planBriefBoth='Usa --brief oppure --brief-file, non entrambi.';
export const planFeatureRemoved=(slug)=>`La feature ${slug} è stata tolta dal masterplan dopo la sessione.`;
export const planMasterUnreadable=(file,message)=>`Masterplan non leggibile dopo la sessione: ${file}: ${message}`;
export const planApprove=(scope)=>`relay approve ${scope}`;
export const runUsage='Uso: relay run [--feature <slug>] [--max-tasks N] [--watch] [--dry-run]';
export const runQueueEmpty='Coda vuota';
export const runServerDown=(command)=>`Server locale non raggiungibile. Avvialo con: ${command}`;
export const runNoFeature=(slug)=>`Feature non trovata: ${slug}`;
export const runBadMaxTasks=(value)=>`Valore non valido per --max-tasks: ${value}`;
export const runSummary=(value)=>`Riepilogo: ${value.merged} task uniti, ${value.escalated} task escalate, ${value.attempts} tentativi, ${value.seconds}s`;
export const runDryRun=(value)=>[
  `Task scelto: ${value.ref}`,
  `Worktree: ${value.worktree}`,
  'Comandi che relay eseguirebbe:',
  ...value.commands.map((command) => `- ${command}`),
].join('\n');
export const reviewUsage='Uso: relay review [--feature <slug>] [--only cloud|review] [--model <id>] [--max-tasks N] [--dry-run]';
export const reviewBadOnly=(value)=>`Valore non valido per --only: ${value}. Sono ammessi cloud e review.`;
export const reviewDryRun=(value)=>[
  `Task cloud: ${value.cloud.length ? value.cloud.join(', ') : 'nessuno'}`,
  `Lotti di review: ${value.batches.length}`,
  ...value.batches.map((batch)=>`- ${batch.feature}: ${batch.tasks.join(', ')} (${batch.tokens} token)`),
].join('\n');
export const reviewSummary=(value)=>`Riepilogo: ${value.cloud} task cloud, ${value.reviewed} task revisionati, ${value.approved} approvati, ${value.merged} uniti, ${value.attempts} tentativi, ${value.seconds}s`;
export const closeUsage='Uso: relay close <slug> [--approve [--learnings all|none|<n,n,...>]] [--finish] [--dry-run]';
export const closePrdUsage='Uso: relay close-prd <prd> [--dry-run]';
export const closeMissingSlug='Argomento mancante. Usa: relay close <slug>';
export const closeBothFlags='Le opzioni --approve e --finish non si combinano.';
export const closeUnknownFeature=(slug)=>`Feature non trovata: ${slug}`;
export const closeBadPhase=(slug,phase,expected)=>`La feature ${slug} non è in fase ${expected}: stato attuale ${phase||'sconosciuto'}.`;
export const closePrepared=(slug)=>`Chiusura preparata per ${slug}. Prossimo passo: relay close ${slug} --approve`;
export const closeFixTasks=(count)=>`Creati ${count} fix task: la feature torna in esecuzione`;
export const closeConflict=(branch)=>`Conflitto con ${branch}: merge annullato. Risolvilo a mano e rilancia relay close.`;
export const closeAlready=(slug,phase)=>`Chiusura di ${slug} già alla fase ${phase}.`;
export const closeLearningsApplied=(slug,count)=>`Approvata ${slug}: ${count} learnings applicati. Ora esegui il merge:` ;
export const closeMergeCommands=(baseBranch,slug)=>[
  `git checkout ${baseBranch}`,
  `git merge --no-ff feature/${slug}`,
  `relay close ${slug} --finish`,
].join('\n');
export const closeMergeMissing='Il merge non risulta eseguito';
export const closeDone=(slug)=>`Feature chiusa: ${slug}`;
export const closeBadLearnings=(value)=>`Valore non valido per --learnings: ${value}. Usa all, none o una lista di indici.`;
export const closeQuota='Quota cloud finita durante la chiusura.';
export const closePrdMissing='Argomento mancante. Usa: relay close-prd <prd>';
export const closePrdUnknown=(prd)=>`Masterplan non trovato: ${prd}`;
export const closePrdNotReady=(open,folders)=>`PRD non chiudibile. Feature aperte: ${open.length?open.join(', '):'nessuna'}. Cartelle presenti: ${folders.length?folders.join(', '):'nessuna'}.`;
export const closePrdDryRun=(files)=>['Cancellerei:',...files.map((file)=>`- ${file}`),'Poi riscriverei MASTERPLAN.md.'].join('\n');
export const closePrdDone=(prd,count)=>`PRD chiuso: ${prd} (${count} feature chiuse)`;
export const statsUsage='Uso: relay stats [--model <nome>] [--since <data>] [--feature <slug>] [--from <percorso>...] [--baseline <summary.json>] [--json]';
export const statsMissingValue=(name)=>`Manca il valore dell'opzione --${name}.`;
export const statsBadSince=(value)=>`Data non valida per --since: ${value}`;
export const statsBaselineMissing=(file)=>`File non trovato: ${file}`;
export const statsBaselineInvalid='summary.json deve essere una lista di oggetti.';
export const statsBaselineNoModel=(model)=>`Nessun oggetto con name ${model} nel summary.`;
export const statsNoEvents='Nessun evento locale da mostrare.';
const shown=(value)=>value===null||value===undefined?'-':String(value);
export const statsAlarm=(alarm)=>`Allarme ${alarm.name}: valore ${alarm.value}, soglia ${alarm.threshold}`;
export const statsTable=(value)=>{
  const rows=[];
  if(!value.groups.length)rows.push(statsNoEvents);
  for(const group of value.groups)rows.push([
    `Gruppo ${group.key}`,
    `- Task avviati: ${group.started}`,
    `- Pass al primo tentativo: ${shown(group.firstPass)}`,
    `- Pass dopo retry: ${shown(group.retryPass)}`,
    `- Tasso di escalation: ${shown(group.escalationRate)}`,
    `- Tasso di rigetto in review: ${shown(group.rejectionRate)}`,
    `- Mediana dei secondi per task: ${shown(group.medianSeconds)}`,
    `- Mediana dei token al secondo: ${shown(group.medianTokPerS)}`,
    `- Interruzioni per quota: ${group.quotaInterruptions}`,
    `- Token cloud per task approvato: ${shown(group.cloudTokensPerApproved)}`,
  ].join('\n'));
  if(value.baseline)rows.push(`Baseline ${value.baseline.model}: firstPass ${shown(value.baseline.firstPass)}, finalPass ${shown(value.baseline.finalPass)}, toolCall ${shown(value.baseline.toolCall)}, genTps ${shown(value.baseline.genTps)}`);
  if(value.comparison&&value.comparison.delta!==null)rows.push(`Confronto baseline: pass al primo tentativo ${value.comparison.current} vs ${value.comparison.baseline} (Δ ${value.comparison.delta})`);
  if(value.alarm)rows.push(statsAlarm(value.alarm));
  return rows.join('\n');
};
