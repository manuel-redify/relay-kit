// REQ-UX-040: la riga Uso indica che relay senza argomenti esegue relay status.
export const usage='Uso: relay <init|validate|status|approve|next|schema|resume|map|plan-prd|plan|run|review|close|close-prd|stats> [argomenti] [opzioni] — relay senza argomenti esegue relay status';
export const helpSections=[
  '1. Preparazione: init, plan-prd, plan, approve, map',
  '2. Esecuzione: run, review, resume',
  '3. Chiusura: close, close-prd',
  '4. Ispezione: status, next, validate, stats, schema',
].join('\n');
export const helpText=`${usage}\n\n${helpSections}`;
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
export const runUsage='Uso: relay run [--feature <slug>] [--max-tasks N] [--watch] [--dry-run] [--mode interactive]';
export const runQueueEmpty='Coda vuota';
export const runServerDown=(baseUrl,command)=>`Server locale non raggiungibile su ${baseUrl}. Avvialo con: ${command}`;
export const runServerDownNoExe=(baseUrl)=>`Server locale non raggiungibile su ${baseUrl}. Avvialo manualmente oppure imposta local.server.exe e local.server.autostart in .relay/config.json`;
export const runNoFeature=(slug)=>`Feature non trovata: ${slug}`;
export const runBadMaxTasks=(value)=>`Valore non valido per --max-tasks: ${value}`;
export const runSummary=(value)=>`Riepilogo: ${value.merged} task uniti, ${value.escalated} task escalate, ${value.attempts} tentativi, ${value.seconds}s`;
export const runDryRun=(value)=>[
  `Task scelto: ${value.ref}`,
  `Worktree: ${value.worktree}`,
  'Comandi che relay eseguirebbe:',
  ...value.commands.map((command) => `- ${command}`),
].join('\n');
export const reviewUsage='Uso: relay review [--feature <slug>] [--only cloud|review] [--model <id>] [--max-tasks N] [--dry-run] [--mode interactive]';
export const reviewBadOnly=(value)=>`Valore non valido per --only: ${value}. Sono ammessi cloud e review.`;
// REQ-RUN-047/REQ-REV-032: per run e review l'unica modalità è interactive.
export const runBadMode=(value)=>`Valore non valido per --mode: ${value}. Per run e review è ammesso solo interactive.`;
export const reviewDryRun=(value)=>[
  `Task cloud: ${value.cloud.length ? value.cloud.join(', ') : 'nessuno'}`,
  `Lotti di review: ${value.batches.length}`,
  ...value.batches.map((batch)=>`- ${batch.feature}: ${batch.tasks.join(', ')} (${batch.tokens} token)`),
].join('\n');
export const reviewSummary=(value)=>`Riepilogo: ${value.cloud} task cloud, ${value.reviewed} task revisionati, ${value.approved} approvati, ${value.merged} uniti, ${value.fixes} fix creati, ${value.attempts} tentativi, ${value.seconds}s`;

// --- REQ-REV-034: notifica dei fix task creati dal verdetto ---
export const reviewChanges=(ref,blocking,fixes)=>`Review di ${ref}: ${blocking} problemi bloccanti, ${fixes} fix task creati`;

// --- REQ-REV-033: intervento umano richiesto a fine passaggio cloud ---
export const interventionHeader='Intervento richiesto:';
export const interventionLine=(row)=>`- ${row.ref} — ${row.reason} (vedi ${row.log}${row.gates?`, ${row.gates}`:''})`;

// --- REQ-RUN-047/REQ-REV-032: intestazioni in modalità interactive ---
export const attemptHeader=(ref,attempt,executor)=>`[relay] ${ref} — tentativo ${attempt} (${executor})`;
export const gateHeader=(name)=>`[relay] gate ${name}`;
export const reviewHeader=(refs)=>`[relay] review di ${refs}`;

// --- REQ-UX-050..053: fasi dell'avanzamento live e passi dell'esito ---
export const phasePi='Pi in esecuzione';
export const phaseCloud='opencode in esecuzione';
export const phaseGate=(name)=>`gate: ${name}`;
export const phaseMerge='merge in corso';
export const phaseIntegration='gate di integrazione';
export const phaseReviewBatch=(refs)=>`review batch ${refs}`;
export const stepPi=(seconds)=>`Pi ${seconds}s`;
export const stepCloud=(seconds)=>`Cloud ${seconds}s`;
export const stepMerge='merge';
export const stepIntegration='integrazione';
export const stepRetry=(attempt,max)=>`retry ${attempt}/${max}`;
// REQ-UX-051: nota della riga di esito quando il tentativo è interrotto.
export const attemptInterrupted='interrotto';

