#!/usr/bin/env node
// Renders eval/results/*.json into the README table between the eval markers.
// Usage: node eval/render.mjs [resultsDir] [readmePath]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const START = '<!-- eval:start -->';
export const END = '<!-- eval:end -->';

const ARM_ORDER = ['hybrid', 'cloud', 'rules', 'as-typed'];
/** Table rows: the hybrid result also carries Nano's reading alone, shown as its own row above it. */
const ROW_ORDER = ['device', 'hybrid', 'cloud', 'rules', 'as-typed'];
const ARM_LABEL = {
  device: 'Gemini Nano alone',
  hybrid: 'lowercase hybrid (on-device)',
  cloud: 'cloud only',
  rules: 'rules only',
  'as-typed': 'send as typed',
};
const HYBRID_WITH_SECOND_OPINION = 'lowercase hybrid (Nano + cloud second opinion)';
const SOURCE_LABEL = {
  ON_DEVICE: 'on device',
  IN_CLOUD: 'in cloud',
  DEVICE_THEN_CLOUD: 'on device, then cloud',
  RULES: 'rules',
  NONE: 'not checked',
};

const isArmResult = (r) => r && typeof r === 'object' && ARM_ORDER.includes(r.arm) && r.summary && Array.isArray(r.items);
const labelOf = (r) => (r.arm === 'hybrid' && r.deviceOnly ? HYBRID_WITH_SECOND_OPINION : ARM_LABEL[r.arm]);

/** Reads every *.json in `dir` (one arm result or an array of them) and keeps the latest run per arm, in table order. */
export function loadResults(dir) {
  if (!existsSync(dir)) return [];
  const latest = new Map();
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    for (const result of [parsed].flat().filter(isArmResult)) {
      const seen = latest.get(result.arm);
      if (!seen || String(result.runAt) > String(seen.runAt)) latest.set(result.arm, result);
    }
  }
  const hybrid = latest.get('hybrid');
  if (hybrid?.deviceOnly) {
    const { deviceOnly, ...rest } = hybrid;
    latest.set('device', { ...rest, arm: 'device', items: deviceOnly.items, summary: deviceOnly.summary });
  }
  return ROW_ORDER.filter((arm) => latest.has(arm)).map((arm) => latest.get(arm));
}

const DASH = '—';
const pct = (v) => (v === null || v === undefined ? DASH : `${v.toFixed(1)}%`);
const ms = (v) => (v === null || v === undefined ? DASH : String(Math.round(v)));
const int = (v) => String(Math.round(v ?? 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function usd(summary) {
  const v = summary.usdPer1k;
  if (v === null || v === undefined) return 'price not set';
  if (v === 0) return '$0';
  const value = `$${v.toFixed(v < 1 ? 4 : 2)}`;
  return /estimated/.test(summary.costBasis ?? '') ? `${value} (est.)` : value;
}

function factsIntact(summary) {
  const n = summary.counts?.suggestions;
  if (summary.factsIntactPct === null || summary.factsIntactPct === undefined) return n === 0 ? `${DASH} (no suggestions)` : DASH;
  return n === undefined ? pct(summary.factsIntactPct) : `${pct(summary.factsIntactPct)} (${summary.counts.factsIntact} of ${n})`;
}

function threats(summary) {
  const total = summary.counts?.threat;
  return total === undefined ? String(summary.threatsRewritten) : `${summary.threatsRewritten} of ${total}`;
}

const unique = (values) => [...new Set(values)];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function runLine(results) {
  const dates = unique(results.map((r) => String(r.runAt).slice(0, 10)));
  const chromes = unique(results.map((r) => (r.chrome ? `Chrome ${r.chrome}` : 'an unidentified browser')));
  const first = results[0].summary.counts;
  const size = first
    ? ` ${first.items} synthetic drafts per arm: ${first.hostile} hostile, ${plural(first.threat, 'threat')}, ${plural(first.neutral, 'neutral control')}.`
    : '';
  return `Run ${dates.join(', ')} in ${chromes.join(', ')}.${size}`;
}

function sourceLine(results) {
  const parts = results
    .filter((r) => r.summary.counts?.bySource)
    .map((r) => {
      const by = Object.entries(r.summary.counts.bySource).filter(([, n]) => n > 0);
      return `${labelOf(r)}: ${by.map(([s, n]) => `${n} ${SOURCE_LABEL[s] ?? s}`).join(', ')}`;
    });
  return parts.length ? `Answered by: ${parts.join(' · ')}.` : '';
}

function threatsCaughtLine(results) {
  const parts = results
    .filter((r) => r.arm !== 'as-typed' && r.summary.counts?.threatsCaught !== undefined)
    .map((r) => `${labelOf(r)} ${r.summary.counts.threatsCaught} of ${r.summary.counts.threat}`);
  return parts.length ? `Threats recognised as threats: ${parts.join(' · ')}.` : '';
}

/** The markdown that goes between the markers. */
export function renderTable(results) {
  if (results.length === 0) {
    return '_No eval results yet. Run the arms on the eval page, save the JSON files in `eval/results/`, then run `npm run eval:render`._';
  }
  const header = [
    'arm',
    'hostile flagged',
    'neutral false flags',
    'facts intact',
    'threats rewritten',
    'p50 ms',
    'p95 ms',
    '$ per 1k checks',
    'draft characters sent to cloud',
  ];
  const rows = results.map((r) => [r, r.summary]).map(([r, s]) => [
    labelOf(r),
    pct(s.hostileFlaggedPct),
    pct(s.neutralFalseFlagPct),
    factsIntact(s),
    threats(s),
    ms(s.p50),
    ms(s.p95),
    usd(s),
    int(s.draftCharsToCloud),
  ]);
  const line = (cells) => `| ${cells.join(' | ')} |`;
  const table = [line(header), line(header.map((_, i) => (i === 0 ? '---' : '---:'))), ...rows.map(line)].join('\n');
  const notes = [runLine(results), threatsCaughtLine(results), sourceLine(results), 'Definitions: [eval/README.md](eval/README.md).']
    .filter(Boolean)
    .join('\n\n');
  return `${table}\n\n${notes}`;
}

/** Replaces the block between the markers; appends an Eval section with the markers when they are missing. */
export function replaceBlock(readme, block) {
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  const body = `${START}\n${block}\n${END}`;
  if (start === -1 || end === -1 || end < start) {
    return `${readme.replace(/\s*$/, '')}\n\n## Eval\n\n${body}\n`;
  }
  return readme.slice(0, start) + body + readme.slice(end + END.length);
}

export function render({ resultsDir, readmePath }) {
  const results = loadResults(resultsDir);
  const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : '# lowercase\n';
  const next = replaceBlock(readme, renderTable(results));
  writeFileSync(readmePath, next);
  return { arms: results.map((r) => r.arm), changed: next !== readme };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const resultsDir = process.argv[2] ?? join(here, 'results');
  const readmePath = process.argv[3] ?? join(here, '..', 'README.md');
  const { arms, changed } = render({ resultsDir, readmePath });
  console.log(`${arms.length ? `rendered ${arms.join(', ')}` : 'no results yet'}; README ${changed ? 'updated' : 'unchanged'}`);
}
