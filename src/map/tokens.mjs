// I token sono la lunghezza del testo in caratteri divisa per 4, arrotondata per eccesso.
export function estimateTokens(text) { return Math.ceil(String(text).length / 4); }