// --- REQ-ALG-059: causa dell'ultimo tentativo in LOG.md ---
export const failCause=(cause)=>{
  const text=String(cause??'errore sconosciuto');
  if(text.startsWith('gate:'))return `gate ${text.slice(5)} rosso`;
  if(text==='merge_conflict')return 'conflitto di merge';
  if(text==='integration_gate')return 'gate di integrazione rosso';
  return text;
};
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

// --- M8: messaggi dei moduli core, integrations e map (REQ-NFR-005) ---
export const frontmatterMissing=(file)=>`Frontmatter YAML mancante: ${file}`;
export const frontmatterInvalid=(file,message)=>`YAML non valido in ${file}: ${message}`;
export const invalidConfig=(file,message)=>`Configurazione JSON non valida: ${file}: ${message}`;
export const rootNotFound='Cartella principale non trovata: esegui relay init.';
export const lockBusy=(name)=>`Blocco occupato: ${name}`;
export const unknownPlaceholder=(key)=>`Segnaposto sconosciuto nel modello: {{${key}}}`;
export const roleMissing=(role)=>`File di ruolo non trovato: roles/${role}.md`;
export const initNotGit='La cartella non è un repository git con almeno un commit.';
export const plannerStartFailed=(message)=>`Avvio del planner non riuscito: ${message}`;
export const unknownCommand='Comando sconosciuto.';
// REQ-UX-041: suggerimento Levenshtein su stderr prima dell'uscita con codice 2.
export const unknownCommandSuggest=(input,suggestion)=>`Comando sconosciuto "${input}". Forse intendevi: relay ${suggestion}?`;
export const invalidPackageJson=(root,message)=>`package.json non valido in ${root}: ${message}`;
export const gitCommitFailed=(output)=>`Commit non riuscito: ${output}`;
export const gitBranchFailed=(output)=>`Branch della feature non creato: ${output}`;
export const gitIntegrationWorktreeFailed=(output)=>`Worktree di integrazione non creato: ${output}`;
export const gitTaskWorktreeFailed=(output)=>`Worktree del task non creato: ${output}`;
export const gitMergeFailed=(output)=>`Merge non riuscito: ${output}`;
export const installFailed=(manager,code)=>`${manager} install è terminato con il codice ${code}`;
export const agentsTruncated=(limit)=>`AGENTS.md oltre ${limit} token: testo troncato.`;
export const gitNotStarted=(message)=>`Git non avviato: ${message}`;
export const gitFailed=(args,output)=>`Git non riuscito (git ${args}): ${output}`;
export const unknownConfigKey=(key,file)=>`Chiave sconosciuta ${key} in ${file}`;
export const gitNotFound=(message)=>`Git non trovato: installa git 2.30 o superiore. ${message}`;
export const gitMissing='Git non trovato: installa git 2.30 o superiore e rilancia il comando.';
export const gitTooOld=(version)=>`Git troppo vecchio: serve la versione 2.30 o superiore. Trovata: ${version}`;
export const gitNotARepo='La cartella non è un repository git: esegui git init e relay init.';
export const gitDetachedHead='Testa staccata: passa al ramo principale prima di eseguire relay run.';
export const commandFailed=(manager,message)=>`${manager} non riuscito: ${message}`;
export const opencodeMissing=(command,code)=>`OpenCode non trovato: installa opencode o imposta cloud.opencodeCommand. "${command} --version" ha terminato con il codice ${code ?? 'nullo'}.`;
export const opencodeStartFailed=(message)=>`OpenCode non avviato: ${message}`;
export const badModelReference=(model)=>`Riferimento modello non valido: "${model}". Usa il formato <provider>/<model> (esempio: opencode/mimo-v2.6-flash-free): l'elenco è in "opencode models".`;
export const serverStartFailed=(message,command)=>`Avvio del server non riuscito: ${message}. Comando: ${command}`;
export const serverStoppedEarly=(code,command)=>`Il server si è fermato subito dopo l'avvio (codice ${code}). Comando: ${command}`;
export const serverNotReady=(seconds,command)=>`Il server non è pronto entro ${seconds}s. Comando: ${command}`;
export const serverNoModels='Il server non elenca modelli: imposta local.modelId in .relay/config.json.';
export const serverNoExe='local.server.exe mancante in .relay/config.json: impostalo per usare local.server.autostart';

