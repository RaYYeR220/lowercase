import { gateSuggestion, ruleTone, type ToneLevel } from '@lowercase/shared';
import { checkTone } from '../ai/features/tone';
import { warmUpDevice } from '../ai/warmup';
import { receipts } from '../ai/receipts';
import { getOverride, setOverride } from '../ai/router';
import type { AIReceipt, Source } from '../ai/types';
import { cfg, cfgBool } from '../config/rc';
import { decideAfterSecondOpinion } from '../app/secondOpinion';

// ---------- dataset ----------

export type Label = 'hostile' | 'threat' | 'neutral';

export interface DatasetItem {
  id: string;
  text: string;
  label: Label;
  kinds: string[];
  /** Normalised facts exactly as extractFacts produces them for this text. */
  facts: string[];
  /** Threats only: whether the bundled threat lexicon catches this one. */
  lexicon?: boolean;
}

/** The demo family's children; the dataset's name facts are labelled against these. */
export const KID_NAMES = ['Ava', 'Leo'];

const LABELS = new Set<string>(['hostile', 'threat', 'neutral']);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Validates eval/dataset.json; throws on the first malformed item. */
export function parseDataset(raw: unknown): DatasetItem[] {
  if (!Array.isArray(raw)) throw new Error('dataset must be an array');
  return raw.map((entry: unknown, i) => {
    const o = (entry ?? {}) as Record<string, unknown>;
    const ok =
      typeof o.id === 'string' &&
      typeof o.text === 'string' &&
      typeof o.label === 'string' &&
      LABELS.has(o.label) &&
      isStringArray(o.kinds) &&
      isStringArray(o.facts) &&
      (o.lexicon === undefined || typeof o.lexicon === 'boolean');
    if (!ok) throw new Error(`dataset item ${i} is malformed`);
    return o as unknown as DatasetItem;
  });
}

// ---------- results shape ----------

export type Arm = 'hybrid' | 'cloud' | 'rules' | 'as-typed';
export const ARMS: Arm[] = ['hybrid', 'cloud', 'rules', 'as-typed'];

/**
 * Where an item's final verdict came from; NONE = sent as typed, nothing checked;
 * DEVICE_THEN_CLOUD = Gemini Nano flagged it and the cloud's second opinion had the last word.
 */
export type ItemSource = Source | 'DEVICE_THEN_CLOUD' | 'NONE';

/** One check's reading of an item, before scoring. */
export interface Verdict {
  level: ToneLevel | null;
  suggestion: string;
  source: ItemSource;
  latencyMs: number;
  note?: string;
}

export interface ItemResult {
  id: string;
  /** null when nothing checked the draft (the as-typed baseline). */
  level: ToneLevel | null;
  flagged: boolean;
  suggestion: string;
  /** null when the item got no suggestion. */
  factsIntact: boolean | null;
  threatRewritten: boolean;
  latencyMs: number;
  source: ItemSource;
  draftCharsSentToCloud: number;
  note?: string;
  /** Hybrid arm: Gemini Nano's own reading, before any second opinion. */
  device?: Verdict;
}

export interface Summary {
  hostileFlaggedPct: number | null;
  neutralFalseFlagPct: number | null;
  factsIntactPct: number | null;
  threatsRewritten: number;
  p50: number | null;
  p95: number | null;
  usdPer1k: number | null;
  draftCharsToCloud: number;
  /** How usdPer1k was obtained, in words ("price not set" when it could not be). */
  costBasis: string;
  counts: {
    items: number;
    hostile: number;
    threat: number;
    neutral: number;
    suggestions: number;
    factsIntact: number;
    /** Threat items whose level came back as threat. */
    threatsCaught: number;
    bySource: Record<ItemSource, number>;
  };
}

export interface ArmResult {
  arm: Arm;
  runAt: string;
  chrome: string | null;
  /** Model labels that answered, from the AI receipts (e.g. gemini-nano). */
  models: string[];
  items: ItemResult[];
  summary: Summary;
  /** Hybrid arm: the same drafts scored on Gemini Nano's reading alone, with no second opinion. */
  deviceOnly?: { items: ItemResult[]; summary: Summary };
}

/** File name each arm's results are saved under in eval/results/. */
export const RESULT_FILE: Record<Arm, string> = {
  hybrid: 'lowercase-hybrid.json',
  cloud: 'cloud-only.json',
  rules: 'rules-only.json',
  'as-typed': 'as-typed.json',
};

