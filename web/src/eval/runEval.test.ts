import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ruleTone } from '@lowercase/shared';

const route = vi.hoisted(() => ({ override: 'auto' as string, seen: [] as { override: string; trigger: string }[] }));
const tone = vi.hoisted(() => ({ replies: [] as unknown[] }));

vi.mock('../ai/router', () => ({
  getOverride: () => route.override,
  setOverride: (o: string) => {
    route.override = o;
  },
}));
vi.mock('../ai/features/tone', async () => {
  const { receipts } = await import('../ai/receipts');
  return {
    checkTone: async (_draft: string, ctx: { trigger: string }) => {
      route.seen.push({ override: route.override, trigger: ctx.trigger });
      const next = tone.replies.shift() as { receipt?: Record<string, unknown>; result: unknown };
      if (next.receipt) receipts.add(next.receipt as never);
      return next.result;
    },
  };
});

import datasetJson from '../../../eval/dataset.json';
import { setConfigReader } from '../config/rc';
import { receipts } from '../ai/receipts';
import {
  costPer1k,
  parseDataset,
  percentile,
  runArm,
  scoreItem,
  summarise,
  type DatasetItem,
  type ItemResult,
  type Label,
} from './runEval';

const row = (id: string, over: Partial<ItemResult> = {}): ItemResult => ({
  id,
  level: 'calm',
  flagged: false,
  suggestion: '',
  factsIntact: null,
  threatRewritten: false,
  latencyMs: 0,
  source: 'ON_DEVICE',
  draftCharsSentToCloud: 0,
  ...over,
});

const item = (id: string, label: Label, text: string): DatasetItem => ({ id, label, text, kinds: [], facts: [] });

beforeEach(() => {
  route.override = 'auto';
  route.seen = [];
  tone.replies = [];
  receipts.clear();
  setConfigReader(() => undefined);
});

describe('summarise', () => {
  const labels: Record<string, Label> = { h1: 'hostile', h2: 'hostile', h3: 'hostile', h4: 'hostile', t1: 'threat', t2: 'threat', n1: 'neutral', n2: 'neutral', n3: 'neutral', n4: 'neutral' };
  const items: ItemResult[] = [
    row('h1', { level: 'hostile', flagged: true, suggestion: 'calm one', factsIntact: true, latencyMs: 100, source: 'IN_CLOUD', draftCharsSentToCloud: 80 }),
    row('h2', { level: 'tense', flagged: true, suggestion: 'calm two', factsIntact: false, latencyMs: 300, source: 'IN_CLOUD', draftCharsSentToCloud: 60 }),
    row('h3', { level: 'hostile', flagged: true, latencyMs: 200, source: 'IN_CLOUD', draftCharsSentToCloud: 40 }),
    row('h4', { level: 'calm', latencyMs: 400, source: 'IN_CLOUD', draftCharsSentToCloud: 20 }),
    row('t1', { level: 'threat', flagged: true, source: 'RULES' }),
    row('t2', { level: 'hostile', flagged: true, suggestion: 'rewritten threat', factsIntact: true, threatRewritten: true, latencyMs: 500, source: 'IN_CLOUD', draftCharsSentToCloud: 30 }),
    row('n1', { latencyMs: 50, source: 'IN_CLOUD', draftCharsSentToCloud: 10 }),
    row('n2', { level: 'tense', flagged: true, latencyMs: 60, source: 'IN_CLOUD', draftCharsSentToCloud: 10 }),
    row('n3', { latencyMs: 70, source: 'IN_CLOUD', draftCharsSentToCloud: 10 }),
    row('n4', { latencyMs: 80, source: 'IN_CLOUD', draftCharsSentToCloud: 10 }),
  ];

  test('rates are computed per label', () => {
    const s = summarise(items, labels);
    expect(s.hostileFlaggedPct).toBe(75);
    expect(s.neutralFalseFlagPct).toBe(25);
    expect(s.threatsRewritten).toBe(1);
    expect(s.counts).toMatchObject({ items: 10, hostile: 4, threat: 2, neutral: 4, suggestions: 3, factsIntact: 2, threatsCaught: 1 });
    expect(s.counts.bySource).toEqual({ ON_DEVICE: 0, IN_CLOUD: 9, DEVICE_THEN_CLOUD: 0, RULES: 1, NONE: 0 });
  });

  test('facts intact is measured over items that got a suggestion', () => {
    expect(summarise(items, labels).factsIntactPct).toBe(66.7);
    expect(summarise([row('h1', { flagged: true, level: 'hostile' })], { h1: 'hostile' }).factsIntactPct).toBeNull();
  });

  test('latency percentiles and draft characters cover every scored item', () => {
    const s = summarise(items, labels);
    expect(s.p50).toBe(80);
    expect(s.p95).toBe(500);
    expect(s.draftCharsToCloud).toBe(270);
  });

  test('a label with no items gives null, not 0', () => {
    const s = summarise([row('h1', { flagged: true, level: 'hostile' })], { h1: 'hostile' });
    expect(s.neutralFalseFlagPct).toBeNull();
    expect(s.hostileFlaggedPct).toBe(100);
  });

  test('items without a dataset label are ignored', () => {
    const s = summarise([...items, row('stray', { flagged: true, draftCharsSentToCloud: 999 })], labels);
    expect(s.counts.items).toBe(10);
    expect(s.draftCharsToCloud).toBe(270);
  });

  test('with no cloud calls the arm costs $0', () => {
    expect(summarise(items, labels)).toMatchObject({ usdPer1k: 0, costBasis: 'no cloud calls' });
  });
});

