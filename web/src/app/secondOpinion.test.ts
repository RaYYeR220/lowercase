import { describe, expect, test } from 'vitest';
import type { AIResult, ToneCheck } from '../ai/types';
import { decideAfterSecondOpinion, needsSecondOpinion, type SecondOpinionInput } from './secondOpinion';

function check(level: ToneCheck['level'], suggestion = ''): ToneCheck {
  return { level, spans: [], suggestion, located: [], gate: { ok: true, missing: [] } };
}

function answer(data: ToneCheck | null, source: AIResult<ToneCheck>['source'] = 'IN_CLOUD'): AIResult<ToneCheck> {
  return { data, source, latencyMs: 2600, model: 'gemini-3.8-flash', leftDevice: 'the message (80 characters)' };
}

const flagged: SecondOpinionInput = {
  enabled: true,
  deviceReady: true,
  force: false,
  alreadyKept: false,
  assist: 'none',
  live: check('hostile', 'Pickup is Friday at 5pm.'),
  liveSource: 'ON_DEVICE',
};

describe('needsSecondOpinion', () => {
  test('a draft Nano flagged and the parent sends as typed gets one', () => {
    expect(needsSecondOpinion(flagged)).toBe(true);
    expect(needsSecondOpinion({ ...flagged, live: check('tense') })).toBe(true);
    expect(needsSecondOpinion({ ...flagged, live: check('threat') })).toBe(true);
  });

  test.each([
    ['Remote Config turned it off', { enabled: false }],
    ['there is no on-device model (the send check already runs in the cloud)', { deviceReady: false }],
    ['the parent chose to send as written', { force: true }],
    ['the parent already kept this exact text', { alreadyKept: true }],
    ['the parent used the calmer version', { assist: 'accepted' as const }],
    ['Nano read it as calm', { live: check('calm') }],
    ['the flag came from the rules, not the model', { liveSource: 'RULES' as const }],
    ['nothing was checked yet', { live: null, liveSource: null }],
  ])('none when %s', (_why, patch) => {
    expect(needsSecondOpinion({ ...flagged, ...patch })).toBe(false);
  });
});

describe('decideAfterSecondOpinion', () => {
  const nano = check('hostile', 'Pickup is Friday at 5pm.');

  test('cloud reads it as calm: Nano was wrong, the message goes as typed', () => {
    expect(decideAfterSecondOpinion(answer(check('calm')), nano)).toEqual({
      action: 'send',
      checkedBy: 'DEVICE_THEN_CLOUD',
      cleared: true,
    });
  });

  test('cloud agrees and offers a calmer version: it is shown once before sending', () => {
    const cloud = answer(check('hostile', 'Pickup is Friday at 5pm. Please confirm.'));
    expect(decideAfterSecondOpinion(cloud, nano)).toMatchObject({ action: 'hold-suggestion', source: 'IN_CLOUD', latencyMs: 2600 });
  });

  test('cloud agrees but has no calmer version that kept every fact: the message goes, marked as checked twice', () => {
    expect(decideAfterSecondOpinion(answer(check('tense')), nano)).toEqual({
      action: 'send',
      checkedBy: 'DEVICE_THEN_CLOUD',
      cleared: false,
    });
  });

  test('cloud reads a threat: held, never rewritten', () => {
    expect(decideAfterSecondOpinion(answer(check('threat')), nano)).toMatchObject({ action: 'hold-threat', source: 'IN_CLOUD' });
  });

  test('cloud clears a threat Nano saw: the parent is not blocked by a false alarm', () => {
    expect(decideAfterSecondOpinion(answer(check('calm')), check('threat'))).toMatchObject({ action: 'send', cleared: true });
  });

  test.each([
    ['offline or paused', answer(null, 'RULES')],
    ['the cloud took too long', null],
    ['the answer came from the device after all', answer(check('calm'), 'ON_DEVICE')],
  ])("without a cloud answer (%s) Nano's reading stands", (_why, cloud) => {
    expect(decideAfterSecondOpinion(cloud, nano)).toEqual({ action: 'send', checkedBy: 'ON_DEVICE', cleared: false });
    expect(decideAfterSecondOpinion(cloud, check('threat'))).toMatchObject({ action: 'hold-threat', source: 'ON_DEVICE' });
  });
});
