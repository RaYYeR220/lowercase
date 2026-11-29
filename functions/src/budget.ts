import { onMessagePublished } from 'firebase-functions/pubsub';
import { logger } from 'firebase-functions';
import { getRemoteConfig, type RemoteConfigParameter, type RemoteConfigTemplate } from 'firebase-admin/remote-config';
import { REGION } from './common.js';

export const BUDGET_TOPIC = 'budget-alerts';
export const KILL_SWITCH = 'cloud_enabled';
/**
 * The kill switch's description while the guard holds it off. Only a pause carrying this
 * marker is lifted when spend drops below the budget; a switch turned off by hand stays off.
 */
export const GUARD_MARKER = 'paused by budget guard';

/** The slice of the Remote Config Admin API the budget guard needs. */
export interface RemoteConfigPort {
  getTemplate(): Promise<RemoteConfigTemplate>;
  publishTemplate(template: RemoteConfigTemplate): Promise<RemoteConfigTemplate>;
}

/**
 * Where a Cloud Billing budget notification puts spend: at or over the budget, or under it
 * (for example after a new month started). Anything that is not a well-formed notification is null.
 */
export function readSpend(payload: unknown): 'over' | 'under' | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { costAmount, budgetAmount } = payload as Record<string, unknown>;
  if (typeof costAmount !== 'number' || typeof budgetAmount !== 'number') return null;
  if (!Number.isFinite(costAmount) || !Number.isFinite(budgetAmount) || budgetAmount <= 0) return null;
  return costAmount >= budgetAmount ? 'over' : 'under';
}

/** True when a Cloud Billing budget notification says spend has reached the budget. */
export function shouldDegrade(payload: unknown): boolean {
  return readSpend(payload) === 'over';
}

function defaultValueOf(p: RemoteConfigParameter | undefined): string | undefined {
  return p?.defaultValue && 'value' in p.defaultValue ? p.defaultValue.value : undefined;
}

export type KillSwitchAction = 'disable' | 'enable' | 'none';

/**
 * What the guard does with the kill switch for one notification:
 * over budget and on → disable; under budget, off and paused by the guard → enable;
 * anything else (already off, on, off by hand, malformed notification) → none.
 */
export function decideKillSwitch(payload: unknown, current: RemoteConfigParameter | undefined): KillSwitchAction {
  const spend = readSpend(payload);
  const value = defaultValueOf(current);
  if (spend === 'over') return value === 'false' ? 'none' : 'disable';
  if (spend === 'under' && value === 'false' && current?.description === GUARD_MARKER) return 'enable';
  return 'none';
}

/** The parameter map that holds the kill switch: a group's (as the shipped template has it) or the top level. */
function killSwitchHome(template: RemoteConfigTemplate): Record<string, RemoteConfigParameter> | undefined {
  if (template.parameters?.[KILL_SWITCH]) return template.parameters;
  return Object.values(template.parameterGroups ?? {}).find((g) => g.parameters?.[KILL_SWITCH])?.parameters;
}

/**
 * Degrade, never hard stop: over budget, the cloud features are switched off through Remote
 * Config (`cloud_enabled = "false"`, marked as paused by the guard); on-device and rules-only
 * checks keep working. Once spend is under the budget again, only the guard's own pause is lifted.
 */
export async function applyBudgetAlert(
  payload: unknown,
  rc: RemoteConfigPort,
): Promise<'unchanged' | 'degraded' | 'already-degraded' | 'restored'> {
  const spend = readSpend(payload);
  if (spend === null) return 'unchanged';
  const template = await rc.getTemplate();
  const home = killSwitchHome(template);
  const current = home?.[KILL_SWITCH];
  const action = decideKillSwitch(payload, current);

  if (action === 'none') return spend === 'over' ? 'already-degraded' : 'unchanged';
  if (action === 'disable') {
    (home ?? template.parameters)[KILL_SWITCH] = {
      ...(current ?? { valueType: 'BOOLEAN' }),
      defaultValue: { value: 'false' },
      description: GUARD_MARKER,
    };
  } else {
    const restored: RemoteConfigParameter = { ...current, defaultValue: { value: 'true' } };
    delete restored.description;
    home![KILL_SWITCH] = restored;
  }
  await rc.publishTemplate(template);
  return action === 'disable' ? 'degraded' : 'restored';
}

export const budgetGuard = onMessagePublished({ topic: BUDGET_TOPIC, region: REGION }, async (event) => {
  let payload: unknown;
  try {
    payload = event.data.message.json;
  } catch {
    logger.warn('budgetGuard: message is not JSON');
    return;
  }
  const result = await applyBudgetAlert(payload, getRemoteConfig());
  const { costAmount, budgetAmount } = (payload ?? {}) as Record<string, unknown>;
  logger.info('budgetGuard', { result, costAmount, budgetAmount });
});
