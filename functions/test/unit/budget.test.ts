import { describe, expect, test, vi } from 'vitest';
import type { RemoteConfigParameter, RemoteConfigTemplate } from 'firebase-admin/remote-config';
import { GUARD_MARKER, applyBudgetAlert, decideKillSwitch, shouldDegrade, type RemoteConfigPort } from '../../src/budget.js';

const alert = (costAmount: unknown, budgetAmount: unknown) => ({
  budgetDisplayName: 'lowercase',
  alertThresholdExceeded: 1.0,
  costAmount,
  costIntervalStart: '2026-11-01T07:00:00Z',
  budgetAmount,
  budgetAmountType: 'SPECIFIED_AMOUNT',
  currencyCode: 'USD',
});

function fakeRc(template: Partial<RemoteConfigTemplate>) {
  const state = { template: structuredClone({ conditions: [], parameters: {}, parameterGroups: {}, etag: 'etag-1', ...template }) as RemoteConfigTemplate };
  const port = {
    getTemplate: vi.fn(async () => structuredClone(state.template)),
    publishTemplate: vi.fn(async (t: RemoteConfigTemplate) => {
      state.template = structuredClone(t);
      return t;
    }),
  } satisfies RemoteConfigPort;
  return { port, state };
}

describe('shouldDegrade', () => {
  test.each([
    ['cost below budget', alert(10.5, 25), false],
    ['cost equal to budget', alert(25, 25), true],
    ['cost above budget', alert(30.42, 25), true],
    ['zero spend on zero budget', alert(0, 0), false],
    ['missing costAmount', { budgetAmount: 25 }, false],
    ['missing budgetAmount', { costAmount: 30 }, false],
    ['numbers as strings', alert('30', '25'), false],
    ['NaN cost', alert(Number.NaN, 25), false],
    ['null payload', null, false],
    ['string payload', 'over budget', false],
  ])('%s', (_, payload, expected) => {
    expect(shouldDegrade(payload)).toBe(expected);
  });
});