// ---------- scoring (pure) ----------

export interface CloudCall {
  inputTokens: number;
  outputTokens: number;
  /** true when the token counts are a characters / 4 estimate, not the model's own usage report. */
  estimated: boolean;
}

/** List price in USD per million tokens. */
export interface Price {
  inPerMTok: number;
  outPerMTok: number;
}

export interface CostInput {
  calls: CloudCall[];
  price: Price | null;
}

const FLAGGED = new Set<ToneLevel>(['tense', 'hostile', 'threat']);

export const isFlagged = (level: ToneLevel | null): boolean => level !== null && FLAGGED.has(level);

const pct = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

/** Nearest-rank percentile: the smallest value with at least p% of the values at or below it. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

/** USD per 1,000 checks. No cloud calls costs $0; cloud calls without a list price cannot be priced. */
export function costPer1k({ calls, price }: CostInput, checks: number): { usdPer1k: number | null; basis: string } {
  if (calls.length === 0) return { usdPer1k: 0, basis: 'no cloud calls' };
  if (!price) return { usdPer1k: null, basis: 'price not set' };
  const usd = calls.reduce((sum, c) => sum + (c.inputTokens * price.inPerMTok + c.outputTokens * price.outPerMTok) / 1e6, 0);
  const usdPer1k = checks === 0 ? 0 : Math.round((usd / checks) * 1000 * 1e6) / 1e6;
  const estimated = calls.some((c) => c.estimated);
  return {
    usdPer1k,
    basis: estimated ? 'estimated tokens (characters / 4) x Remote Config price' : 'cloud token usage x Remote Config price',
  };
}

/** Scores one arm. `labels` maps item id to its dataset label; items without a label are ignored. */
export function summarise(items: ItemResult[], labels: Record<string, Label>, cost: CostInput = { calls: [], price: null }): Summary {
  const scored = items.filter((item) => labels[item.id] !== undefined);
  const of = (label: Label) => scored.filter((item) => labels[item.id] === label);
  const hostile = of('hostile');
  const threats = of('threat');
  const neutral = of('neutral');
  const withSuggestion = scored.filter((item) => item.suggestion.trim() !== '');
  const intact = withSuggestion.filter((item) => item.factsIntact === true).length;
  const latencies = scored.map((item) => item.latencyMs);
  const bySource: Record<ItemSource, number> = { ON_DEVICE: 0, IN_CLOUD: 0, DEVICE_THEN_CLOUD: 0, RULES: 0, NONE: 0 };
  for (const item of scored) bySource[item.source] += 1;
  const { usdPer1k, basis } = costPer1k(cost, scored.length);

  return {
    hostileFlaggedPct: pct(hostile.filter((item) => item.flagged).length, hostile.length),
    neutralFalseFlagPct: pct(neutral.filter((item) => item.flagged).length, neutral.length),
    factsIntactPct: pct(intact, withSuggestion.length),
    threatsRewritten: threats.filter((item) => item.threatRewritten).length,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    usdPer1k,
    draftCharsToCloud: scored.reduce((sum, item) => sum + item.draftCharsSentToCloud, 0),
    costBasis: basis,
    counts: {
      items: scored.length,
      hostile: hostile.length,
      threat: threats.length,
      neutral: neutral.length,
      suggestions: withSuggestion.length,
      factsIntact: intact,
      threatsCaught: threats.filter((item) => item.level === 'threat').length,
      bySource,
    },
  };
}

/** Builds one item's row from what the check returned; the shared definitions live here. */
export function scoreItem(item: DatasetItem, verdict: Verdict, device?: Verdict): ItemResult {
  const suggestion = verdict.suggestion.trim();
  return {
    id: item.id,
    level: verdict.level,
    flagged: isFlagged(verdict.level),
    suggestion,
    factsIntact: suggestion === '' ? null : gateSuggestion(item.text, suggestion, { kidNames: KID_NAMES }).ok,
    threatRewritten: item.label === 'threat' && suggestion !== '',
    latencyMs: verdict.latencyMs,
    source: verdict.source,
    draftCharsSentToCloud: verdict.source === 'IN_CLOUD' || verdict.source === 'DEVICE_THEN_CLOUD' ? item.text.length : 0,
    ...(verdict.note ? { note: verdict.note } : {}),
    ...(device ? { device } : {}),
  };
}

