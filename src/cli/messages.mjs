export const usage='Uso: relay <init|validate|status|approve|next|schema|resume|map|plan-prd|plan|run|review> [argomenti] [opzioni]';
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
