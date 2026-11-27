import * as tsProvider from './providers/ts.mjs';
import * as genericProvider from './providers/generic.mjs';
import { unknownProvider } from '../cli/messages.mjs';

// Contratto del provider di struttura: id, detect(root) e build(root, opzioni).
export const PROVIDERS = [tsProvider, genericProvider];

export function providerIds() { return PROVIDERS.map((p) => p.id); }

// Con `auto` sceglie il provider con il punteggio più alto.
export function selectProvider(root, requested = 'auto') {
  if (requested !== 'auto') {
    const found = PROVIDERS.find((p) => p.id === requested);
    if (!found) throw Object.assign(new Error(unknownProvider(requested, providerIds())), { code: 'ENVIRONMENT' });
    return { provider: found, score: 1, reason: 'scelto con --provider', scores: { [requested]: 1 } };
  }
  const scores = {};
  let best = null;
  for (const provider of PROVIDERS) {
    const detection = provider.detect(root);
    scores[provider.id] = detection;
    if (!best || detection.score > best.score) best = { provider, score: detection.score, reason: detection.reason };
  }
  return { provider: best.provider, score: best.score, reason: best.reason, scores };
}
