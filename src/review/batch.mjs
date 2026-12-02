import { estimateTokens } from '../map/tokens.mjs';

// REQ-REV-021: un batch ha al massimo review.batchMaxTasks task e al massimo
// review.batchMaxDiffTokens token di diff. Un task da solo con un diff più
// grande occupa un batch.
export function buildBatches(tasks, diffs, config) {
  const maxTasks = config.review?.batchMaxTasks ?? 5;
  const maxTokens = config.review?.batchMaxDiffTokens ?? 12000;
  const batches = [];
  let current = null;
  for (const task of tasks) {
    const tokens = estimateTokens(diffs.get(task.ref) ?? '');
    if (current && current.tasks.length < maxTasks && current.tokens + tokens <= maxTokens) {
      current.tasks.push(task);
      current.tokens += tokens;
      continue;
    }
    current = { feature: task.feature, tasks: [task], tokens };
    batches.push(current);
  }
  return batches;
}