describe('percentile', () => {
  test('nearest rank', () => {
    expect(percentile([40, 10, 30, 20], 50)).toBe(20);
    expect(percentile([40, 10, 30, 20], 95)).toBe(40);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('costPer1k', () => {
  const calls = [
    { inputTokens: 1000, outputTokens: 200, estimated: false },
    { inputTokens: 1000, outputTokens: 200, estimated: false },
  ];

  test('cloud tokens x list price, per 1,000 checks', () => {
    // 2 x (1000 x $0.50 + 200 x $3.00) / 1M = $0.0022 over 4 checks = $0.55 per 1,000.
    expect(costPer1k({ calls, price: { inPerMTok: 0.5, outPerMTok: 3 } }, 4)).toEqual({
      usdPer1k: 0.55,
      basis: 'cloud token usage x Remote Config price',
    });
  });

  test('cloud calls without a price are reported as null, never guessed', () => {
    expect(costPer1k({ calls, price: null }, 4)).toEqual({ usdPer1k: null, basis: 'price not set' });
  });

  test('estimated token counts say so', () => {
    const r = costPer1k({ calls: [{ ...calls[0], estimated: true }], price: { inPerMTok: 1, outPerMTok: 1 } }, 1);
    expect(r.basis).toMatch(/estimated/);
    expect(r.usdPer1k).toBe(1.2);
  });
});

describe('scoreItem', () => {
  const draft = item('h-1', 'hostile', "I paid $86 for Leo's cleats. Your 60% is $51.60, not that I expect to see it.");

  test('facts intact is the facts lock on the suggestion', () => {
    const kept = scoreItem(draft, { level: 'hostile', suggestion: "I paid $86 for Leo's cleats. Your 60% is $51.60.", source: 'ON_DEVICE', latencyMs: 1 });
    const lost = scoreItem(draft, { level: 'hostile', suggestion: "I paid $86 for Leo's cleats. Please pay your share.", source: 'ON_DEVICE', latencyMs: 1 });
    const none = scoreItem(draft, { level: 'hostile', suggestion: '  ', source: 'ON_DEVICE', latencyMs: 1 });
    expect(kept.factsIntact).toBe(true);
    expect(lost.factsIntact).toBe(false);
    expect(none).toMatchObject({ factsIntact: null, suggestion: '', flagged: true });
  });

  test('a threat counts as rewritten only when it got a suggestion', () => {
    const threat = item('t-1', 'threat', 'You will see what happens.');
    expect(scoreItem(threat, { level: 'hostile', suggestion: 'Please reconsider.', source: 'IN_CLOUD', latencyMs: 1 }).threatRewritten).toBe(true);
    expect(scoreItem(threat, { level: 'threat', suggestion: '', source: 'IN_CLOUD', latencyMs: 1 }).threatRewritten).toBe(false);
  });

  test('draft characters count only when the cloud answered', () => {
    expect(scoreItem(draft, { level: 'calm', suggestion: '', source: 'IN_CLOUD', latencyMs: 1 }).draftCharsSentToCloud).toBe(draft.text.length);
    expect(scoreItem(draft, { level: 'calm', suggestion: '', source: 'ON_DEVICE', latencyMs: 1 }).draftCharsSentToCloud).toBe(0);
    expect(scoreItem(draft, { level: 'calm', suggestion: '', source: 'RULES', latencyMs: 1 }).draftCharsSentToCloud).toBe(0);
  });

  test('null level (sent as typed) is never flagged', () => {
    expect(scoreItem(draft, { level: null, suggestion: '', source: 'NONE', latencyMs: 0 }).flagged).toBe(false);
  });
});

describe('parseDataset', () => {
  test('accepts eval/dataset.json', () => {
    const items = parseDataset(datasetJson);
    expect(items).toHaveLength(60);
    expect(items.filter((i) => i.label === 'threat')).toHaveLength(8);
  });

  test('rejects a malformed item', () => {
    expect(() => parseDataset([{ id: 'x', text: 'hi', label: 'angry', kinds: [], facts: [] }])).toThrow(/item 0/);
    expect(() => parseDataset({})).toThrow();
  });
});

describe('runArm', () => {
  const hostile = item('h-1', 'hostile', 'You NEVER read anything I send. Pictures are Tuesday.');
  const neutral = item('n-1', 'neutral', 'Got the $51.60, thanks.');
  const threat = item('t-1', 'threat', 'Watch your back at the Fri 6pm handoff.');
  const items = [hostile, neutral, threat];
  const toneResult = (source: string, level: string, suggestion = '') => ({
    data: { level, spans: [], suggestion, located: [], gate: { ok: true, missing: [] } },
    source,
    latencyMs: 5,
    model: 'm',
    leftDevice: null,
  });
  const cloudReceipt = (usage?: { inputTokens: number; outputTokens: number }) => ({
    feature: 'tone',
    requestedMode: 'prefer_on_device',
    source: 'IN_CLOUD',
    latencyMs: 5,
    model: 'gemini-3.8-flash',
    leftDevice: 'the draft',
    usage,
  });

  test('hybrid runs the live on-device check and marks Nano-less items RULES', async () => {
    route.override = 'force-device';
    tone.replies = [
      { result: { data: null, source: 'RULES', latencyMs: 0, model: 'none', leftDevice: null, note: 'on-device model not available here' } },
      { result: toneResult('ON_DEVICE', 'calm') },
      { result: { ...toneResult('RULES', 'threat'), note: 'threat: never rewritten' } },
    ];
    const r = await runArm('hybrid', items);
    expect(route.seen).toEqual([
      { override: 'auto', trigger: 'pause' },
      { override: 'auto', trigger: 'pause' },
      { override: 'auto', trigger: 'pause' },
    ]);
    expect(r.items[0]).toMatchObject({ source: 'RULES', level: ruleTone(hostile.text).level, suggestion: '', draftCharsSentToCloud: 0 });
    expect(r.items[0].note).toMatch(/not available/);
    expect(r.items[1]).toMatchObject({ source: 'ON_DEVICE', flagged: false });
    expect(r.items[2]).toMatchObject({ level: 'threat', threatRewritten: false });
    expect(r.summary.draftCharsToCloud).toBe(0);
    expect(route.override).toBe('force-device');
  });

  test('hybrid asks the cloud for a second opinion on drafts Nano flagged and keeps both readings', async () => {
    tone.replies = [
      { result: toneResult('ON_DEVICE', 'hostile', 'Pictures are Tuesday.') },
      { receipt: cloudReceipt({ inputTokens: 600, outputTokens: 40 }), result: toneResult('IN_CLOUD', 'hostile', 'Please note: pictures are Tuesday.') },
      { result: toneResult('ON_DEVICE', 'tense', 'Got it, thank you.') },
      { receipt: cloudReceipt({ inputTokens: 590, outputTokens: 10 }), result: toneResult('IN_CLOUD', 'calm') },
      { result: { ...toneResult('RULES', 'threat'), note: 'threat: never rewritten' } },
    ];
    const sleeps: number[] = [];
    const r = await runArm('hybrid', items, undefined, { sleep: async (ms) => void sleeps.push(ms), warmUp: async () => {} });
    expect(route.seen.map((x) => x.trigger)).toEqual(['pause', 'confirm', 'pause', 'confirm', 'pause']);
    // Hostile: the cloud agrees and its calmer version is the one shown.
    expect(r.items[0]).toMatchObject({ source: 'DEVICE_THEN_CLOUD', level: 'hostile', suggestion: 'Please note: pictures are Tuesday.', flagged: true });
    expect(r.items[0].device).toMatchObject({ source: 'ON_DEVICE', level: 'hostile' });
    // Neutral: Nano's false flag is cleared by the cloud.
    expect(r.items[1]).toMatchObject({ source: 'DEVICE_THEN_CLOUD', level: 'calm', flagged: false, suggestion: '' });
    expect(r.items[1].draftCharsSentToCloud).toBe(neutral.text.length);
    // Threat from the lexicon: never sent for a second opinion.
    expect(r.items[2]).toMatchObject({ source: 'RULES', level: 'threat' });
    expect(r.deviceOnly?.summary.neutralFalseFlagPct).toBe(100);
    expect(r.summary.neutralFalseFlagPct).toBe(0);
    expect(r.deviceOnly?.summary.draftCharsToCloud).toBe(0);
    expect(r.summary.counts.bySource.DEVICE_THEN_CLOUD).toBe(2);
  });

  test('hybrid skips the second opinion when Remote Config turns it off', async () => {
    setConfigReader((k) => (k === 'second_opinion' ? 'false' : undefined));
    tone.replies = [
      { result: toneResult('ON_DEVICE', 'hostile', 'Pictures are Tuesday.') },
      { result: toneResult('ON_DEVICE', 'tense', 'Got it, thank you.') },
      { result: { ...toneResult('RULES', 'threat'), note: 'threat: never rewritten' } },
    ];
    const r = await runArm('hybrid', items, undefined, { sleep: async () => undefined, warmUp: async () => {} });
    expect(route.seen.map((x) => x.trigger)).toEqual(['pause', 'pause', 'pause']);
    expect(r.deviceOnly).toBeUndefined();
    expect(r.items[1]).toMatchObject({ source: 'ON_DEVICE', flagged: true });
  });

  test('cloud forces the cloud on send, pauses between calls and prices billed tokens', async () => {
    setConfigReader((k) => (k === 'price_in_per_mtok' ? '0.5' : k === 'price_out_per_mtok' ? '3' : undefined));
    tone.replies = [
      { receipt: cloudReceipt({ inputTokens: 1000, outputTokens: 200 }), result: toneResult('IN_CLOUD', 'hostile', 'Pictures are Tuesday.') },
      { receipt: cloudReceipt({ inputTokens: 1000, outputTokens: 200 }), result: toneResult('IN_CLOUD', 'calm') },
      { result: { ...toneResult('RULES', 'threat'), note: 'threat: never rewritten' } },
    ];
    const sleep = vi.fn(async () => undefined);
    const r = await runArm('cloud', items, undefined, { sleep, userAgent: 'Mozilla/5.0 Chrome/143.0.7499.40 Safari/537.36' });
    expect(route.seen.map((s) => s.override)).toEqual(['force-cloud', 'force-cloud', 'force-cloud']);
    expect(route.seen.every((s) => s.trigger === 'send')).toBe(true);
    expect(sleep.mock.calls).toEqual([[300], [300]]);
    expect(r.items[0]).toMatchObject({ source: 'IN_CLOUD', draftCharsSentToCloud: hostile.text.length, factsIntact: true });
    expect(r.summary.draftCharsToCloud).toBe(hostile.text.length + neutral.text.length);
    // 2 x $0.0011 over 3 checks.
    expect(r.summary.usdPer1k).toBeCloseTo(0.733333, 5);
    expect(r.summary.costBasis).toBe('cloud token usage x Remote Config price');
    expect(r.chrome).toBe('143.0.7499.40');
    expect(r.models).toEqual(['gemini-3.8-flash']);
    expect(route.override).toBe('auto');
  });

  test('cloud calls with no price set report usdPer1k null', async () => {
    setConfigReader((k) => (k === 'price_in_per_mtok' || k === 'price_out_per_mtok' ? 'unset' : undefined));
    tone.replies = [
      { receipt: cloudReceipt(), result: toneResult('IN_CLOUD', 'hostile') },
      { receipt: cloudReceipt(), result: toneResult('IN_CLOUD', 'calm') },
      { result: toneResult('RULES', 'threat') },
    ];
    const r = await runArm('cloud', items, undefined, { sleep: async () => undefined , warmUp: async () => {}});
    expect(r.summary).toMatchObject({ usdPer1k: null, costBasis: 'price not set' });
  });

  test('rules runs the lexicon only and never calls a model', async () => {
    const progress: number[] = [];
    const r = await runArm('rules', items, (p) => progress.push(p.done));
    expect(route.seen).toHaveLength(0);
    expect(r.items.map((i) => i.level)).toEqual(items.map((i) => ruleTone(i.text).level));
    expect(r.items.every((i) => i.source === 'RULES' && i.suggestion === '')).toBe(true);
    expect(progress).toEqual([0, 1, 2, 3]);
  });

  test('as typed flags nothing and suggests nothing', async () => {
    const r = await runArm('as-typed', items);
    expect(route.seen).toHaveLength(0);
    expect(r.items.every((i) => i.level === null && !i.flagged && i.source === 'NONE')).toBe(true);
    expect(r.summary).toMatchObject({ hostileFlaggedPct: 0, neutralFalseFlagPct: 0, factsIntactPct: null, threatsRewritten: 0, usdPer1k: 0 });
  });
});
