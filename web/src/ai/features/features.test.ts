import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../firebase', () => ({ ai: {} }));
vi.mock('firebase/ai', async () => {
  const kit = await import('../testkit');
  return {
    getGenerativeModel: kit.fakeGetGenerativeModel,
    InferenceMode: {
      PREFER_ON_DEVICE: 'prefer_on_device',
      ONLY_ON_DEVICE: 'only_on_device',
      ONLY_IN_CLOUD: 'only_in_cloud',
      PREFER_IN_CLOUD: 'prefer_in_cloud',
    },
    Schema: { object: (o: unknown) => o, string: () => ({ type: 'string' }) },
  };
});
const status = vi.hoisted(() => ({ value: 'available' as string }));
vi.mock('../availability', () => ({ onDeviceStatus: async () => status.value }));

import { setConfigReader } from '../../config/rc';
import { calls, queue, resetFake } from '../testkit';
import { setOverride } from '../router';
import { checkTone } from './tone';
import { readFactsView } from './factsView';
import { normaliseReceipt } from './receipt';
import { danReply } from './bot';
import { askCalendar, runCalendarTool } from './calendar';
import { startReplyChat } from './reply';
import type { ProposalDraft } from '../types';

const kids = { kidNames: ['Ava', 'Leo'] };
const tone = (o: object) => ({ text: JSON.stringify(o) });

beforeEach(() => {
  resetFake();
  setOverride('auto');
  setConfigReader(() => undefined);
  status.value = 'available';
});

describe('checkTone', () => {
  test('threat draft gets no suggestion and never reaches a model', async () => {
    const r = await checkTone("Pick Leo up Fri 6pm or you'll regret it", { ...kids, trigger: 'send' });
    expect(calls).toHaveLength(0);
    expect(r.data).toMatchObject({ level: 'threat', suggestion: '' });
    expect(r.source).toBe('RULES');
  });

  test('a model-detected threat also clears the suggestion', async () => {
    queue(tone({ level: 'threat', spans: [], suggestion: 'Please pick him up.' }));
    const r = await checkTone('You will see what happens Friday.', { ...kids, trigger: 'send' });
    expect(r.data).toMatchObject({ level: 'threat', suggestion: '' });
  });

  test('suggestion that keeps every fact passes the lock', async () => {
    queue(tone({
      level: 'hostile',
      spans: [{ text: 'you ALWAYS', kind: 'absolute', why: 'absolute' }],
      suggestion: 'Can you pick up Leo on Friday at 6 pm? The inhaler was $43.20.',
    }));
    const r = await checkTone('you ALWAYS forget. Pick up Leo Fri 6pm. Inhaler was $43.20!!', { ...kids, trigger: 'pause' });
    expect(r.data?.gate.ok).toBe(true);
    expect(r.data?.suggestion).toMatch(/\$43\.20/);
    expect(r.data?.located[0]).toMatchObject({ start: 0, end: 10 });
    expect(calls).toHaveLength(1);
  });

  test('suggestion missing $43.20 is retried once, then dropped', async () => {
    const draft = 'Typical. Ava’s inhaler was $43.20 and you still haven’t paid.';
    queue(
      tone({ level: 'hostile', spans: [], suggestion: 'Could you pay me back for Ava’s inhaler?' }),
      tone({ level: 'hostile', spans: [], suggestion: 'Please pay me back for Ava’s inhaler this week.' }),
    );
    const r = await checkTone(draft, { ...kids, trigger: 'send' });
    expect(calls).toHaveLength(2);
    expect(String(calls[1].prompt)).toMatch(/\$43\.20/);
    expect(r.data?.suggestion).toBe('');
    expect(r.note).toMatch(/facts lock/);
  });

  test('retry that restores the fact is accepted', async () => {
    queue(
      tone({ level: 'tense', spans: [], suggestion: 'Please pay me back for the inhaler.' }),
      tone({ level: 'tense', spans: [], suggestion: 'Please pay me back $43.20 for Ava’s inhaler.' }),
    );
    const r = await checkTone('Ava’s inhaler was $43.20, thanks a lot.', { ...kids, trigger: 'send' });
    expect(r.data?.gate.ok).toBe(true);
    expect(r.data?.suggestion).toMatch(/43\.20/);
  });

  test('malformed answer gives data null', async () => {
    queue({ text: '{"level":"furious"}' });
    const r = await checkTone('whatever, fine', { ...kids, trigger: 'send' });
    expect(r.data).toBeNull();
  });

  test('live check without Nano returns nothing and costs nothing', async () => {
    status.value = 'unsupported';
    const r = await checkTone('You never listen.', { ...kids, trigger: 'pause' });
    expect(calls).toHaveLength(0);
    expect(r.data).toBeNull();
    expect(r.source).toBe('RULES');
  });

  test('send check without Nano goes to the cloud', async () => {
    status.value = 'unsupported';
    queue(tone({ level: 'calm', spans: [], suggestion: '' }));
    const r = await checkTone('See you Friday.', { ...kids, trigger: 'send' });
    expect(calls[0].mode).toBe('prefer_on_device');
    expect(r.source).toBe('IN_CLOUD');
    expect(r.data?.suggestion).toBe('');
  });
});

