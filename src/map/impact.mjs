// Analisi d'impatto: i file che importano, direttamente o indirettamente, i file indicati.
export function impact(model, targets, { depth = 2 } = {}) {
  const graph = model.graph ?? {};
  const known = (Array.isArray(targets) ? targets : [targets]).filter((t) => graph[t]);
  const seen = new Set(known);
  const found = new Map();
  let front = known.map((t) => [t, 0]);
  while (front.length) {
    const next = [];
    for (const [file, distance] of front) {
      if (distance >= depth) continue;
      for (const importer of graph[file]?.importedBy ?? []) {
        if (seen.has(importer) || !graph[importer]) continue;
        seen.add(importer);
        found.set(importer, distance + 1);
        next.push([importer, distance + 1]);
      }
    }
    front = next;
  }
  return [...found].map(([path, distance]) => ({ path, distance })).sort((a, b) => a.distance - b.distance || a.path.localeCompare(b.path));
}
