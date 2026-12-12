import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const moduleName = 'mlb-prospective-acquisition-pilot';
const pilotPath = join(root, 'src/prediction/mlb', `${moduleName}.ts`);
const load = () => import('../../../src/prediction/mlb/mlb-prospective-acquisition-pilot');
afterEach(() => vi.unstubAllGlobals());

it('has no import-time or default transport and accepts no activation-derived authority', async () => {
  const fetch = vi.fn(() => { throw new Error('Unexpected global transport'); });
  vi.stubGlobal('fetch', fetch);
  const pilot = await load();
  expect(Object.keys(pilot).sort()).toEqual(['MLB_SYNTHETIC_PILOT_RULES', 'digestMLBProspectiveAcquisitionPlan', 'runMLBProspectiveAcquisitionPilot']);
  expect(await pilot.runMLBProspectiveAcquisitionPilot()).toMatchObject({ status: 'DISABLED', designation: 'SYNTHETIC', attempts: [], run: null });
  expect(await pilot.runMLBProspectiveAcquisitionPilot({ permit: { status: 'ACTIVATED', designation: 'GENUINE_PROSPECTIVE' } }))
    .toMatchObject({ status: 'DISABLED', designation: 'SYNTHETIC', attempts: [], run: null });
  expect(fetch).not.toHaveBeenCalled();
});

it('limits pilot imports to evidence-only dependencies and has no scientific feature, inference, or market surface', async () => {
  const source = await readFile(pilotPath, 'utf8');
  const modules = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]).sort();
  expect(modules).toEqual([
    '../../lib/backtesting/mlb/live-history/completion-extractor', '../../lib/backtesting/mlb/live-history/historical-date',
    '../../lib/research-data/mlb/stats-api-client', './mlb-operational-team-game-evidence-v1', './mlb-prospective-acquisition-store',
    './mlb-prospective-t360-capture-contract', 'node:crypto', 'node:path', 'zod',
  ].sort());
  expect(source).not.toMatch(/\b(fetch|GENUINE_PROSPECTIVE|trainModel|materializeFeatureVector|predictionOutput|sportsbook|payout|impliedProbability|staking)\s*\(/i);
  expect(source).not.toMatch(/['"]GENUINE_PROSPECTIVE['"]|\bimport\s*\(|\brequire\s*\(/);
  expect(source).not.toMatch(/\b(odds|sportsbook|payouts?|staking|marketImplied|betting)\b/i);
});

async function* sourceFiles(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|json)$/.test(path)) yield path;
  }
}

it('is not imported or launched by application sources, capture tooling, scheduler, or package scripts', async () => {
  const references: string[] = [];
  for (const dir of ['src', 'scripts']) for await (const path of sourceFiles(join(root, dir))) {
    if (path !== pilotPath && (await readFile(path, 'utf8')).includes(moduleName)) references.push(path);
  }
  expect(references).toEqual([]);
  expect(await readFile(join(root, 'package.json'), 'utf8')).not.toContain(moduleName);
});