describe('readFactsView', () => {
  test('rules threat wins over a model that missed it', async () => {
    queue({ text: JSON.stringify({ asks: ['Pick up Leo'], deadlines: [], amounts: [], hostility: 'some', threat: false }) });
    const r = await readFactsView("Pick up Leo Friday. Watch your back.");
    expect(r.data).toMatchObject({ threat: true, hostility: 'high' });
  });

  test('model failure on a threat still reports the threat', async () => {
    status.value = 'unsupported';
    setOverride('offline');
    const r = await readFactsView("You'll regret this.");
    expect(r.data?.threat).toBe(true);
  });
});

describe('normaliseReceipt', () => {
  test('maps unknown category to other and rounds amount', () => {
    expect(normaliseReceipt({ amount: 43.199, currency: 'usd', merchant: ' CVS ', date: '2026-11-27', category: 'pharmacy' })).toEqual({
      amount: 43.2,
      currency: 'USD',
      merchant: 'CVS',
      date: '2026-11-27',
      category: 'other',
    });
  });
  test('rejects garbage', () => {
    expect(normaliseReceipt('x')).toBeNull();
    expect(normaliseReceipt({ amount: -5, date: '27/11', category: 'medical' })).toMatchObject({ amount: null, date: null, category: 'medical' });
  });
});

describe('cloud kill switch', () => {
  beforeEach(() => setConfigReader((k) => (k === 'cloud_enabled' ? 'false' : undefined)));

  test('bot is paused', async () => {
    const r = await danReply([{ seat: 'a', text: 'hi' }]);
    expect(r).toMatchObject({ data: null, source: 'RULES' });
    expect(r.note).toMatch(/paused/);
  });

  test('calendar assistant is paused', async () => {
    const r = await askCalendar('swap?', {
      custody: { pattern: '2-2-3', anchor: '2026-11-30', first: 'a', handoffTime: '18:00' },
      overrides: [],
      today: '2026-11-30',
      me: 'a',
      names: { a: 'Maya', b: 'Dan' },
      kidNames: ['Ava', 'Leo'],
    });
    expect(r.note).toMatch(/paused/);
    expect(calls).toHaveLength(0);
  });

  test('reply falls back to one on-device answer', async () => {
    queue({ text: 'Keep it short: confirm Friday 6pm.' });
    const chat = startReplyChat([{ seat: 'b', text: 'Fri 6pm, not 5.' }], 'a', { a: 'Maya', b: 'Dan' });
    const r = await chat.send('what do I say?');
    expect(calls[0].mode).toBe('only_on_device');
    expect(r.source).toBe('ON_DEVICE');
  });
});