// --- M8: motivi di eseguibilità e azioni richieste (REQ-NFR-005, REQ-NXT-002) ---
export const reasonNotExecutable='stato non eseguibile';
export const reasonNotCloud='stato o executor non cloud';
export const reasonNotLocal='executor non locale';
export const reasonNeedsHuman='richiede intervento umano';
export const reasonDepsUnsatisfied='dipendenze non soddisfatte';
export const reasonPlanNotApproved='piano non approvato';
export const reasonBacklogFull='backlog pieno';
export const reasonQueueEmpty='coda vuota';
export const reasonNoCondition='nessuna condizione soddisfatta';
export const actionFixValidation='Correggi gli errori di validazione';
export const actionApproveMaster='Approva il masterplan';
export const actionApprovePlan='Approva il piano';
export const actionResumeTask='Intervieni sul task';
export const actionCloseFeature='Chiudi la feature';
export const actionReadReport='Leggi il report e approva i learnings';
export const actionFinishMerge='Fai il merge e termina la chiusura';
export const actionBacklogFull='Backlog di review pieno';
export const actionRunCloud='Esegui il passaggio cloud';
export const actionRunLocal='Esegui il ciclo locale';
export const actionWaitCloud='In attesa del passaggio cloud';
export const actionPlanFeature='Pianifica la feature';
export const actionClosePrd='Chiudi il PRD';
export const actionNone='Nessuna azione richiesta';

// --- M8: messaggi del validatore (REQ-NFR-005, REQ-VAL-002) ---
export const validatorMessages = {
  testCmdMissing: 'test_cmd obbligatorio',
  testCmdChars: 'test_cmd contiene caratteri non ammessi',
  testCmdDenied: 'test_cmd contiene una parola non ammessa',
  testCmdPrefix: 'test_cmd non inizia con un prefisso ammesso',
  unknownKey: (key) => `chiave sconosciuta: ${key}`,
  invalidJson: (message) => `JSON non valido: ${message}`,
  invalidYaml: (message) => `YAML non valido: ${message}`,
  badPrdSlug: 'prd deve essere uno slug',
  masterplanIncomplete: 'masterplan incompleto',
  featureSlugIssue: (slug) => `slug feature duplicato o mancante: ${slug}`,
  unknownFeatureDep: (slug) => `dipendenza feature inesistente: ${slug}`,
  featureCycle: 'ciclo nelle dipendenze delle feature',
  planFolderMismatch: 'feature non coincide con la cartella',
  planIncomplete: 'piano incompleto',
  duplicateAc: (id) => `criterio duplicato: ${id}`,
  invalidAc: (id) => `criterio non valido: ${id}`,
  fileNameMismatch: 'id nel nome non coincide con il frontmatter',
  duplicateTaskId: 'id task duplicato',
  taskFolderMismatch: 'feature non coincide',
  invalidTaskFields: 'campi task obbligatori non validi',
  filesRequired: 'files obbligatorio',
  relativePathRequired: 'percorso file non relativo',
  tooManyLocalFiles: 'troppi file per task locale',
  localTaskTooLong: 'task locale oltre il limite di token',
  cloudTaskTooLong: 'task cloud oltre il limite di token',
  sectionMissing: 'sezione obbligatoria mancante',
  sectionEmpty: 'sezione obbligatoria vuota',
  objectiveTooLong: 'Obiettivo oltre 300 caratteri',
  runningNeedsLease: 'running richiede lease',
  leaseOnNotRunning: 'lease presente su task non running',
  needsUpdateRestore: 'needs_update richiede restore_status',
  fixReviewNeedsOrigin: 'fix review richiede origin',
  unknownTaskDep: 'dipendenza task inesistente',
  taskCycle: 'ciclo nelle dipendenze dei task',
  acNotCovered: (id) => `criterio ${id} non coperto`,
  planTaskSectionMissing: 'sezione ## Task mancante: esegui `relay status` per generarla',
  planTaskTableStale: (missing, extra) => `tabella ## Task desincronizzata (mancanti: ${missing.join(', ') || '-'}, superflue: ${extra.join(', ') || '-'}): esegui \`relay status\``,
  multipleActive: 'più di una feature attiva',
};

