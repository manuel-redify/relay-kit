// REQ-RUN-047/REQ-REV-032: con `--mode interactive` l'output dei programmi
// esterni viene mostrato in tempo reale sul terminale. La cattura non cambia:
// runLine continua ad accumulare stdout e stderr come prima, così quota,
// verdetto, token e log restano identici. Il flag è globale, impostato dal
// router all'avvio del comando (come --verbose).
let enabled = false;

export function setInteractive(value) { enabled = Boolean(value); }
export function interactiveEnabled() { return enabled; }