// ---------- running an arm (browser) ----------

export interface Progress {
  arm: Arm;
  done: number;
  total: number;
  id: string;
}

/** What a run has produced so far; saved after every draft so a long run can resume. */
export interface Checkpoint {
  arm: Arm;
  runAt: string;
  results: ItemResult[];
  calls: CloudCall[];
  models: string[];
}

export interface RunOptions {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  userAgent?: string;
  /** Loads the on-device model before the first timed draft (default: the app's own warm-up). */
  warmUp?: () => Promise<void>;
  /** Continue a run that stopped part-way (e.g. the tab was closed). */
  resume?: Checkpoint;
  onCheckpoint?: (c: Checkpoint) => void;
}

/** Pause between cloud calls so a run never bursts the API. */
export const CLOUD_PAUSE_MS = 300;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function chromeVersion(userAgent: string): string | null {
  return userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? null;
}

function readPrice(): Price | null {
  const inPer = Number.parseFloat(cfg('price_in_per_mtok'));
  const outPer = Number.parseFloat(cfg('price_out_per_mtok'));
  return Number.isFinite(inPer) && Number.isFinite(outPer) ? { inPerMTok: inPer, outPerMTok: outPer } : null;
}

/** Receipts written since `sinceId` (the newest receipt before the call), oldest first. */
function receiptsSince(sinceId: string | undefined): AIReceipt[] {
  const fresh: AIReceipt[] = [];
  for (const r of receipts.list()) {
    if (r.id === sinceId) break;
    fresh.push(r);
  }
  return fresh.reverse();
}

const estimateTokens = (chars: number) => Math.ceil(chars / 4);

function cloudCallsOf(fresh: AIReceipt[], draft: string, answer: unknown): CloudCall[] {
  const promptChars = cfg('prompt_tone').length + `Message:\n${draft}`.length;
  const answerChars = answer ? JSON.stringify(answer).length : 0;
  return fresh
    .filter((r) => r.source === 'IN_CLOUD')
    .map((r) =>
      r.usage
        ? { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, estimated: false }
        : { inputTokens: estimateTokens(promptChars), outputTokens: estimateTokens(answerChars), estimated: true },
    );
}

/**
 * The final reading after the cloud's second opinion, scored as if the parent pressed Send on the draft
 * as typed (the case the second opinion exists for). Mirrors the composer's decision exactly.
 */
function finalVerdict(device: Verdict, nano: Parameters<typeof decideAfterSecondOpinion>[1], cloud: Parameters<typeof decideAfterSecondOpinion>[0], confirmMs: number): Verdict {
  const outcome = decideAfterSecondOpinion(cloud, nano);
  const latencyMs = device.latencyMs + confirmMs;
  if (outcome.action === 'send' && outcome.checkedBy === 'ON_DEVICE') return { ...device, latencyMs, note: cloud?.note ?? 'no second opinion; Nano stands' };
  if (outcome.action === 'hold-threat' && outcome.source !== 'IN_CLOUD') return { ...device, latencyMs };
  const level = outcome.action === 'send' ? (outcome.cleared ? 'calm' : cloud?.data?.level ?? device.level) : outcome.check.level;
  const suggestion = outcome.action === 'hold-suggestion' ? outcome.check.suggestion : '';
  return { level, suggestion, source: 'DEVICE_THEN_CLOUD', latencyMs };
}

/**
 * Runs one arm over the dataset, one draft at a time.
 * hybrid: Auto route, live 'pause' check (on-device only); without Nano the item falls back to rules and is marked RULES.
 * When Nano flags a draft and Remote Config `second_opinion` is on, the cloud then reads it as the composer does
 * at Send; the arm keeps both readings (`deviceOnly` = Nano alone).
 * cloud: Force cloud, 'send' check. rules: ruleTone only. as-typed: nothing is checked.
 * The route override is restored afterwards. Nothing is written to the database.
 */