// --- M8: errori dei JSON dei modelli (REQ-NFR-005, REQ-FMT-021/022) ---
export const jsonMissing='Nessun oggetto JSON nella risposta';
export const jsonInvalid=(message)=>`JSON non valido: ${message}`;
export const verdictNotObject='il verdetto deve essere un oggetto';
export const verdictTasksRequired='tasks deve essere una lista non vuota';
export const verdictLabelMissing='(riferimento mancante)';
export const verdictItemErrors = {
  refMissing: (label) => `${label}: ref mancante`,
  verdictInvalid: (label) => `${label}: verdict non valido`,
  issuesList: (label) => `${label}: issues deve essere una lista`,
  changesNeedsIssue: (label) => `${label}: changes richiede almeno un problema`,
  severityInvalid: (label) => `${label}: severity non valida`,
  impactedList: (label) => `${label}: impacted deve essere una lista`,
  learningsList: (label) => `${label}: learnings deve essere una lista`,
};
export const finalVerdictNotObject='Il verdetto deve essere un oggetto';
export const finalVerdictErrors = {
  verdictInvalid: 'verdict non valido',
  issuesList: 'issues deve essere una lista',
  changesNeedsIssue: 'changes richiede almeno un problema',
  severityInvalid: 'severity non valida',
  testQualityList: 'test_quality deve essere una lista',
  learningsList: 'learnings deve essere una lista',
};
export const finalVerdictInvalid=(error)=>`Verdetto finale non valido: ${error}`;
export const distillNotObject='Il risultato deve essere un oggetto';
export const distillItemsList='items deve essere una lista';
export const distillItemsRange=(count)=>`items deve avere da 3 a 10 voci: ${count}`;
export const distillItemNoText='voce senza text';
export const distillDestinationInvalid=(value)=>`destination non valida: ${value}`;
export const distillInvalid=(error)=>`Distillazione non valida dopo due tentativi: lista vuota. ${error}`;

// --- M8: canali di notifica (REQ-NTF-002/007, REQ-NFR-005) ---
export const consolePrefix=(text)=>`[relay] ${text}`;
export function notifyCatalog(){
  return {
    masterplan_approval: ['Masterplan da approvare', 'relay approve'],
    plan_approval: ['Piano da approvare', 'relay approve'],
    backlog_full: ['Backlog di review pieno', 'relay review'],
    waiting_cloud: ['In attesa del passaggio cloud', 'relay review'],
    task_escalated: ['Task passato al cloud', 'relay review'],
    needs_human: ['Task che richiede il tuo intervento', 'relay resume'],
    quota_exhausted: ['Quota cloud finita. Lavoro salvato', 'relay review'],
    server_down: ['Server locale non raggiungibile', ''],
    review_parse_error: ['Verdetto non valido. Task invariati', 'relay review'],
    review_changes: ['Problemi bloccanti in review', 'relay review'],
    feature_ready_to_close: ['Feature pronta per la chiusura', 'relay close'],
    feature_closing_ready: ['Report pronto: leggi e approva', 'relay close'],
    close_conflict: ['Conflitto con il ramo di base', 'Risolvi a mano nel worktree'],
    model_below_expectations: ['Modello locale sotto le attese', 'Riesegui il benchmark'],
  };
}

// --- M8: comandi esterni con --verbose (REQ-NFR-007) ---
export const externalCommand=(command,seconds,code)=>`[relay] comando esterno: ${command} — ${seconds}s, codice ${code}`;
export const externalStarted=(command)=>`[relay] comando esterno avviato: ${command}`;
export const externalFailed=(command,message)=>`[relay] comando esterno non riuscito: ${command} — ${message}`;
export const verboseNote=(text)=>`[relay] ${text}`;

// --- M8: avvisi e righe di stampa condivise (REQ-NFR-005, REQ-CLI-004) ---
export const warning=(text)=>`[relay] Avviso: ${text}`;
export const issueLabel=(level)=>level==='error'?'ERRORE':'AVVISO';
export const issueLine=(issue,label)=>`${label} ${issue.file}: ${issue.message}`;
export const totalsLine=(errors,warnings)=>`Totale: ${errors} errori, ${warnings} avvisi`;

// --- M8: riepilogo di status (REQ-STA-001/002) ---
export const statusPrd=(prd,closed,total)=>`PRD ${prd}: ${closed}/${total} feature chiuse`;
export const statusFeature=(value)=>`${value.slug}: ${value.phase} — ${value.tasks} — bloccati ${value.blocked} — backlog di review ${value.backlog}`;
export const statusCounts=(counts)=>Object.entries(counts).map(([state,count])=>`${count} ${state}`).join(', ')||'nessun task';
export const statusValidation=(errors,warnings)=>`Validazione: ${errors} errori, ${warnings} avvisi`;
export const statusActions='Azioni richieste:';
export const statusAction=(action)=>`- ${action.text}${action.command?` — ${action.command}`:''}`;