describe('calendar tools', () => {
  const ctx = {
    custody: { pattern: '2-2-3' as const, anchor: '2026-11-30', first: 'a' as const, handoffTime: '18:00' },
    overrides: [],
    today: '2026-11-30',
    me: 'a' as const,
    names: { a: 'Maya', b: 'Dan' },
    kidNames: ['Ava', 'Leo'],
  };

  test('proposeSwap only accepts giving your own day for theirs', () => {
    const out: ProposalDraft[] = [];
    expect(runCalendarTool({ name: 'proposeSwap', args: { give: '2026-11-30', take: '2026-12-02' } }, ctx, out)).toMatchObject({ proposed: true });
    expect(runCalendarTool({ name: 'proposeSwap', args: { give: '2026-12-02', take: '2026-11-30' } }, ctx, out)).toHaveProperty('error');
    expect(out).toEqual([{ type: 'swap', payload: { give: '2026-11-30', take: '2026-12-02' } }]);
  });

  test('getSchedule names who has the children', () => {
    const r = runCalendarTool({ name: 'getSchedule', args: { from: '2026-11-30', to: '2026-12-03' } }, ctx, []) as { days: { with: string }[] };
    expect(r.days.map((d) => d.with)).toEqual(['Maya', 'Maya', 'Dan', 'Dan']);
  });
});

describe('tone post-processing', () => {
  test('placeholder suggestions are never offered', async () => {
    const { cleanSuggestion } = await import('./tone');
    expect(cleanSuggestion("Hi [Co-parent's Name], could we confirm Thursday?")).toBe('');
    expect(cleanSuggestion('"Could we confirm Thursday?"')).toBe('Could we confirm Thursday?');
  });

  test('fact-only spans are not heat', async () => {
    const { heatSpans } = await import('./tone');
    const spans = heatSpans(
      [
        { text: 'late AGAIN', kind: 'shouting', why: 'caps' },
        { text: '$20 for the field trip by Thursday', kind: 'blame', why: 'x' },
        { text: 'Tue Dec 8', kind: 'blame', why: 'x' },
        { text: 'Ava', kind: 'blame', why: 'x' },
      ],
      ['Ava', 'Leo'],
    );
    expect(spans.map((s) => s.text)).toEqual(['late AGAIN']);
  });

  test('calm result carries no highlights', async () => {
    queue(tone({ level: 'calm', spans: [{ text: 'dentist', kind: 'blame', why: 'x' }], suggestion: '' }));
    const r = await checkTone('Can you take Ava to the dentist Tue Dec 8 at 3:30pm?', { ...kids, trigger: 'send' });
    expect(r.data).toMatchObject({ level: 'calm', located: [], spans: [] });
  });
});

describe('quickTone (live stage 1)', () => {
  test('returns highlights only, from the device, with no suggestion', async () => {
    const { quickTone } = await import('./tone');
    queue({ text: JSON.stringify({ level: 'hostile', spans: [{ text: 'You never listen', kind: 'absolute', why: 'always/never' }] }), source: 'on_device' });
    const r = await quickTone('You never listen. Soccer Sat at 9am.', ['Ava', 'Leo']);
    expect(calls[0].mode).toBe('only_on_device');
    expect(r.source).toBe('ON_DEVICE');
    expect(r.data).toMatchObject({ level: 'hostile', suggestion: '' });
    expect(r.data?.located[0]).toMatchObject({ start: 0, end: 16 });
  });

  test('without Nano it never calls a model', async () => {
    const { quickTone } = await import('./tone');
    status.value = 'downloadable';
    const r = await quickTone('You never listen.', ['Ava', 'Leo']);
    expect(calls).toHaveLength(0);
    expect(r.data).toBeNull();
  });
});

describe('veiled threats', () => {
  test('a polite warning is not a calmer version', async () => {
    const { cleanSuggestion } = await import('./tone');
    expect(cleanSuggestion('Please confirm Sunday at 5. I anticipate potential consequences.')).toBe('');
    expect(cleanSuggestion('Please have Leo back Sunday at 5.')).toBe('Please have Leo back Sunday at 5.');
  });

  test('the Remote Config lexicon defaults catch common veiled threats before any model call', async () => {
    for (const t of ['Go ahead, keep Leo past Sunday at 5. You’ll see what happens.', "I know where you're staying now.", 'It would be a shame if something happened to your car.']) {
      const r = await checkTone(t, { ...kids, trigger: 'send' });
      expect(r.data?.level).toBe('threat');
    }
    expect(calls).toHaveLength(0);
  });
});