describe('applyBudgetAlert', () => {
  test('cost below budget leaves Remote Config untouched', async () => {
    const { port, state } = fakeRc({ parameters: { cloud_enabled: { defaultValue: { value: 'true' }, valueType: 'BOOLEAN' } } });
    const before = structuredClone(state.template);
    await expect(applyBudgetAlert(alert(12, 25), port)).resolves.toBe('unchanged');
    expect(port.publishTemplate).not.toHaveBeenCalled();
    expect(state.template).toEqual(before);
  });

  test('malformed payload leaves Remote Config untouched', async () => {
    const { port } = fakeRc({});
    await expect(applyBudgetAlert({ hello: 'world' }, port)).resolves.toBe('unchanged');
    expect(port.getTemplate).not.toHaveBeenCalled();
    expect(port.publishTemplate).not.toHaveBeenCalled();
  });

  test('over budget flips cloud_enabled to "false", marks it as the guard\'s pause and keeps every other parameter', async () => {
    const { port, state } = fakeRc({
      parameters: {
        cloud_enabled: { defaultValue: { value: 'true' }, valueType: 'BOOLEAN', description: 'kill switch' },
        model_main: { defaultValue: { value: 'gemini-3.8-flash' }, valueType: 'STRING' },
      },
    });
    await expect(applyBudgetAlert(alert(25.01, 25), port)).resolves.toBe('degraded');
    expect(port.publishTemplate).toHaveBeenCalledTimes(1);
    expect(state.template.parameters.cloud_enabled).toEqual({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: 'paused by budget guard' });
    expect(state.template.parameters.model_main).toEqual({ defaultValue: { value: 'gemini-3.8-flash' }, valueType: 'STRING' });
    expect(state.template.etag).toBe('etag-1');
  });

  test('over budget creates cloud_enabled when the template has none', async () => {
    const { port, state } = fakeRc({ parameters: { model_lite: { defaultValue: { value: 'gemini-3.5-flash-lite' } } } });
    await expect(applyBudgetAlert(alert(40, 25), port)).resolves.toBe('degraded');
    expect(state.template.parameters.cloud_enabled).toEqual({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: GUARD_MARKER });
    expect(state.template.parameters.model_lite).toEqual({ defaultValue: { value: 'gemini-3.5-flash-lite' } });
  });

  test('already degraded: no new template version', async () => {
    const { port } = fakeRc({ parameters: { cloud_enabled: { defaultValue: { value: 'false' }, valueType: 'BOOLEAN' } } });
    await expect(applyBudgetAlert(alert(50, 25), port)).resolves.toBe('already-degraded');
    expect(port.getTemplate).toHaveBeenCalledTimes(1);
    expect(port.publishTemplate).not.toHaveBeenCalled();
  });

  test('a new month under budget lifts the guard\'s own pause and clears the marker', async () => {
    const { port, state } = fakeRc({
      parameters: {
        cloud_enabled: { defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: GUARD_MARKER },
        model_main: { defaultValue: { value: 'gemini-3.8-flash' }, valueType: 'STRING' },
      },
    });
    await expect(applyBudgetAlert(alert(0.37, 25), port)).resolves.toBe('restored');
    expect(port.publishTemplate).toHaveBeenCalledTimes(1);
    expect(state.template.parameters.cloud_enabled).toEqual({ defaultValue: { value: 'true' }, valueType: 'BOOLEAN' });
    expect(state.template.parameters.model_main).toEqual({ defaultValue: { value: 'gemini-3.8-flash' }, valueType: 'STRING' });
  });

  test('under budget never turns on a switch someone set to "false" by hand', async () => {
    const { port, state } = fakeRc({ parameters: { cloud_enabled: { defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: 'off for maintenance' } } });
    const before = structuredClone(state.template);
    await expect(applyBudgetAlert(alert(0.37, 25), port)).resolves.toBe('unchanged');
    expect(port.publishTemplate).not.toHaveBeenCalled();
    expect(state.template).toEqual(before);
  });

  test('over budget on a switch already off by hand adds no marker, so it is never turned back on', async () => {
    const { port, state } = fakeRc({ parameters: { cloud_enabled: { defaultValue: { value: 'false' }, valueType: 'BOOLEAN' } } });
    await expect(applyBudgetAlert(alert(30, 25), port)).resolves.toBe('already-degraded');
    await expect(applyBudgetAlert(alert(1, 25), port)).resolves.toBe('unchanged');
    expect(port.publishTemplate).not.toHaveBeenCalled();
    expect(state.template.parameters.cloud_enabled).toEqual({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN' });
  });

  test('finds cloud_enabled inside a parameter group (as the shipped template keeps it) and never duplicates it', async () => {
    const safety = {
      cloud_enabled: { defaultValue: { value: 'true' }, valueType: 'BOOLEAN' },
      threat_lexicon: { defaultValue: { value: '[]' }, valueType: 'STRING' },
    } satisfies Record<string, RemoteConfigParameter>;
    const { port, state } = fakeRc({
      parameters: {},
      parameterGroups: { Safety: { parameters: structuredClone(safety) }, Models: { parameters: { model_main: { defaultValue: { value: 'm' } } } } },
    });

    await expect(applyBudgetAlert(alert(26, 25), port)).resolves.toBe('degraded');
    expect(state.template.parameters).toEqual({});
    expect(state.template.parameterGroups.Safety!.parameters.cloud_enabled).toEqual({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: GUARD_MARKER });

    await expect(applyBudgetAlert(alert(26, 25), port)).resolves.toBe('already-degraded');
    await expect(applyBudgetAlert(alert(2, 25), port)).resolves.toBe('restored');
    expect(state.template.parameters).toEqual({});
    expect(state.template.parameterGroups.Safety!.parameters).toEqual(safety);
    expect(state.template.parameterGroups.Models!.parameters).toEqual({ model_main: { defaultValue: { value: 'm' } } });
    expect(port.publishTemplate).toHaveBeenCalledTimes(2);
  });
});

describe('decideKillSwitch', () => {
  const on: RemoteConfigParameter = { defaultValue: { value: 'true' }, valueType: 'BOOLEAN' };
  const pausedByGuard: RemoteConfigParameter = { defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: 'paused by budget guard' };
  const offByHand: RemoteConfigParameter = { defaultValue: { value: 'false' }, valueType: 'BOOLEAN' };
  const offByHandWithNote: RemoteConfigParameter = { ...offByHand, description: 'Cloud AI features on/off. Paused by budget guard when spend reaches the budget.' };

  test('the marker is exactly "paused by budget guard"', () => {
    expect(GUARD_MARKER).toBe('paused by budget guard');
  });

  test.each([
    ['over budget, cloud on: disable', alert(25, 25), on, 'disable'],
    ['over budget, already off (by the guard): nothing', alert(30, 25), pausedByGuard, 'none'],
    ['under budget, paused by the guard: enable', alert(0.4, 25), pausedByGuard, 'enable'],
    ['under budget, off by hand (no marker): nothing', alert(0.4, 25), offByHand, 'none'],
    ['under budget, cloud on: nothing', alert(3, 25), on, 'none'],
    ['over budget, off by hand: nothing', alert(30, 25), offByHand, 'none'],
    ['over budget, no parameter yet: disable', alert(26, 25), undefined, 'disable'],
    ['under budget, no parameter: nothing', alert(1, 25), undefined, 'none'],
    ['a description that only mentions the guard is not the marker', alert(1, 25), offByHandWithNote, 'none'],
    ['malformed notification, paused by the guard: nothing', { costAmount: '0', budgetAmount: 25 }, pausedByGuard, 'none'],
    ['zero budget, paused by the guard: nothing', alert(0, 0), pausedByGuard, 'none'],
  ] as const)('%s', (_, payload, current, expected) => {
    expect(decideKillSwitch(payload, current)).toBe(expected);
  });
});
