import { describe, expect, test, vi } from 'vitest';
import type { RemoteConfigTemplate } from 'firebase-admin/remote-config';
import { applyBudgetAlert, shouldDegrade, type RemoteConfigPort } from '../../src/budget.js';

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
    expect(port.getTemplate).not.toHaveBeenCalled();
    expect(port.publishTemplate).not.toHaveBeenCalled();
    expect(state.template).toEqual(before);
  });

  test('malformed payload leaves Remote Config untouched', async () => {
    const { port } = fakeRc({});
    await expect(applyBudgetAlert({ hello: 'world' }, port)).resolves.toBe('unchanged');
    expect(port.getTemplate).not.toHaveBeenCalled();
    expect(port.publishTemplate).not.toHaveBeenCalled();
  });

  test('over budget flips cloud_enabled to "false" and keeps every other parameter', async () => {
    const { port, state } = fakeRc({
      parameters: {
        cloud_enabled: { defaultValue: { value: 'true' }, valueType: 'BOOLEAN', description: 'kill switch' },
        model_main: { defaultValue: { value: 'gemini-3.8-flash' }, valueType: 'STRING' },
      },
    });
    await expect(applyBudgetAlert(alert(25.01, 25), port)).resolves.toBe('degraded');
    expect(port.publishTemplate).toHaveBeenCalledTimes(1);
    expect(state.template.parameters.cloud_enabled).toEqual({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN', description: 'kill switch' });
    expect(state.template.parameters.model_main).toEqual({ defaultValue: { value: 'gemini-3.8-flash' }, valueType: 'STRING' });
    expect(state.template.etag).toBe('etag-1');
  });

  test('over budget creates cloud_enabled when the template has none', async () => {
    const { port, state } = fakeRc({ parameters: { model_lite: { defaultValue: { value: 'gemini-3.5-flash-lite' } } } });
    await expect(applyBudgetAlert(alert(40, 25), port)).resolves.toBe('degraded');
    expect(state.template.parameters.cloud_enabled).toMatchObject({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN' });
    expect(state.template.parameters.model_lite).toEqual({ defaultValue: { value: 'gemini-3.5-flash-lite' } });
  });

  test('already degraded: no new template version', async () => {
    const { port } = fakeRc({ parameters: { cloud_enabled: { defaultValue: { value: 'false' }, valueType: 'BOOLEAN' } } });
    await expect(applyBudgetAlert(alert(50, 25), port)).resolves.toBe('already-degraded');
    expect(port.getTemplate).toHaveBeenCalledTimes(1);
    expect(port.publishTemplate).not.toHaveBeenCalled();
  });
});
