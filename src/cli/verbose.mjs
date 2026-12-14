// REQ-NFR-007: con `--verbose` relay scrive ogni comando esterno, la durata e il codice di uscita.
// Il flag è globale: viene impostato dal router all'avvio del comando.
import { externalCommand, externalStarted, externalFailed, verboseNote } from './messages.mjs';

let enabled = false;

export function setVerbose(value) { enabled = Boolean(value); }
export function verboseEnabled() { return enabled; }

// Comando esterno appena terminato: durata in secondi e codice di uscita.
export function logExternal(command, seconds, code) {
  if (!enabled) return;
  const duration = typeof seconds === 'number' ? Math.round(seconds * 100) / 100 : seconds;
  console.error(externalCommand(command, duration ?? 0, code ?? 'n/d'));
}

// Comando esterno appena avviato e distaccato: il codice di uscita non è disponibile.
export function logExternalStart(command) {
  if (!enabled) return;
  console.error(externalStarted(command));
}

export function logExternalError(command, message) {
  if (!enabled) return;
  console.error(externalFailed(command, message));
}

export function logVerbose(text) {
  if (!enabled) return;
  console.error(verboseNote(text));
}
