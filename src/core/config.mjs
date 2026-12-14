import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { configPath } from './paths.mjs';
import { writeAtomic } from './atomic.mjs';
import { invalidConfig, unknownConfigKey } from '../cli/messages.mjs';

export const DEFAULTS = { backlogCap:8,maxRetries:2,maxCloudRetries:1,maxReviewRounds:2,leaseTimeoutMinutes:30,baseBranch:'auto',lowPriority:true,deleteFeatureBranch:true,env:{allow:[]},git:{noVerify:true},gates:{typecheck:null,lint:null,test:null,build:null,timeoutSeconds:{typecheck:300,lint:300,test:600,build:900}},local:{piCommand:'pi',thinking:'off',taskTimeoutSeconds:1200,modelId:'auto',contextWindow:16384,maxTokens:4096,server:{baseUrl:'http://127.0.0.1:8089/v1',autostart:false,exe:null,args:[],startTimeoutSeconds:300}},cloud:{opencodeCommand:'opencode',plannerCommand:null,extraArgs:[],models:{planner:null,developer:null,reviewer:null},providerPool:[],taskTimeoutSeconds:1800},quota:{patterns:['429','rate.?limit','quota','too many requests','usage limit','resource.?exhausted']},worktree:{baseDir:'auto',nodeModules:'junction',copyFiles:[]},review:{batchMaxTasks:5,batchMaxDiffTokens:12000,finalMaxDiffTokens:30000,maxFixTasksPerTask:3},limits:{maxFilesLocalTask:3,maxTaskTokens:10000,agentsMdMaxTokens:1000,gateOutputMaxChars:3000},cloudOnlyPatterns:['**/schema.prisma','**/migrations/**','**/drizzle/**','**/auth/**','package.json','**/package.json','pnpm-lock.yaml','package-lock.json','yarn.lock'],definitionOfDone:{checks:['build','typecheck','lint','test','no-debug','no-secrets'],testGlobs:['**/*.test.{ts,tsx,js,jsx}','**/*.spec.{ts,tsx,js,jsx}','e2e/**','tests/**'],migrationsCheck:null},codemap:{provider:'auto',tokenBudget:8000},stats:{window:20,alarms:{escalationRate:.4,firstPassDrop:.2}},security:{testCmdPrefixes:['pnpm','npm','yarn','bun','npx','node','vitest','jest','playwright','tsc'],deniedWords:['rm','del','curl','wget','Invoke-WebRequest','powershell']},notify:['console','file']};

function plain(value) { return value && typeof value === 'object' && !Array.isArray(value); }
export function mergeConfig(base, override) { if (!plain(override)) return override ?? base; const merged = { ...base }; for (const [key, value] of Object.entries(override)) merged[key] = plain(value) ? mergeConfig(base?.[key] ?? {}, value) : value; return merged; }
function unknownKeys(value, template, prefix = '') { if (!plain(value)) return []; return Object.entries(value).flatMap(([key, child]) => { const name = prefix ? `${prefix}.${key}` : key; if (!(key in template)) return [name]; return plain(child) && plain(template[key]) ? unknownKeys(child, template[key], name) : []; }); }
async function readJson(file) { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return undefined; throw new Error(invalidConfig(file, error.message)); } }

export async function loadConfig(root) {
  const files = [path.join(os.homedir(), '.relay', 'config.json'), configPath(root)];
  let config = mergeConfig({}, DEFAULTS);
  const warnings = [];
  for (const file of files) { const value = await readJson(file); if (value !== undefined) { for (const key of unknownKeys(value, DEFAULTS)) warnings.push(unknownConfigKey(key, file)); config = mergeConfig(config, value); } }
  return { config, warnings };
}
export async function saveConfig(root, config) { await writeAtomic(configPath(root), `${JSON.stringify(config, null, 2)}\n`); }
