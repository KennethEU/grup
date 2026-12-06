#!/usr/bin/env node
// Grundlinjen for kvalitetsvagten (tests/quality.test.mjs).
//
// Vagten kører motoren på en fast række svære klasser fra sæt 1 med et fast
// frø og et budget, der kun tæller forsøg (aldrig sekunder), så svaret er det
// samme på enhver maskine. Hver klasses rangordens-række sammenlignes med den,
// der står i tests/quality-baseline.json. Bliver én klasse dårligere, er
// testen rød.
//
// Gør en ændring motoren bedre i alt, men dårligere på enkelte klasser, så
// skriv grundlinjen forfra med vilje og forklar det i commit-beskeden:
//
//   node tools/quality-baseline.mjs            (skriver tests/quality-baseline.json)
//   node tools/quality-baseline.mjs --pick     (vælger klasserne forfra; se nedenfor)
//
// --pick tager de klasser i sæt 1 (ikke de plantede), hvor motoren bruger alle
// tre forsøg, og som tager under 200 ms. De plantede klasser løses i første
// forsøg af selve opbygningen, så de prøver ikke søgningen af.
//
// Dertil kommer de konstruerede klasser i testdata/blokke/ (BLOCK_FILES). De
// består kun af Skal sammen-par, så søgningen kun kan forbedre ved at bytte to
// blokke. Ingen klasse i sæt 1 eller 2 prøver det træk (202. gennemsyn).

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate } from '../engine/rules.js';
import { run } from '../engine/engine.js';

const here = dirname(fileURLToPath(import.meta.url));
export const SET_DIR = join(here, '../testdata/saet-1');
const TESTDATA_DIR = join(here, '../testdata');
export const BLOCK_FILES = ['blokke/par-fordel-32.json', 'blokke/par-fordel-klyng-32.json'];
export const BASELINE_FILE = join(here, '../tests/quality-baseline.json');

// Tre forsøg med frø 1. Sekundgrænsen er så høj, at den aldrig nås.
export const QUALITY_BUDGET = { maxSeconds: 120, maxAttempts: 3, minAttempts: 3 };

// Kører motoren på én klasse og måler svaret med motorens egen måling (uden
// Fordels lille tillæg, så den er den samme som dommerens).
// Et navn med mappe (fx 'blokke/…') ligger under testdata/, ellers i sæt 1.
export async function measureFile(file) {
  const path = file.includes('/') ? join(TESTDATA_DIR, file) : join(SET_DIR, file);
  const input = JSON.parse(readFileSync(path, 'utf8'));
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { reasons, blocks } = checkFeasibility(task, layout);
  if (reasons.length || !layout.total) return null;
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const started = Date.now();
  const answer = await run({ ...input, seed: 1, budget: QUALITY_BUDGET }, {});
  const ms = Date.now() - started;
  if (!answer.groups) return { status: answer.status, ms };
  const groups = answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id)));
  const vector = evaluate(task, groups, groupPool, blocks, baselines, { tieBreak: false }).vector;
  return { vector: Array.from(vector), attempts: answer.stats?.attempts ?? null, ms };
}

async function main() {
  const pick = process.argv.includes('--pick');
  let files;
  if (pick) {
    files = readdirSync(SET_DIR).filter((f) => f.endsWith('.json') && !f.startsWith('_') && !f.includes('plantet')).sort();
    files.push(...BLOCK_FILES);
  } else {
    files = Object.keys(JSON.parse(readFileSync(BASELINE_FILE, 'utf8')).vectors);
  }
  const vectors = {};
  for (const file of files) {
    const result = await measureFile(file);
    if (!result || !result.vector) continue;
    if (pick && !BLOCK_FILES.includes(file) && !(result.attempts === 3 && result.ms < 200)) continue;
    vectors[file] = result.vector;
  }
  const note = 'Skrevet af tools/quality-baseline.mjs. Motorens rangordens-række pr. klasse i sæt 1 (og de konstruerede i blokke/) med frø 1 og tre forsøg. Lavere er bedre.';
  writeFileSync(BASELINE_FILE, JSON.stringify({ note, budget: QUALITY_BUDGET, vectors }, null, 1) + '\n');
  console.log(`${Object.keys(vectors).length} klasser skrevet til ${BASELINE_FILE}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
