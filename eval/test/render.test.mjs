import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { END, START, loadResults, render, renderTable, replaceBlock } from '../render.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/results', import.meta.url));
const temps = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'lowercase-eval-'));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('render.mjs', () => {
  test('renders the fixture results as the README table', async () => {
    await expect(renderTable(loadResults(fixtures))).toMatchFileSnapshot('./__snapshots__/readme-table.md');
  });

  test('keeps the latest run per arm, in table order, and skips non-results', () => {
    const results = loadResults(fixtures);
    expect(results.map((r) => r.arm)).toEqual(['hybrid', 'cloud', 'rules', 'as-typed']);
    expect(results[0].runAt).toBe('2026-11-29T18:00:00.000Z');
  });

  test("a hybrid run with a second opinion adds Nano's own reading as the row above it", () => {
    const dir = tempDir();
    const [hybrid] = loadResults(fixtures).filter((r) => r.arm === 'hybrid');
    const deviceSummary = { ...hybrid.summary, neutralFalseFlagPct: 16.7 };
    writeFileSync(join(dir, 'hybrid.json'), JSON.stringify({ ...hybrid, deviceOnly: { items: hybrid.items, summary: deviceSummary } }));
    const results = loadResults(dir);
    expect(results.map((r) => r.arm)).toEqual(['device', 'hybrid']);
    const table = renderTable(results);
    expect(table).toMatch(/\| Gemini Nano alone \| [^|]+ \| 16\.7% \|/);
    expect(table).toContain('| lowercase hybrid (Nano + cloud second opinion) |');
  });

  test('a missing price is shown as "price not set" and an estimate is marked', () => {
    const [cloud] = loadResults(fixtures).filter((r) => r.arm === 'cloud');
    expect(renderTable([cloud])).toContain('| price not set |');
    const estimated = { ...cloud, summary: { ...cloud.summary, usdPer1k: 0.42, costBasis: 'estimated tokens (characters / 4) x Remote Config price' } };
    expect(renderTable([estimated])).toContain('| $0.4200 (est.) |');
  });

  test('no results renders a placeholder, never a number', () => {
    const block = renderTable([]);
    expect(block).toMatch(/No eval results yet/);
    expect(block).not.toMatch(/\d/);
    expect(loadResults(join(fixtures, 'missing'))).toEqual([]);
  });

  test('replaces only the text between the markers, idempotently', () => {
    const readme = `# lowercase\n\nintro\n\n${START}\nold table\n${END}\n\nafter\n`;
    const once = replaceBlock(readme, 'new table');
    expect(once).toBe(`# lowercase\n\nintro\n\n${START}\nnew table\n${END}\n\nafter\n`);
    expect(replaceBlock(once, 'new table')).toBe(once);
  });

  test('adds an Eval section with the markers when they are missing', () => {
    expect(replaceBlock('# lowercase\n\nintro\n', 'table')).toBe(`# lowercase\n\nintro\n\n## Eval\n\n${START}\ntable\n${END}\n`);
  });

  test('render() rewrites the README file in place', () => {
    const dir = tempDir();
    const readmePath = join(dir, 'README.md');
    writeFileSync(readmePath, `# lowercase\n\n${START}\n${END}\n`);
    expect(render({ resultsDir: fixtures, readmePath })).toEqual({ arms: ['hybrid', 'cloud', 'rules', 'as-typed'], changed: true });
    const written = readFileSync(readmePath, 'utf8');
    expect(written).toContain('| lowercase hybrid (on-device) | 100.0% | 0.0% | 100.0% (2 of 2) | 0 of 1 | 388 | 1380 | $0 | 0 |');
    expect(render({ resultsDir: fixtures, readmePath }).changed).toBe(false);
  });
});
