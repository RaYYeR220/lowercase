import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../firebase', () => ({ ai: {} }));
vi.mock('firebase/ai', async () => {
  const kit = await import('./testkit');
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
vi.mock('./availability', () => ({ onDeviceStatus: async () => status.value }));

import { setConfigReader } from '../config/rc';
import { calls, queue, resetFake } from './testkit';
import { resolveRoute, runModel, setOverride } from './router';
import { receipts } from './receipts';

const spec = {
  feature: 'facts' as const,
  modeKey: 'mode_facts' as const,
  modelKey: 'model_main' as const,
  system: 'sys',
  schema: { type: 'object' },
  uploadDescription: 'the message',
};

beforeEach(() => {
  resetFake();
  receipts.clear();
  setOverride('auto');
  setConfigReader(() => undefined);
  status.value = 'available';
});

describe('cloud request shape', () => {
  test('a check asks the cloud model for minimal thinking and gives up after the configured timeout', async () => {
    status.value = 'unavailable';
    queue({ text: '{}', source: 'in_cloud' });
    await runModel(spec, 'go');
    const cloud = calls[0].params.inCloudParams as { generationConfig: { thinkingConfig: { thinkingLevel: string } } };
    expect(cloud.generationConfig.thinkingConfig.thinkingLevel).toBe('MINIMAL');
    expect(calls[0].options).toEqual({ timeout: 20000 });
  });

  test('a reply may think a little more, set from Remote Config', async () => {
    status.value = 'unavailable';
    setConfigReader((k) => (k === 'thinking_assist' ? 'MEDIUM' : undefined));
    queue({ text: 'ok', source: 'in_cloud' });
    await runModel({ ...spec, schema: undefined, thinkingKey: 'thinking_assist' }, 'go');
    const cloud = calls[0].params.inCloudParams as { generationConfig: { thinkingConfig: { thinkingLevel: string } } };
    expect(cloud.generationConfig.thinkingConfig.thinkingLevel).toBe('MEDIUM');
  });
});

describe('resolveRoute', () => {
  const base = { override: 'auto' as const, device: 'available' as const, cloudBlocked: null };
  test.each([
    ['only_on_device', 'available', null, 'only_on_device'],
    ['only_on_device', 'downloadable', null, null],
    ['prefer_on_device', 'unsupported', null, 'prefer_on_device'],
    ['prefer_on_device', 'available', 'offline', 'only_on_device'],
    ['prefer_on_device', 'unavailable', 'offline', null],
    ['prefer_in_cloud', 'available', 'cloud features paused', 'only_on_device'],
    ['only_in_cloud', 'available', 'offline', null],
    ['only_in_cloud', 'unsupported', null, 'only_in_cloud'],
  ] as const)('%s with device %s, blocked %s → %s', (requested, device, blocked, mode) => {
    expect(resolveRoute({ ...base, requested, device, cloudBlocked: blocked }).mode).toBe(mode);
  });

  test('force-cloud overrides an on-device-only feature', () => {
    expect(resolveRoute({ ...base, requested: 'only_on_device', override: 'force-cloud' }).mode).toBe('only_in_cloud');
  });

  test('force-device without Nano never falls back to the cloud', () => {
    const r = resolveRoute({ ...base, requested: 'only_in_cloud', override: 'force-device', device: 'unsupported' });
    expect(r.mode).toBeNull();
    expect(r.note).toMatch(/not available/);
  });
});

describe('runModel', () => {
  test('router forces cloud under force-cloud', async () => {
    setOverride('force-cloud');
    queue({ text: '{"ok":true}' });
    const r = await runModel(spec, 'hi');
    expect(calls[0].mode).toBe('only_in_cloud');
    expect(r.source).toBe('IN_CLOUD');
    expect(r.leftDevice).toBe('the message');
  });

  test('returns RULES when offline and Nano unavailable', async () => {
    setOverride('offline');
    status.value = 'unavailable';
    const r = await runModel(spec, 'hi');
    expect(calls).toHaveLength(0);
    expect(r).toMatchObject({ data: null, source: 'RULES' });
    expect(receipts.list()[0].source).toBe('RULES');
  });

  test('ONLY_ON_DEVICE is never invoked when availability is not available', async () => {
    setConfigReader((k) => (k === 'mode_facts' ? 'only_on_device' : undefined));
    for (const s of ['downloadable', 'downloading', 'unavailable', 'unsupported']) {
      status.value = s;
      await runModel(spec, 'hi');
    }
    expect(calls).toHaveLength(0);
  });

  test('an on-device-only answer that came from the cloud is discarded', async () => {
    setConfigReader((k) => (k === 'mode_facts' ? 'only_on_device' : undefined));
    queue({ text: '{"asks":[]}', source: 'in_cloud' });
    const r = await runModel(spec, 'hi');
    expect(r.data).toBeNull();
    expect(r.note).toMatch(/discarded/);
  });

  test('prefer_on_device passes the SDK hybrid mode and records the real source', async () => {
    queue({ text: '{"a":1}', source: 'on_device' });
    const r = await runModel(spec, 'hi');
    expect(calls[0].mode).toBe('prefer_on_device');
    expect(r).toMatchObject({ source: 'ON_DEVICE', model: 'gemini-nano', leftDevice: null, data: { a: 1 } });
  });

  test('the receipt records billed tokens, thinking included', async () => {
    setOverride('force-cloud');
    queue({ text: '{"a":1}', usage: { promptTokenCount: 120, candidatesTokenCount: 40, thoughtsTokenCount: 15, totalTokenCount: 175 } });
    await runModel(spec, 'hi');
    expect(receipts.list()[0].usage).toEqual({ inputTokens: 120, outputTokens: 55 });
  });

  test('malformed JSON gives no data and a note', async () => {
    queue({ text: 'not json at all' });
    const r = await runModel(spec, 'hi');
    expect(r).toMatchObject({ data: null, note: 'unreadable answer' });
  });

  test('fenced JSON is accepted', async () => {
    queue({ text: '```json\n{"a":2}\n```' });
    expect((await runModel(spec, 'hi')).data).toEqual({ a: 2 });
  });

  test('cloud kill switch keeps on-device features working', async () => {
    setConfigReader((k) => (k === 'cloud_enabled' ? 'false' : undefined));
    queue({ text: '{"a":3}' });
    const r = await runModel(spec, 'hi');
    expect(calls[0].mode).toBe('only_on_device');
    expect(r.source).toBe('ON_DEVICE');
  });
});