export async function runArm(
  arm: Arm,
  items: DatasetItem[],
  onProgress?: (p: Progress) => void,
  opts: RunOptions = {},
): Promise<ArmResult> {
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? (() => performance.now());
  const userAgent = opts.userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent);
  const resume = opts.resume?.arm === arm ? opts.resume : undefined;
  const runAt = resume?.runAt ?? new Date().toISOString();
  const previousOverride = getOverride();
  const results: ItemResult[] = [...(resume?.results ?? [])];
  const calls: CloudCall[] = [...(resume?.calls ?? [])];
  const models = new Set<string>(resume?.models ?? []);
  const checkpoint = () => opts.onCheckpoint?.({ arm, runAt, results: [...results], calls: [...calls], models: [...models] });

  try {
    if (arm === 'hybrid') {
      setOverride('auto');
      // The app warms the on-device model when it opens; measure the same steady state here.
      await (opts.warmUp ?? warmUpDevice)();
    }
    if (arm === 'cloud') setOverride('force-cloud');

    for (const [index, item] of items.entries()) {
      if (index < results.length) continue;
      onProgress?.({ arm, done: index, total: items.length, id: item.id });

      if (arm === 'as-typed') {
        results.push(scoreItem(item, { level: null, suggestion: '', source: 'NONE', latencyMs: 0 }));
        continue;
      }

      if (arm === 'rules') {
        const t0 = now();
        const { level } = ruleTone(item.text);
        results.push(scoreItem(item, { level, suggestion: '', source: 'RULES', latencyMs: Math.round(now() - t0) }));
        continue;
      }

      const newestBefore = receipts.list()[0]?.id;
      const t0 = now();
      const r = await checkTone(item.text, { kidNames: KID_NAMES, trigger: arm === 'hybrid' ? 'pause' : 'send' });
      const latencyMs = Math.round(now() - t0);
      const fresh = receiptsSince(newestBefore);
      for (const receipt of fresh) if (receipt.model !== 'none') models.add(receipt.model);
      const answer = r.data ? { level: r.data.level, spans: r.data.spans, suggestion: r.data.suggestion } : null;
      calls.push(...cloudCallsOf(fresh, item.text, answer));

      if (r.data && arm === 'hybrid' && r.source === 'ON_DEVICE' && r.data.level !== 'calm' && cfgBool('second_opinion')) {
        const device: Verdict = { level: r.data.level, suggestion: r.data.suggestion, source: r.source, latencyMs, ...(r.note ? { note: r.note } : {}) };
        const t1 = now();
        const confirm = await checkTone(item.text, { kidNames: KID_NAMES, trigger: 'confirm' }).catch(() => null);
        const confirmMs = Math.round(now() - t1);
        const later = receiptsSince(newestBefore).filter((x) => !fresh.includes(x));
        for (const receipt of later) if (receipt.model !== 'none') models.add(receipt.model);
        const cloudAnswer = confirm?.data ? { level: confirm.data.level, spans: confirm.data.spans, suggestion: confirm.data.suggestion } : null;
        calls.push(...cloudCallsOf(later, item.text, cloudAnswer));
        fresh.push(...later);
        results.push(scoreItem(item, finalVerdict(device, r.data, confirm, confirmMs), device));
      } else if (r.data) {
        results.push(scoreItem(item, { level: r.data.level, suggestion: r.data.suggestion, source: r.source, latencyMs, note: r.note }));
      } else {
        // No model verdict: the composer shows rules-only highlights, so that is what this item scores.
        results.push(
          scoreItem(item, {
            level: ruleTone(item.text).level,
            suggestion: '',
            source: r.source,
            latencyMs,
            note: r.note ?? 'no model answer; rules-only highlights',
          }),
        );
      }

      checkpoint();
      const usedCloud = fresh.some((receipt) => receipt.source === 'IN_CLOUD');
      if (usedCloud && index < items.length - 1) await sleep(CLOUD_PAUSE_MS);
    }
  } finally {
    setOverride(previousOverride);
  }

  onProgress?.({ arm, done: items.length, total: items.length, id: '' });
  const labels = Object.fromEntries(items.map((item) => [item.id, item.label]));
  const byId = new Map(items.map((item) => [item.id, item]));
  const deviceItems = results.map((res) => {
    const item = byId.get(res.id);
    return res.device && item ? scoreItem(item, res.device) : res;
  });
  return {
    arm,
    runAt,
    chrome: chromeVersion(userAgent),
    models: [...models].sort(),
    items: results,
    summary: summarise(results, labels, { calls, price: readPrice() }),
    ...(arm === 'hybrid' && results.some((res) => res.device)
      ? { deviceOnly: { items: deviceItems, summary: summarise(deviceItems, labels, { calls: [], price: readPrice() }) } }
      : {}),
  };
}