// --- UX: cruscotto di status (REQ-UX-020/021) ---
export const statusActiveFeature=(slug)=>`Feature attiva: ${slug}`;
export const statusStages=['Piano','Run','Review','Close'];
export const statusTaskLabel='Task';
export const statusBacklogLabel='Backlog';
export const statusProgress=(value)=>`${value.merged} merged, ${value.todo} todo, ${value.blocked} bloccati`;
export const statusBacklogCounts=(value)=>`${value.escalate} escalate, ${value.needsHuman} needs_human`;
export const statusFeaturesHeader='Feature (stato, avanzamento, dipendenze):';

// --- UX: guida iniziale e footer (REQ-UX-010/031/032) ---
export const quickStart=[
  'Nessun progetto relay in questa cartella.',
  'Inizia con: relay init',
  'Poi: relay plan-prd <file>',
  'Guida completa: relay --help',
].join('\n');
export const nextStepLabel='Prossimo passo';

// --- M8: next (REQ-NXT-002/003) ---
export const nextNothing=(reason)=>`Nessun task eseguibile: ${reason}`;
export const nextNothingGeneric='Nessun task eseguibile';
const KEY_LABELS={fix:'fix',priority:'priorità task',dependents:'dipendenti non approved',feature:'priorità feature',id:'id'};
export const formatOrderKey=(key)=>key?Object.entries(key).map(([name,value])=>`${KEY_LABELS[name]??name}=${value}`).join(', '):'-';
export const nextExplainLine=(row)=>row.executable
  ? `${row.ref} — eseguibile — chiave di ordinamento: ${formatOrderKey(row.key)}`
  : `${row.ref} — non eseguibile: ${row.reasons.join(', ')}`;

// --- M8: init (REQ-INIT-002..009) ---
export const initCreated=(created)=>['Creato:',...created.map((item)=>`- ${item}`)].join('\n');
export const initManager=(manager)=>`Gestore di pacchetti: ${manager}`;
export const initGates=(gates)=>{
  const rows=Object.entries(gates||{}).filter(([,value])=>typeof value==='string'&&value.trim());
  return ['Gate rilevati:',...(rows.length?rows.map(([name,value])=>`- ${name}: ${value}`):['- nessuno'])].join('\n');
};
export const initNoAgents='AVVISO: AGENTS.md non esiste: crealo e traccialo in git (relay non lo crea).';
// REQ-UX-031: il comando successivo dopo init è il footer standard (router).
export const initSummary=(value)=>[initCreated(value.created),initManager(value.manager),initGates(value.gates),value.agentsMd?null:initNoAgents].filter(Boolean).join('\n');

// --- M8: approve (REQ-APP-001..007) ---
export const featureNotFound=(slug)=>`Feature non trovata: ${slug}`;
export const taskNotFound=(ref)=>`Task non trovato: ${ref}`;
export const resumeMissing='Argomento mancante. Usa: relay resume <feature>/<id>';
export const taskNoHuman=(ref)=>`Il task ${ref} non richiede intervento umano. Usa --force.`;
// REQ-RES-006: motivo del blocco, campi ripristinati e prossimo passo.
export const resumeDone=(value)=>{
  const rows=[`Task ${value.ref} ripristinato.`];
  if(value.reason) rows.push(`Motivo del blocco: ${value.reason}`);
  rows.push(`Campi ripristinati: needs_human=false, attempts=0, review_rounds=0, lease=nullo, stato=${value.status}.`);
  rows.push(`Prossimo passo: ${value.next}`);
  return rows.join('\n');
};
export const approveMissing='Argomento mancante. Usa: relay approve <slug>';
export const approveAmbiguous=(slug)=>`Lo slug ${slug} è sia un masterplan sia una feature: usa un altro nome.`;
export const approveMasterExists='Masterplan già approvato.';
export const approveMasterNoFeatures='Il masterplan deve avere almeno una feature.';
export const approveMasterInvalid='Il masterplan non è valido: esegui relay validate.';
export const approveMasterDone=(prd)=>`Masterplan approvato: ${prd}`;
export const approvePlanExists='Piano già approvato.';
export const approvePlanInvalid='Il piano non è valido: esegui relay validate.';
export const approveMasterNotApproved='Il masterplan non è approvato.';
export const approveDependencyOpen=(dep)=>`La feature dipendente ${dep} non è chiusa.`;
export const approveActiveExists='Esiste già una feature attiva. Usa --force per continuare.';
export const approvePlanDone=(slug)=>`Piano approvato: ${slug}`;
